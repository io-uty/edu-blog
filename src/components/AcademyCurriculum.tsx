"use client";

// 학원 자체 커리큘럼·프로그램·대상 학교 입력. 학원이 입력한 값만 저장하고, 국가 성취기준은 공식 원문 그대로 골라 연결만 한다.
import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import {
  GRADES,
  LEVEL_LABEL,
  LEVEL_OF_GRADE,
  SCHOOL_DISTRICTS,
  SchoolLevel,
  type CurriculumRow,
  type ProgramRow,
  type SchoolOption,
  type StandardOption,
  type TargetRow,
} from "@/lib/academy";
import type { TenantProfile } from "@/lib/tenant";

type Data = { schools: SchoolOption[]; targets: TargetRow[]; programs: ProgramRow[]; curricula: CurriculumRow[] };
type Source = { title: string; notice: string; url: string; effectiveFrom: string | null } | null;

const gradeLabel = (level: SchoolLevel | null | undefined, g: number | null | undefined) => (g ? `${level ? LEVEL_LABEL[level] : ""}${g}` : "전 학년");
const levelsOf = (t: TenantProfile | null): SchoolLevel[] => {
  const l = (t?.grades ?? []).map((g) => LEVEL_OF_GRADE[g]).filter(Boolean);
  return l.length ? SchoolLevel.options.filter((x) => l.includes(x)) : SchoolLevel.options;
};

