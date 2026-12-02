"use client";

// 작성 화면 상단: 학원 상황(대상 학교 학사일정·커리큘럼·시즌)에 맞춘 추천 주제. 근거는 DB 값만 보여 준다.
import { useEffect, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { CONTENT_TYPE_LABEL, MARKETING_GOALS, type Evidence, type Recommendation } from "@/lib/recommend";

type Res = { today: string; items: Recommendation[]; total: number; schools: { id: string; name: string; type: string }[]; hasAcademyData: { targets: boolean; curricula: boolean; programs: boolean } };
const EVIDENCE: Record<Evidence, { label: string; cls: string }> = {
  VERIFIED: { label: "근거 확인", cls: "bg-[#e7f5ec] text-ok" },
  PARTIAL: { label: "일부 정보 필요", cls: "bg-[#fff4d6] text-[#8a6100]" },
  UNVERIFIED: { label: "근거 부족", cls: "bg-bg2 text-sub" },
};
const LEVEL = { elementary: "초", middle: "중" } as const;
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export default function RecommendPanel({ busy, pickedKey, onPick }: { busy: boolean; pickedKey: string | null; onPick: (r: Recommendation) => void }) {
  const [f, setF] = useState({ level: "", grade: "", schoolId: "", type: "", goal: "" });
  const [res, setRes] = useState<Res | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    let alive = true;
    setRes(null);
    fetch(`/api/content/recommendations?${q}`)
      .then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => alive && (ok ? (setRes(j), setError(null)) : setError(j.error || "추천을 불러오지 못했습니다.")))
      .catch(() => alive && setError("추천을 불러오지 못했습니다."));
    return () => {
      alive = false;
    };
  }, [f]);

  if (error) return null; // 추천을 못 불러와도 직접 입력은 그대로 쓸 수 있다
  const sel = "rounded-lg border border-line bg-white px-2 py-1.5 text-[13px] outline-none";
  const grades = f.level === "elementary" ? [3, 4, 5, 6] : f.level === "middle" ? [1, 2, 3] : [];

  return (
    <section className="w-full" aria-label="추천 주제">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <p className="mr-1 text-[14px] font-semibold">이번 주 추천 주제</p>
        <select className={sel} aria-label="학교급" value={f.level} onChange={(e) => setF({ ...f, level: e.target.value, grade: "" })}>
          <option value="">학교급 전체</option>
          <option value="elementary">초등</option>
          <option value="middle">중등</option>
        </select>
        <select className={sel} aria-label="학년" value={f.grade} disabled={!f.level} onChange={(e) => setF({ ...f, grade: e.target.value })}>
          <option value="">학년 전체</option>
          {grades.map((g) => <option key={g} value={g}>{`${g}학년`}</option>)}
        </select>
        {res && res.schools.length > 0 && (
          <select className={sel} aria-label="학교" value={f.schoolId} onChange={(e) => setF({ ...f, schoolId: e.target.value })}>
            <option value="">학교 전체</option>
            {res.schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <select className={sel} aria-label="콘텐츠 유형" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
          <option value="">유형 전체</option>
          {Object.entries(CONTENT_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className={sel} aria-label="마케팅 목적" value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })}>
          <option value="">목적 전체</option>
          {MARKETING_GOALS.map((g) => <option key={g}>{g}</option>)}
        </select>
      </div>

      {res && !res.hasAcademyData.targets && (
        <p className="mb-2 text-xs text-sub">설정 &gt; 커리큘럼/대상 학교에서 대상 학교를 등록하면 그 학교의 시험 일정(NEIS)에 맞춘 주제가 함께 추천됩니다.</p>
      )}
      {!res ? (
        <Loader2 size={18} className="mx-auto my-6 animate-spin text-sub" />
      ) : res.items.length === 0 ? (
        <p className="rounded-xl bg-white/80 px-4 py-3 text-[13px] text-sub ring-1 ring-line">조건에 맞는 추천 주제가 없습니다. 조건을 바꾸거나 아래에 직접 입력해 주세요.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {res.items.map((r) => {
            const ev = EVIDENCE[r.evidence];
            const expanded = open === r.key;
            const picked = pickedKey === r.key;
            return (
              <li key={r.key} className={`rounded-xl bg-white/90 p-3 text-[13px] ring-1 ${picked ? "ring-2 ring-brand" : "ring-line"}`}>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-full bg-bg2 px-2 py-0.5 text-ink">{r.contentType}</span>
                  <span className="rounded-full bg-bg2 px-2 py-0.5 text-sub">
                    {r.level === "both" ? "" : LEVEL[r.level]}
                    {r.grades.length === 1 ? `${r.grades[0]}` : `${r.grades[0]}~${r.grades[r.grades.length - 1]}`}학년
                  </span>
                  <span className={`rounded-full px-2 py-0.5 ${ev.cls}`}>{ev.label}</span>
                  <span className="ml-auto text-sub">발행 {r.publishOn === res.today ? "오늘" : md(r.publishOn)}</span>
                </div>
                <p className="mt-1.5 text-[14px] font-semibold leading-5">{r.title}</p>
                <ul className="mt-1 space-y-0.5 text-xs text-sub">
                  {r.reasons.slice(0, 2).map((x) => <li key={x}>· {x}</li>)}
                  {r.needsInput.length > 0 && <li className="text-[#8a6100]">· 입력 필요: {r.needsInput.join(", ")} (설정 &gt; 커리큘럼/대상 학교)</li>}
                </ul>
                <div className="mt-2 flex items-center gap-2">
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => onPick(r)}>
                    {picked ? "선택됨" : "이 주제로 쓰기"}
                  </button>
                  <button type="button" className="btn btn-sm btn-ghost" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.key)}>
                    근거 보기 <ChevronDown size={14} className={expanded ? "rotate-180" : ""} />
                  </button>
                </div>
                {expanded && <Details r={r} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Details({ r }: { r: Recommendation }) {
  return (
    <div className="mt-2 space-y-2 text-xs leading-5">
      {r.standards.length > 0 && (
        <div className="rounded-lg border border-line bg-bg2 p-2">
          <p className="font-semibold">국가 교육과정 성취기준 (공식 원문)</p>
          {r.standards.map((s) => (
            <p key={s.id}>
              <span className="font-medium">{s.code}</span> {s.text}
            </p>
          ))}
        </div>
      )}
      {r.exam && (
        <div className="rounded-lg border border-line bg-white p-2">
          <p className="font-semibold">학교 학사일정 (NEIS)</p>
          <p>
            {r.exam.schoolName} {r.exam.title} · {r.exam.start}
            {r.exam.end !== r.exam.start ? ` ~ ${r.exam.end}` : ""}
          </p>
          <p className="text-sub">시험 범위·출제 경향은 등록된 시험 자료가 없어 글에 쓰지 않습니다.</p>
        </div>
      )}
      {(r.curricula.length > 0 || r.programs.length > 0) && (
        <div className="rounded-lg border border-line bg-white p-2">
          <p className="font-semibold">학원 커리큘럼 연결 (학원 입력)</p>
          {r.curricula.map((c) => <p key={c.id}>{`${c.grade}학년${c.textbook ? ` · ${c.textbook}` : ""}${c.programName ? ` · ${c.programName}` : ""}`}</p>)}
          {r.programs.map((p) => <p key={p.id}>프로그램: {p.name}</p>)}
        </div>
      )}
      <div className="rounded-lg border border-dashed border-line p-2 text-sub">
        <p className="font-semibold text-ink">기획 메모 (뚝딱 기획 데이터, 공식 자료 아님)</p>
        <p>학부모 관심: {r.parentConcerns.join(" / ")}</p>
        <p>권장 구성: {r.structure.join(" → ")}</p>
        <p>
          목적: {r.marketingGoal} · 점수 {r.score} (학교 {r.parts.S} · 커리큘럼 {r.parts.C} · 시즌 {r.parts.T} · 학년 {r.parts.P} · 목적 {r.parts.M})
        </p>
      </div>
    </div>
  );
}
