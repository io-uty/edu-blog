"use client";

// 작성 화면 상단: 학원 상황(대상 학교 학사일정·커리큘럼·시즌)에 맞춘 추천 주제. 근거는 DB 값만 보여 준다.
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { GRADES, LEVEL_LABEL, SchoolLevel } from "@/lib/academy";
import { CONTENT_TYPE_LABEL, MARKETING_GOALS, type Evidence, type Recommendation } from "@/lib/recommend";

type Res = { today: string; items: Recommendation[]; total: number; schools: { id: string; name: string; type: string }[]; hasAcademyData: { targets: boolean; curricula: boolean; programs: boolean } };
const EVIDENCE: Record<Evidence, { label: string; cls: string }> = {
  VERIFIED: { label: "근거 확인", cls: "bg-ok-soft text-ok" },
  PARTIAL: { label: "일부 정보 필요", cls: "bg-[#fff4d6] text-[#8a6100]" },
  UNVERIFIED: { label: "근거 부족", cls: "bg-bg2 text-sub" },
};
const LEVEL = { elementary: "초", middle: "중", high: "고" } as const;
const track = (type: string) => fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type }) }).catch(() => undefined);
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export default function RecommendPanel({ busy, pickedKey, onPick }: { busy: boolean; pickedKey: string | null; onPick: (r: Recommendation) => void }) {
  const [f, setF] = useState({ level: "", grade: "", schoolId: "", type: "", goal: "" });
  const [res, setRes] = useState<Res | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upsell, setUpsell] = useState(false); // BASIC: 주제 추천은 PLUS 기능(서버가 402 PLAN_REQUIRED)
  const [more, setMore] = useState(false); // 처음엔 4개만: 목록이 길면 입력창이 화면 밖으로 밀린다
  const viewed = useRef(false);

  useEffect(() => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v));
    let alive = true;
    setRes(null);
    fetch(`/api/content/recommendations?${q}`)
      .then(async (r) => ({ ok: r.ok, j: await r.json().catch(() => ({})) }))
      .then(({ ok, j }) => {
        if (!alive) return;
        if (!ok) {
          setUpsell(j.code === "PLAN_REQUIRED");
          return setError(j.error || "추천을 불러오지 못했습니다.");
        }
        setRes(j);
        setError(null);
        // MVP 지표: 추천을 본 횟수(화면을 연 뒤 첫 목록만)
        if (!viewed.current && j.items?.length) {
          viewed.current = true;
          track("recommendation_viewed");
        }
      })
      .catch(() => alive && setError("추천을 불러오지 못했습니다."));
    return () => {
      alive = false;
    };
  }, [f]);

  if (error && upsell)
    return (
      <p className="rounded-xl border border-line bg-bg2 px-4 py-3 text-[14px] text-sub">
        학원 일정·시험 시즌에 맞춘 <b className="text-ink">주제 추천</b>은 PLUS 요금제 기능이에요. 지금은 아래에 주제를 직접 적어 글을 만들 수 있어요.{" "}
        <a className="font-semibold text-brand-dark underline" href="#/billing">PLUS 보기</a>
      </p>
    );
  if (error) return null; // 추천을 못 불러와도 직접 입력은 그대로 쓸 수 있다
  const sel = "rounded-lg border border-line bg-white px-2 py-1.5 text-[14px] outline-none";
  const grades = f.level ? GRADES[f.level as SchoolLevel] : [];

  return (
    <section className="w-full" aria-label="추천 주제">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <p className="mr-1 text-[14px] font-semibold">이번 주 추천 주제</p>
        <select className={sel} aria-label="학교급" value={f.level} onChange={(e) => setF({ ...f, level: e.target.value, grade: "" })}>
          <option value="">학교급 전체</option>
          {SchoolLevel.options.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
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
        <p className="rounded-xl bg-white/80 px-4 py-3 text-[14px] text-sub ring-1 ring-line">조건에 맞는 추천 주제가 없습니다. 조건을 바꾸거나 아래에 직접 입력해 주세요.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {res.items.filter((r, i) => more || i < 4 || r.key === pickedKey).map((r) => {
            const ev = EVIDENCE[r.evidence];
            const picked = pickedKey === r.key;
            return (
              <li key={r.key} className={`rounded-xl bg-white/90 p-4 text-[15px] ring-1 ${picked ? "ring-2 ring-brand" : "ring-line"}`}>
                <div className="flex flex-wrap items-center gap-1.5 text-[14px]">
                  <span className="rounded-full bg-bg2 px-2 py-0.5 text-ink">{r.contentType}</span>
                  <span className="rounded-full bg-bg2 px-2 py-0.5 text-sub">
                    {r.level === "both" ? "" : LEVEL[r.level]}
                    {r.grades.length === 1 ? `${r.grades[0]}` : `${r.grades[0]}~${r.grades[r.grades.length - 1]}`}학년
                  </span>
                  <span className={`rounded-full px-2 py-0.5 ${ev.cls}`}>{ev.label}</span>
                  <span className="ml-auto text-sub">발행 {r.publishOn === res.today ? "오늘" : md(r.publishOn)}</span>
                </div>
                <p className="mt-2 text-[16px] font-semibold leading-6">{r.title}</p>
                <ul className="mt-1 space-y-0.5 text-xs text-sub">
                  {r.reasons.slice(0, 2).map((x) => <li key={x}>· {x}</li>)}
                  {r.needsInput.length > 0 && <li className="text-[#8a6100]">· 입력 필요: {r.needsInput.join(", ")} (설정 &gt; 커리큘럼/대상 학교)</li>}
                </ul>
                <div className="mt-2 flex items-center gap-2">
                  <button type="button" className={`btn btn-sm ${picked ? "btn-primary" : ""}`} disabled={busy} onClick={() => (track("recommendation_picked"), onPick(r))}>
                    {picked ? "선택됨" : "이 주제로 쓰기"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {res && res.items.length > 4 && (
        <button type="button" className="btn btn-sm mx-auto mt-3 flex" onClick={() => setMore(!more)}>
          {more ? "추천 주제 접기" : `추천 주제 ${res.items.length - 4}개 더 보기`}
        </button>
      )}
    </section>
  );
}
