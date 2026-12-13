"use client";

// 추천 주제 → 기획안(확인·수정) → 승인하면 본문 생성. 공식 근거와 일반 조언, 학원 입력 정보를 나눠 보여 준다.
import { useEffect, useRef, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import type { Recommendation } from "@/lib/recommend";

/** 작성 화면에서 고른 주제: 추천 카드, 또는 월간 계획에서 연 기존 기획안(planId) */
export type PickedTopic = Pick<Recommendation, "key" | "title" | "appContentType"> & { planId?: string };

type Out = {
  analysis: { core_topic: string; target_reader: string; reader_problem: string; search_intent: string; main_keyword: string; sub_keywords: string[]; core_message: string; academy_angle?: string };
  plan: {
    title_candidates: string[];
    recommended_title: string;
    intro_message: string;
    sections: { heading: string; key_point: string; use_table: boolean; use_example: boolean }[];
    closing_message: string;
    keyword_plan: string;
  };
  content_purpose: string;
  education_points: { point: string; ref: string }[];
  exam_data_use: string;
  academy_link: string;
};
type Evidence = { facts: { fact: string; source: string; ref: string }[]; academy: string[] };
type PlanState = { id: string; out: Out; evidence: Evidence };

export default function PlanReview({
  rec,
  memo,
  busy,
  notify,
  onApproved,
}: {
  rec: PickedTopic;
  memo: string;
  busy: boolean;
  notify: (m: string) => void;
  onApproved: (planId: string, title: string) => void;
}) {
  const [plan, setPlan] = useState<PlanState | null>(null);
  const [loading, setLoading] = useState(false);
  const say = useRef(notify);
  say.current = notify;
  useEffect(() => {
    setPlan(null);
    if (!rec.planId) return;
    // 월간 계획에서 연 기획안: 이미 만든 기획안을 불러와 확인·승인만 한다(LLM 다시 부르지 않음)
    let off = false;
    setLoading(true);
    fetch(`/api/content-plans/${rec.planId}`)
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || "기획안을 불러오지 못했습니다.");
        if (j.status === "used") throw new Error("이미 글을 만든 기획안입니다. 콘텐츠 목록에서 열어 주세요.");
        if (!off) setPlan({ id: j.id, out: j.content_outline.out, evidence: j.content_outline.evidence });
      })
      .catch((e) => say.current(e instanceof Error ? e.message : "기획안을 불러오지 못했습니다."))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [rec.key, rec.planId]);

  const create = async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/content-plans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: rec.key, memo: memo.trim() || undefined }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "기획안을 만들지 못했습니다.");
      setPlan({ id: j.id, out: j.out, evidence: j.evidence });
    } catch (e) {
      notify(e instanceof Error ? e.message : "기획안을 만들지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  const approve = async () => {
    if (!plan) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/content-plans/${plan.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ out: plan.out, approve: true }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "기획안을 저장하지 못했습니다.");
      onApproved(plan.id, plan.out.plan.recommended_title);
    } catch (e) {
      notify(e instanceof Error ? e.message : "기획안을 저장하지 못했습니다.");
    } finally {
      setLoading(false);
    }
  };

  if (!plan)
    return (
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-[14px]">
        <span className="text-sub">선택한 주제: <b className="text-ink">{rec.title}</b></span>
        <button type="button" className="btn btn-sm btn-primary" disabled={loading || busy} onClick={create}>
          {loading ? <Loader2 size={14} className="animate-spin" /> : null} 기획안 만들기
        </button>
      </div>
    );

  const o = plan.out;
  const set = (p: Partial<Out>) => setPlan({ ...plan, out: { ...o, ...p } });
  const setPlanPart = (p: Partial<Out["plan"]>) => set({ plan: { ...o.plan, ...p } });
  const sections = o.plan.sections;
  const setSection = (i: number, p: Partial<Out["plan"]["sections"][number]>) => setPlanPart({ sections: sections.map((s, k) => (k === i ? { ...s, ...p } : s)) });
  const official = plan.evidence.facts; // 서버가 DB(교육과정 원문·NEIS)에서 모은 것만 들어 있다

  return (
    <section className="mt-4 w-full rounded-2xl bg-white/90 p-4 text-[14px] ring-1 ring-line" aria-label="콘텐츠 기획안">
      <p className="text-[15px] font-semibold">콘텐츠 기획안</p>
      <p className="text-xs text-sub">확인하고 고친 뒤 글을 만드세요. 아래 공식 근거 밖의 제도·일정·수치는 글에 쓰지 않습니다.</p>

      <dl className="mt-3 grid gap-x-4 gap-y-1.5 sm:grid-cols-[110px_1fr]">
        <dt className="text-sub">콘텐츠 목적</dt>
        <dd>{o.content_purpose}</dd>
        <dt className="text-sub">핵심 독자</dt>
        <dd>{o.analysis.target_reader}</dd>
        <dt className="text-sub">핵심 메시지</dt>
        <dd>
          <input className="field w-full" value={o.analysis.core_message} onChange={(e) => set({ analysis: { ...o.analysis, core_message: e.target.value } })} />
        </dd>
        <dt className="text-sub">시험 데이터</dt>
        <dd>{o.exam_data_use}</dd>
        <dt className="text-sub">학원 연결</dt>
        <dd>{o.academy_link}</dd>
      </dl>

      <p className="label mt-4">전달할 교육 정보</p>
      <ul className="space-y-1">
        {o.education_points.map((p, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[13px] ${p.ref === "일반" ? "bg-bg2 text-sub" : "bg-ok-soft text-ok"}`}>{p.ref === "일반" ? "일반 학습 조언" : `공식 근거 ${p.ref}`}</span>
            <span>{p.point}</span>
          </li>
        ))}
      </ul>

      <p className="label mt-4">제목</p>
      <input className="field w-full" maxLength={120} value={o.plan.recommended_title} onChange={(e) => setPlanPart({ recommended_title: e.target.value })} />
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {o.plan.title_candidates.filter((t) => t !== o.plan.recommended_title).map((t) => (
          <button key={t} type="button" className="compose-chip" onClick={() => setPlanPart({ recommended_title: t })}>
            {t}
          </button>
        ))}
      </div>

      <p className="label mt-4">추천 키워드</p>
      <div className="flex flex-wrap gap-2">
        <input className="field w-[180px]" aria-label="메인 키워드" value={o.analysis.main_keyword} onChange={(e) => set({ analysis: { ...o.analysis, main_keyword: e.target.value } })} />
        <input
          className="field min-w-[200px] flex-1"
          aria-label="서브 키워드(쉼표로 구분)"
          value={o.analysis.sub_keywords.join(", ")}
          onChange={(e) => set({ analysis: { ...o.analysis, sub_keywords: e.target.value.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 4) } })}
        />
      </div>

      <p className="label mt-4">본문 구성</p>
      <ol className="space-y-2">
        {sections.map((s, i) => (
          <li key={i} className="flex gap-2">
            <span className="pt-2 text-sub">{i + 1}</span>
            <div className="grid flex-1 gap-1">
              <input className="field" aria-label={`소제목 ${i + 1}`} value={s.heading} onChange={(e) => setSection(i, { heading: e.target.value })} />
              <input className="field text-sub" aria-label={`소제목 ${i + 1} 핵심 내용`} value={s.key_point} onChange={(e) => setSection(i, { key_point: e.target.value })} />
            </div>
            <button type="button" className="btn btn-sm btn-ghost self-start" aria-label="소제목 삭제" disabled={sections.length <= 3} onClick={() => setPlanPart({ sections: sections.filter((_, k) => k !== i) })}>
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ol>
      {sections.length < 5 && (
        <button type="button" className="btn btn-sm btn-ghost mt-1" onClick={() => setPlanPart({ sections: [...sections, { heading: "", key_point: "", use_table: false, use_example: false }] })}>
          <Plus size={14} /> 소제목 추가
        </button>
      )}

      <details className="mt-4 rounded-lg border border-line bg-bg2 p-2 text-xs leading-5">
        <summary className="cursor-pointer font-semibold">이 글에 쓰는 근거 ({official.length}건 공식 · 학원 입력 {plan.evidence.academy.length}건)</summary>
        {official.map((f, i) => (
          <p key={i} className="mt-1">
            <b>{f.ref}</b> {f.fact} <span className="text-sub">— {f.source}</span>
          </p>
        ))}
        {plan.evidence.academy.map((a) => <p key={a} className="mt-1">학원 입력: {a}</p>)}
        <p className="mt-1 text-sub">학교 시험 범위·출제 경향: 등록된 시험 자료 없음(글에 쓰지 않음)</p>
      </details>

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn btn-sm" disabled={loading || busy} onClick={create}>
          기획안 다시 만들기
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={loading || busy || !o.plan.recommended_title.trim() || sections.some((s) => !s.heading.trim())}
          onClick={approve}
        >
          {loading ? <Loader2 size={14} className="animate-spin" /> : null} 이 기획안으로 글 쓰기
        </button>
      </div>
    </section>
  );
}