async function send(method: "POST" | "DELETE", body?: unknown, query = "") {
  const r = await fetch(`/api/academy${query}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "저장하지 못했습니다.");
  return j;
}

function Row({ children, onDelete }: { children: React.ReactNode; onDelete: () => void }) {
  return (
    <li className="flex items-start gap-3 border-b border-bg2 py-2.5 last:border-0">
      <div className="min-w-0 flex-1">{children}</div>
      <button className="btn btn-sm btn-ghost shrink-0" aria-label="삭제" onClick={onDelete}>
        <Trash2 size={15} />
      </button>
    </li>
  );
}

export default function AcademyCurriculum({ tenant, notify }: { tenant: TenantProfile | null; notify: (m: string) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const levels = levelsOf(tenant);

  const load = useCallback(async () => {
    const r = await fetch("/api/academy");
    const j = await r.json().catch(() => ({}));
    if (r.ok) setData(j);
    else setError(j.error || "불러오지 못했습니다.");
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      await load();
      notify(done);
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : "저장하지 못했습니다.");
      return false;
    } finally {
      setBusy(false);
    }
  };
  const remove = (kind: string, id: string) => run(() => send("DELETE", undefined, `?kind=${kind}&id=${id}`), "삭제했습니다");

  if (error) return <p className="py-3 text-sub">{error}</p>;
  if (!data) return <Loader2 size={18} className="my-4 animate-spin text-sub" />;
  const schoolName = (id: string) => data.schools.find((s) => s.id === id)?.name ?? "알 수 없는 학교";

  return (
    <div className="space-y-6 py-2">
      <Targets data={data} levels={levels} busy={busy} schoolName={schoolName} run={run} remove={remove} />
      <Programs data={data} levels={levels} busy={busy} tenant={tenant} run={run} remove={remove} />
      <Curricula data={data} levels={levels} busy={busy} run={run} remove={remove} />
    </div>
  );
}

type Common = {
  data: Data;
  levels: SchoolLevel[];
  busy: boolean;
  run: (fn: () => Promise<unknown>, done: string) => Promise<boolean>;
  remove: (kind: string, id: string) => void;
};

function Targets({ data, levels, busy, schoolName, run, remove }: Common & { schoolName: (id: string) => string }) {
  // 학교 여러 개를 골라 한 번에 추가한다(같은 학년으로). 학년은 고른 학교가 모두 같은 학교급일 때만 고를 수 있다.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [grade, setGrade] = useState("");
  const chosen = data.schools.filter((s) => picked.has(s.id));
  const types = [...new Set(chosen.map((s) => s.school_type))];
  const oneType = types.length === 1 ? types[0] : null;
  const toggle = (id: string, on: boolean) => {
    setPicked((c) => {
      const n = new Set(c);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
    setGrade("");
  };
  const add = async () => {
    const g = oneType && grade ? Number(grade) : null;
    // 이미 같은 학년으로 등록된 학교는 건너뛴다
    const todo = chosen.filter((s) => !data.targets.some((t) => t.school_id === s.id && (t.target_grade ?? null) === g));
    if (!todo.length) return;
    const ok = await run(async () => {
      for (const s of todo) await send("POST", { kind: "target", data: { school_id: s.id, target_grade: g } });
    }, `대상 학교 ${todo.length}곳을 추가했습니다`);
    if (ok) {
      setPicked(new Set());
      setGrade("");
    }
  };
  return (
    <div>
      <p className="label">대상 학교</p>
      <p className="mb-2 text-xs text-sub">학원 학생들이 주로 다니는 학교입니다. 여러 곳을 한 번에 고를 수 있어요. 이 학교의 시험 일정(NEIS)으로 글 주제를 추천합니다. {SCHOOL_DISTRICTS.join("·")} 학교를 고를 수 있습니다.</p>
      <div className="max-h-[260px] overflow-y-auto rounded-xl bg-white px-3 py-2 ring-1 ring-line">
        {levels.map((lv) => {
          const list = data.schools.filter((s) => s.school_type === lv);
          if (!list.length) return null;
          return (
            <fieldset key={lv} className="py-1">
              <legend className="text-xs font-semibold text-sub">{LEVEL_LABEL[lv]}</legend>
              <div className="mt-1 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                {list.map((s) => (
                  <label key={s.id} className="flex min-h-[36px] items-center gap-2 text-[15px]">
                    <input type="checkbox" className="h-4 w-4" checked={picked.has(s.id)} disabled={busy} onChange={(e) => toggle(s.id, e.target.checked)} />
                    <span>
                      {s.name}
                      <span className="text-sub"> ({[s.region_sigungu, s.region_dong].filter(Boolean).join(" ")})</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-[14px] text-sub">{chosen.length ? `${chosen.length}곳 선택` : "학교를 골라 주세요"}</span>
        <select className="field w-[120px]" aria-label="대상 학년" value={grade} disabled={!oneType} onChange={(e) => setGrade(e.target.value)} title={types.length > 1 ? "학교급이 다른 학교를 함께 고르면 전 학년으로 추가돼요" : undefined}>
          <option value="">전 학년</option>
          {oneType && GRADES[oneType].map((g) => <option key={g} value={g}>{`${g}학년`}</option>)}
        </select>
        <button className="btn btn-sm h-10" disabled={!chosen.length || busy} onClick={add}>
          {chosen.length > 1 ? `${chosen.length}곳 추가` : "추가"}
        </button>
      </div>
      {data.targets.length > 0 && (
        <ul className="mt-2 rounded-xl bg-white px-3 ring-1 ring-line">
          {data.targets.map((t) => {
            const s = data.schools.find((x) => x.id === t.school_id);
            return (
              <Row key={t.id} onDelete={() => remove("target", t.id)}>
                {schoolName(t.school_id)} <span className="text-sub">/ {gradeLabel(s?.school_type, t.target_grade)}</span>
              </Row>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const EMPTY_PROGRAM = { program_name: "", category: "", school_level: "" as SchoolLevel | "", grade_from: "", grade_to: "", description: "", strengths: "" };

function Programs({ data, levels, busy, tenant, run, remove }: Common & { tenant: TenantProfile | null }) {
  const [p, setP] = useState(EMPTY_PROGRAM);
  // 온보딩에서 적은 과정명은 이름 후보로만 보여 준다(설명·강점은 지어내지 않음)
  const suggestions = (tenant?.courses ?? []).filter((c) => !data.programs.some((x) => x.program_name === c));
  const lv = p.school_level || null;
  const add = async () => {
    const body = {
      program_name: p.program_name,
      category: p.category,
      school_level: lv,
      grade_from: p.grade_from ? Number(p.grade_from) : null,
      grade_to: p.grade_to ? Number(p.grade_to) : null,
      description: p.description,
      strengths: p.strengths.split(",").map((s) => s.trim()).filter(Boolean),
    };
    if (await run(() => send("POST", { kind: "program", data: body }), "프로그램을 추가했습니다")) setP(EMPTY_PROGRAM);
  };
  return (
    <div>
      <p className="label">학원 프로그램</p>
      <p className="mb-2 text-xs text-sub">정규반·내신대비반·특강 등. 적은 내용만 글에 쓰입니다.</p>
      {suggestions.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs text-sub">
          학원 정보의 과정:
          {suggestions.map((c) => (
            <button key={c} className="compose-chip" onClick={() => setP({ ...p, program_name: c })}>
              {c}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="field" placeholder="프로그램 이름 (예: 중2 내신 문법반)" maxLength={60} value={p.program_name} onChange={(e) => setP({ ...p, program_name: e.target.value })} />
        <input className="field" placeholder="구분 (예: 정규, 내신대비, 특강)" maxLength={30} value={p.category} onChange={(e) => setP({ ...p, category: e.target.value })} />
        <div className="flex gap-2">
          <select className="field" aria-label="학교급" value={p.school_level} onChange={(e) => setP({ ...p, school_level: e.target.value as SchoolLevel | "", grade_from: "", grade_to: "" })}>
            <option value="">학교급</option>
            {levels.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
          </select>
          {(["grade_from", "grade_to"] as const).map((k) => (
            <select key={k} className="field" aria-label={k === "grade_from" ? "시작 학년" : "끝 학년"} disabled={!lv} value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })}>
              <option value="">{k === "grade_from" ? "부터" : "까지"}</option>
              {lv && GRADES[lv].map((g) => <option key={g} value={g}>{`${g}학년`}</option>)}
            </select>
          ))}
        </div>
        <input className="field" placeholder="강점 (쉼표로 구분, 최대 5개)" value={p.strengths} onChange={(e) => setP({ ...p, strengths: e.target.value })} />
        <textarea className="field resize-none sm:col-span-2" rows={2} maxLength={500} placeholder="설명 (수업 방식, 관리 방법 등)" value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} />
      </div>
      <button className="btn btn-sm mt-2" disabled={!p.program_name.trim() || busy} onClick={add}>
        프로그램 추가
      </button>
      {data.programs.length > 0 && (
        <ul className="mt-2 rounded-xl bg-white px-3 ring-1 ring-line">
          {data.programs.map((x) => (
            <Row key={x.id} onDelete={() => remove("program", x.id)}>
              <span className="font-medium">{x.program_name}</span>
              <span className="text-sub">
                {x.category ? ` / ${x.category}` : ""}
                {x.school_level ? ` / ${LEVEL_LABEL[x.school_level]} ${x.grade_from ?? ""}${x.grade_to && x.grade_to !== x.grade_from ? `~${x.grade_to}` : ""}${x.grade_from ? "학년" : ""}` : ""}
              </span>
              {x.strengths.length > 0 && <p className="text-xs text-sub">강점: {x.strengths.join(", ")}</p>}
            </Row>
          ))}
        </ul>
      )}
    </div>
  );
}

const EMPTY_CURRICULUM = { program_id: "", textbook: "", publisher: "", learning_stage: "", lesson_goal: "", teaching_method: "" };

function Curricula({ data, levels, busy, run, remove }: Common) {
  const [level, setLevel] = useState<SchoolLevel>(levels[0]);
  const [grade, setGrade] = useState(GRADES[levels[0]][0]);
  const [c, setC] = useState(EMPTY_CURRICULUM);
  const [picked, setPicked] = useState<string[]>([]);
  const [course, setCourse] = useState("");
  const [std, setStd] = useState<{ standards: StandardOption[]; source: Source; courses: string[]; course: string | null } | null>(null);

  useEffect(() => {
    setStd(null);
    setPicked([]);
    fetch(`/api/curriculum/standards?level=${level}&grade=${grade}${course ? `&course=${encodeURIComponent(course)}` : ""}`)
      .then((r) => r.json())
      .then((j) => setStd({ standards: j.standards ?? [], source: j.source ?? null, courses: j.courses ?? [], course: j.course ?? null }))
      .catch(() => setStd({ standards: [], source: null, courses: [], course: null }));
  }, [level, grade, course]);

  const add = async () => {
    const body = { school_level: level, grade, course_name: std?.course ?? "", ...c, program_id: c.program_id || null, standard_ids: picked };
    if (await run(() => send("POST", { kind: "curriculum", data: body }), "커리큘럼을 추가했습니다")) {
      setC(EMPTY_CURRICULUM);
      setPicked([]);
    }
  };
  const filled = Object.entries(c).some(([k, v]) => k !== "program_id" && v.trim());
  const notYet = std?.source?.effectiveFrom && std.source.effectiveFrom > new Date().toISOString().slice(0, 10);

  return (
    <div>
      <p className="label">학년별 커리큘럼</p>
      <p className="mb-2 text-xs text-sub">학년마다 쓰는 교재와 수업 목표를 적고, 관련된 국가 교육과정 성취기준을 연결합니다. 고등은 과목(고1 공통영어, 고2·3 선택과목)도 고릅니다.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex gap-2">
          <select className="field" aria-label="학교급" value={level} onChange={(e) => (setLevel(e.target.value as SchoolLevel), setGrade(GRADES[e.target.value as SchoolLevel][0]), setCourse(""))}>
            {levels.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
          </select>
          <select className="field" aria-label="학년" value={grade} onChange={(e) => (setGrade(Number(e.target.value)), setCourse(""))}>
            {GRADES[level].map((g) => <option key={g} value={g}>{`${g}학년`}</option>)}
          </select>
        </div>
        {level === "high" && (
          <select className="field" aria-label="과목" value={std?.course ?? course} onChange={(e) => setCourse(e.target.value)}>
            {(std?.courses ?? []).map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        <select className="field" aria-label="연결할 프로그램" value={c.program_id} onChange={(e) => setC({ ...c, program_id: e.target.value })}>
          <option value="">프로그램 연결 안 함</option>
          {data.programs.map((p) => <option key={p.id} value={p.id}>{p.program_name}</option>)}
        </select>
        <input className="field" placeholder="교재 (예: 중학 영문법 3800제 2학년)" maxLength={80} value={c.textbook} onChange={(e) => setC({ ...c, textbook: e.target.value })} />
        <input className="field" placeholder="출판사" maxLength={40} value={c.publisher} onChange={(e) => setC({ ...c, publisher: e.target.value })} />
        <input className="field" placeholder="학습 단계 (예: 문법 기초 → 서술형)" maxLength={60} value={c.learning_stage} onChange={(e) => setC({ ...c, learning_stage: e.target.value })} />
        <input className="field" placeholder="수업 목표" maxLength={300} value={c.lesson_goal} onChange={(e) => setC({ ...c, lesson_goal: e.target.value })} />
        <textarea className="field resize-none sm:col-span-2" rows={2} maxLength={300} placeholder="수업 방식 (예: 주 2회 문법 + 주 1회 서술형 첨삭)" value={c.teaching_method} onChange={(e) => setC({ ...c, teaching_method: e.target.value })} />
      </div>

      <div className="mt-3 rounded-xl border border-line bg-bg2 p-3">
        <p className="text-[14px] font-semibold">국가 교육과정 성취기준 (공식 원문)</p>
        {std?.source && (
          <p className="text-xs text-sub">
            {std.source.notice} ·{" "}
            <a className="underline" href={std.source.url} target="_blank" rel="noreferrer">
              원문
            </a>
            {notYet && <span className="text-err"> · 이 학년은 {std.source.effectiveFrom}부터 적용(그 전에는 이전 교육과정)</span>}
          </p>
        )}
        {!std ? (
          <Loader2 size={16} className="mt-2 animate-spin text-sub" />
        ) : std.standards.length === 0 ? (
          <p className="mt-2 text-xs text-sub">이 학년의 성취기준 데이터가 아직 없습니다.</p>
        ) : (
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
            {std.standards.map((s) => (
              <li key={s.id}>
                <label className="flex items-start gap-2 text-[14px] leading-5">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={picked.includes(s.id)}
                    disabled={!picked.includes(s.id) && picked.length >= 20}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))}
                  />
                  <span>
                    <span className="font-medium">{s.code}</span> <span className="text-sub">[{s.domain}]</span> {s.text}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button className="btn btn-sm mt-2" disabled={!filled || busy} onClick={add}>
        커리큘럼 추가
      </button>
      {data.curricula.length > 0 && (
        <ul className="mt-2 rounded-xl bg-white px-3 ring-1 ring-line">
          {data.curricula.map((x) => (
            <Row key={x.id} onDelete={() => remove("curriculum", x.id)}>
              <span className="font-medium">
                {gradeLabel(x.school_level, x.grade)}학년{x.course_name ? ` ${x.course_name}` : ""}
              </span>
              <span className="text-sub">
                {x.textbook ? ` / ${x.textbook}` : ""}
                {x.publisher ? ` (${x.publisher})` : ""}
                {x.program_id ? ` / ${data.programs.find((p) => p.id === x.program_id)?.program_name ?? ""}` : ""}
              </span>
              {x.lesson_goal && <p className="text-xs text-sub">목표: {x.lesson_goal}</p>}
              {x.standards.length > 0 && <p className="text-xs text-sub">성취기준: {x.standards.map((s) => s.code).join(" ")}</p>}
            </Row>
          ))}
        </ul>
      )}
    </div>
  );
}
