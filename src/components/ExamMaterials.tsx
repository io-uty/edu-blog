"use client";

// 학교 시험지 등록·분석·확인. 원본은 학원 전용으로만 저장하고, 학원이 확인한 분석만 글의 근거로 쓴다.
import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";

type Result = {
  id: string;
  total_question_count: number | null;
  multiple_choice_ratio: number | null;
  written_question_ratio: number | null;
  grammar_ratio: number | null;
  vocabulary_ratio: number | null;
  reading_ratio: number | null;
  difficulty_distribution: { easy: number; medium: number; hard: number; top_grammar?: { tag: string; count: number }[] };
  textbook_units: string[];
  recurring_patterns: { pattern: string; evidence: "observed" | "inferred"; questions: number[] }[];
  analysis_summary: string | null;
  evidence_status: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
};
type Material = {
  id: string;
  tenant_id: string | null;
  academic_year: number;
  grade: number;
  semester: number | null;
  exam_type: string;
  textbook: string | null;
  exam_scope: string | null;
  visibility: string;
  retention_until: string | null;
  schools: { name: string } | null;
  exam_analysis_runs: { id: string; status: string; created_at: string; exam_analysis_results: Result[] }[];
};
const EXAM = { midterm: "중간고사", final: "기말고사", performance: "수행평가", other: "기타" } as Record<string, string>;
const latest = (m: Material) => [...m.exam_analysis_runs].filter((r) => r.status === "done").sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.exam_analysis_results[0] ?? null;

export default function ExamMaterials({ notify }: { notify: (m: string) => void }) {
  const [list, setList] = useState<Material[] | null>(null);
  const [schools, setSchools] = useState<{ id: string; name: string; school_type: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const year = new Date().getFullYear();
  const [f, setF] = useState({ school_id: "", academic_year: String(year), grade: "2", semester: "1", exam_type: "midterm", textbook: "", publisher: "", exam_scope: "", consent: false });
  const [file, setFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([fetch("/api/exam-materials"), fetch("/api/academy")]);
    const ja = await a.json().catch(() => ({}));
    const jb = await b.json().catch(() => ({}));
    if (!a.ok) return setError(ja.error || "불러오지 못했습니다.");
    setList(ja.materials);
    setSchools(jb.schools ?? []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (key: string, fn: () => Promise<Response>, ok: string) => {
    setBusy(key);
    try {
      const r = await fn();
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "처리하지 못했습니다.");
      await load();
      notify(ok);
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : "처리하지 못했습니다.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const upload = async () => {
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const meta = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, String(v)]));
    const send = async () => {
      const r = await fetch("/api/exam-materials", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...meta, ext, size: file.size }) });
      if (!r.ok) return r;
      const j = await r.json();
      // 서버를 거치지 않고 저장소로 바로 올린다(Vercel 요청 크기 한도 때문)
      const up = await fetch(j.upload.url, { method: "PUT", headers: { "Content-Type": j.upload.mime }, body: file }).catch(() => null);
      if (up?.ok) return new Response("{}");
      await fetch(`/api/exam-materials/${j.id}`, { method: "DELETE" }); // 파일 없는 행을 남기지 않는다
      return Response.json({ error: "파일을 올리지 못했습니다. 인터넷 연결을 확인해 주세요." }, { status: 502 });
    };
    if (await act("upload", send, "시험지를 등록했습니다. '분석'을 눌러 주세요.")) {
      setFile(null);
      setF({ ...f, exam_scope: "", consent: false });
    }
  };

  if (error) return <p className="py-3 text-sub">{error}</p>;
  if (!list) return <Loader2 size={18} className="my-4 animate-spin text-sub" />;
  const grades = schools.find((s) => s.id === f.school_id)?.school_type === "elementary" ? [3, 4, 5, 6] : [1, 2, 3];

  return (
    <div className="space-y-4 py-2 text-[14px]">
      <div className="rounded-xl bg-white p-3 ring-1 ring-line">
        <p className="label">시험지 등록</p>
        <div className="grid gap-2 sm:grid-cols-3">
          <select className="field sm:col-span-3" aria-label="학교" value={f.school_id} onChange={(e) => setF({ ...f, school_id: e.target.value })}>
            <option value="">학교 선택</option>
            {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select className="field" aria-label="학년도" value={f.academic_year} onChange={(e) => setF({ ...f, academic_year: e.target.value })}>
            {[year, year - 1, year - 2].map((y) => <option key={y} value={y}>{`${y}학년도`}</option>)}
          </select>
          <select className="field" aria-label="학년" value={f.grade} onChange={(e) => setF({ ...f, grade: e.target.value })}>
            {grades.map((g) => <option key={g} value={g}>{`${g}학년`}</option>)}
          </select>
          <div className="flex gap-2">
            <select className="field" aria-label="학기" value={f.semester} onChange={(e) => setF({ ...f, semester: e.target.value })}>
              <option value="1">1학기</option>
              <option value="2">2학기</option>
            </select>
            <select className="field" aria-label="시험 종류" value={f.exam_type} onChange={(e) => setF({ ...f, exam_type: e.target.value })}>
              {Object.entries(EXAM).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <input className="field" placeholder="교과서(예: 동아 윤정미)" maxLength={80} value={f.textbook} onChange={(e) => setF({ ...f, textbook: e.target.value })} />
          <input className="field" placeholder="출판사" maxLength={40} value={f.publisher} onChange={(e) => setF({ ...f, publisher: e.target.value })} />
          <input className="field" placeholder="시험 범위(학교 공지 기준)" maxLength={300} value={f.exam_scope} onChange={(e) => setF({ ...f, exam_scope: e.target.value })} />
          <input className="field sm:col-span-3" type="file" accept=".pdf,.png,.jpg,.jpeg" aria-label="시험지 파일(PDF, PNG, JPG, 10MB 이하)" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>
        <label className="mt-2 flex items-start gap-2 text-xs leading-5 text-sub">
          <input type="checkbox" className="mt-1" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} />
          이 시험지를 우리 학원 콘텐츠 분석에 쓸 권한이 있습니다. 원본은 우리 학원만 볼 수 있게 저장되고, 다른 학원과 공유되지 않으며, 1년 뒤 보관 기한이 끝납니다.
        </label>
        <button className="btn btn-sm mt-2" disabled={!f.school_id || !file || !f.consent || busy !== null} onClick={upload}>
          {busy === "upload" ? <Loader2 size={14} className="animate-spin" /> : null} 등록
        </button>
      </div>

      {list.length === 0 ? (
        <p className="text-xs text-sub">등록한 시험지가 없습니다. 학교 시험 분석이 없으면 글에는 시험 일정만 쓰고 출제 경향은 쓰지 않습니다.</p>
      ) : (
        <ul className="space-y-3">
          {list.map((m) => {
            const r = latest(m);
            const mine = m.visibility === "TENANT_PRIVATE";
            const label = `${m.schools?.name ?? ""} ${m.grade}학년 ${m.academic_year}학년도 ${m.semester ? `${m.semester}학기 ` : ""}${EXAM[m.exam_type] ?? m.exam_type}`;
            return (
              <li key={m.id} className="rounded-xl bg-white p-3 ring-1 ring-line">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{label}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[13px] ${!r ? "bg-bg2 text-sub" : r.evidence_status === "VERIFIED" ? "bg-ok-soft text-ok" : "bg-[#fff4d6] text-[#8a6100]"}`}>
                    {!r ? "분석 전" : r.evidence_status === "VERIFIED" ? "확인 완료 · 글 근거로 사용" : "분석됨 · 확인 전(글에 쓰지 않음)"}
                  </span>
                  {!mine && <span className="rounded-full bg-bg2 px-2 py-0.5 text-[13px] text-sub">공개 자료</span>}
                  {mine && (
                    <span className="ml-auto flex gap-1.5">
                      <button className="btn btn-sm" disabled={busy !== null} onClick={() => act(`a:${m.id}`, () => fetch(`/api/exam-materials/${m.id}/analyze`, { method: "POST" }), "분석을 마쳤습니다. 시험지와 대조해 확인해 주세요.")}>
                        {busy === `a:${m.id}` ? <Loader2 size={14} className="animate-spin" /> : null} {r ? "다시 분석" : "분석"}
                      </button>
                      <button className="btn btn-sm btn-ghost" aria-label="삭제" disabled={busy !== null} onClick={() => confirm("시험지 원본과 분석 결과를 모두 삭제합니다. 되돌릴 수 없습니다.") && act(`d:${m.id}`, () => fetch(`/api/exam-materials/${m.id}`, { method: "DELETE" }), "삭제했습니다")}>
                        <Trash2 size={14} />
                      </button>
                    </span>
                  )}
                </div>
                {r && (
                  <div className="mt-2 space-y-1.5 text-[14px]">
                    <p>
                      총 {r.total_question_count}문항 · 객관식 {r.multiple_choice_ratio}% · 서술형/단답형 {r.written_question_ratio}% · 문법 {r.grammar_ratio}% · 어휘 {r.vocabulary_ratio}% · 독해 {r.reading_ratio}%
                      <span className="text-xs text-sub"> (문항 분류에서 계산)</span>
                    </p>
                    {!!r.difficulty_distribution.top_grammar?.length && <p className="text-sub">자주 나온 문법: {r.difficulty_distribution.top_grammar.map((g) => `${g.tag}(${g.count})`).join(", ")}</p>}
                    <p className="text-sub">
                      난이도(AI 추정): 쉬움 {r.difficulty_distribution.easy} · 보통 {r.difficulty_distribution.medium} · 어려움 {r.difficulty_distribution.hard}
                    </p>
                    {r.recurring_patterns.map((p) => (
                      <p key={p.pattern} className="flex items-start gap-1.5">
                        <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] ${p.evidence === "observed" ? "bg-ok-soft text-ok" : "bg-bg2 text-sub"}`}>{p.evidence === "observed" ? "시험지에서 확인" : "AI 추정 · 글에 쓰지 않음"}</span>
                        <span>
                          {p.pattern} <span className="text-xs text-sub">({p.questions.join(", ")}번)</span>
                        </span>
                      </p>
                    ))}
                    {mine && (
                      <label className="mt-1 flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={r.evidence_status === "VERIFIED"}
                          disabled={busy !== null}
                          onChange={(e) =>
                            act(`v:${m.id}`, () => fetch(`/api/exam-materials/${m.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ verify: e.target.checked }) }), e.target.checked ? "확인 완료로 표시했습니다" : "확인을 해제했습니다")
                          }
                        />
                        시험지와 대조해 문항 수·유형이 맞는지 확인했습니다(확인해야 글의 근거로 씁니다)
                      </label>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
