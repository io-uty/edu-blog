"use client";

// 월간 발행 계획(PLUS monthly_calendar) + 시즌 기획 제안(PLUS season_planning).
// 달력에는 발행 예정일이 있는 기획안만 놓인다. 제안은 규칙 기반(비용 없음)이고, 원장이 고른 것만 기획안으로 만든다(1건당 기획안 1회).
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Layers, Loader2, Sparkles } from "lucide-react";
import { runInOrder } from "@/lib/batchRun";
import type { Route } from "./Studio";
import { PageHeader } from "./ui";

interface PlanRow { id: string; status: "draft" | "approved" | "used" | string; recommended_title: string | null; planned_date: string; evidence_status: string | null; project_id: string | null; content_type: string | null }
/** 일괄 생성(PLUS batch_generate): 브라우저가 기존 글 생성(/api/generate)을 하나씩 차례로 부른다. 차감·권한은 글마다 서버가 확인. */
export interface BatchApi {
  allowed: boolean;
  left: number; // 남은 글 생성 수(무제한이면 Infinity)
  busy: boolean;
  run: (p: { id: string; title: string; contentType: string }) => Promise<string>; // "ok" | "quota" | 실패 문구
}
type BatchState = Record<string, "queued" | "running" | "done" | "quota" | string>;
export const BATCH_MAX = 5;
interface Suggestion { plannedDate: string; key: string; title: string; contentType: string; reasons: string[]; evidence: "VERIFIED" | "PARTIAL" | "UNVERIFIED"; exam: { title: string; schoolName: string; start: string } | null }
type Locked = { code: string; error: string } | null;

const STATUS: Record<string, string> = { draft: "기획안 확인 전", approved: "승인됨 · 글 만들기 전", used: "글 만듦" };
const RUN_LABEL = (r: string) => (r === "queued" ? "일괄 생성 대기" : r === "running" ? "글 만드는 중…" : r === "done" ? "글 만듦" : r === "quota" ? "한도 소진으로 멈춤" : `실패: ${r}`);
const EVIDENCE: Record<Suggestion["evidence"], string> = { VERIFIED: "근거 확인됨", PARTIAL: "근거 일부", UNVERIFIED: "근거 부족" };
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n: number) => String(n).padStart(2, "0");
const kToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const shift = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const label = (month: string) => `${Number(month.slice(0, 4))}년 ${Number(month.slice(5))}월`;
const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8))}일`;

async function call(url: string, init?: RequestInit) {
  const r = await fetch(url, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || "처리하지 못했습니다."), { code: j.code as string | undefined, status: r.status });
  return j;
}

export default function CalendarView({ enabled, notify, go, batch }: { enabled: boolean; notify: (m: string) => void; go: (r: Route) => void; batch: BatchApi }) {
  const today = kToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [plans, setPlans] = useState<PlanRow[] | null>(null);
  const [locked, setLocked] = useState<Locked>(null);
  const [error, setError] = useState<string | null>(null);
  const [ideas, setIdeas] = useState<Suggestion[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [runs, setRuns] = useState<BatchState>({});
  const running = Object.values(runs).includes("running");

  const load = useCallback(async () => {
    setError(null);
    try {
      const j = await call(`/api/content-plans?month=${month}`);
      setPlans(j.plans);
    } catch (e) {
      const err = e as Error & { code?: string; status?: number };
      if (err.status === 402) setLocked({ code: err.code ?? "", error: err.message });
      else setError(err.message);
    }
  }, [month]);
  useEffect(() => {
    setPlans(null);
    setIdeas(null);
    if (enabled) load();
  }, [enabled, load]);

  const byDay = useMemo(() => {
    const m = new Map<string, PlanRow[]>();
    for (const p of plans ?? []) m.set(p.planned_date, [...(m.get(p.planned_date) ?? []), p]);
    return m;
  }, [plans]);

  const suggest = async () => {
    setBusy("suggest");
    try {
      const j = await call(`/api/content/season?month=${month}`);
      setIdeas(j.items);
      setChosen(new Set(j.items.map((x: Suggestion) => x.key)));
      if (!j.items.length) notify("이 달에 제안할 주제가 없어요. 블로그 설정에서 대상 학교·커리큘럼을 등록하면 더 정확해져요.");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  // 고른 제안을 차례로 기획안으로 만든다(기획안 생성 API 를 그대로 쓴다: 근거 수집·LLM·비용 기록 동일)
  const place = async () => {
    const pick = (ideas ?? []).filter((x) => chosen.has(x.key));
    let done = 0;
    for (const x of pick) {
      setBusy(`place:${done + 1}/${pick.length}`);
      try {
        await call("/api/content-plans", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: x.key, asOf: x.plannedDate, plannedDate: x.plannedDate }) });
        done++;
      } catch (e) {
        notify(`「${x.title}」 기획안을 만들지 못했어요: ${(e as Error).message}`);
        break;
      }
    }
    setBusy(null);
    if (done) {
      notify(`기획안 ${done}개를 달력에 놓았어요. 눌러서 확인·승인하면 글을 만들 수 있어요.`);
      setIdeas(null);
      load();
    }
  };

  // 고른 기획안을 차례로 글로 만든다. 하나가 실패해도 다음 것은 계속, 한도가 끝나면 멈춘다.
  const runBatch = async (ids: string[]) => {
    const byId = new Map((plans ?? []).map((p) => [p.id, p]));
    const end = await runInOrder(
      ids.filter((id) => byId.has(id)),
      (id) => batch.run({ id, title: byId.get(id)!.recommended_title || "", contentType: byId.get(id)!.content_type || "" }),
      (id, st) => setRuns((r) => ({ ...r, [id]: st })),
    );
    if (end === "quota") notify("글 생성 한도를 모두 써서 멈췄어요. 남은 기획안은 한도가 채워진 뒤 다시 만들어 주세요.");
    setPick(new Set());
    load();
  };
  const startBatch = () => {
    const ids = [...pick];
    if (ids.length > batch.left) return notify(`남은 글 생성은 ${batch.left}건이에요. ${ids.length}개 중 ${batch.left}개 이하로 골라 주세요.`);
    runBatch(ids);
  };

  const move = async (p: PlanRow, d: string) => {
    if (!d || d === p.planned_date) return;
    setBusy(`move:${p.id}`);
    try {
      await call(`/api/content-plans/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plannedDate: d }) });
      load();
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => `${month}-${pad(i + 1)}`)];

  const Item = ({ p }: { p: PlanRow }) => (
    <div className="rounded-xl bg-brand-soft/60 p-2 text-[14px] leading-snug">
      {batch.allowed && p.status === "approved" && (
        <label className="mb-1 flex items-center gap-1.5 text-[13px] text-sub">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={pick.has(p.id)}
            disabled={running || (!pick.has(p.id) && pick.size >= BATCH_MAX)}
            onChange={(e) => setPick((c) => { const n = new Set(c); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n; })}
          />
          일괄 생성에 넣기
        </label>
      )}
      <button type="button" className="block w-full text-left font-semibold hover:underline disabled:no-underline" disabled={p.status === "used"} onClick={() => go({ name: "compose", id: p.id })}>
        {p.recommended_title || "제목 없는 기획안"}
      </button>
      <span className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-sub">
        {runs[p.id] ? RUN_LABEL(runs[p.id]) : STATUS[p.status] ?? p.status}
        {runs[p.id] && !["queued", "running", "done", "quota"].includes(runs[p.id]) && !running && (
          <button type="button" className="font-semibold text-brand hover:underline" onClick={() => runBatch([p.id])}>다시 시도</button>
        )}
        {p.status !== "used" && (
          <label className="inline-flex items-center gap-1">
            <span className="sr-only">예정일 바꾸기</span>
            <input type="date" className="rounded border border-line bg-white px-1 text-[13px]" min={today} value={p.planned_date} disabled={!!busy} onChange={(e) => move(p, e.target.value)} />
          </label>
        )}
      </span>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="월간 발행 계획"
        sub="발행 예정일이 있는 기획안을 달력으로 봅니다"
        actions={
          enabled &&
          !locked && (
            <span className="flex items-center gap-1">
              <button type="button" className="btn btn-sm" aria-label="이전 달" onClick={() => setMonth(shift(month, -1))}><ChevronLeft size={16} /></button>
              <span className="min-w-[96px] text-center text-[16px] font-semibold">{label(month)}</span>
              <button type="button" className="btn btn-sm" aria-label="다음 달" onClick={() => setMonth(shift(month, 1))}><ChevronRight size={16} /></button>
            </span>
          )
        }
      />
      <div className="flex-1 overflow-y-auto bg-bg2/60 px-4 py-5 md:px-8">
        {!enabled ? (
          <p className="p-8 text-center text-[16px] text-sub">월간 계획은 로그인한 뒤 학원별로 저장됩니다.</p>
        ) : locked ? (
          <div className="mx-auto max-w-[520px] rounded-3xl border border-line bg-white p-6 text-center">
            <CalendarDays size={28} className="mx-auto text-brand" />
            <p className="mt-3 text-[17px] font-bold">{locked.code === "PLAN_REQUIRED" ? "PLUS 요금제 기능이에요" : "구독이 필요해요"}</p>
            <p className="mt-2 text-[15px] text-sub">{locked.error}</p>
            <button type="button" className="btn btn-primary mt-5" onClick={() => go({ name: "billing" })}>요금제 보기</button>
          </div>
        ) : error ? (
          <p className="p-8 text-center text-[16px] text-sub">{error}</p>
        ) : !plans ? (
          <p className="flex items-center justify-center gap-2 p-8 text-[16px] text-sub"><Loader2 size={18} className="animate-spin" /> 불러오는 중</p>
        ) : (
          <div className="mx-auto max-w-[1100px] space-y-5">
            <section className="rounded-3xl border border-line bg-white p-5">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-[200px] flex-1">
                  <h2 className="text-[17px] font-bold">{label(month)} 시즌 기획</h2>
                  <p className="text-[14px] text-sub">대상 학교 학사 일정·교육과정·학원 정보를 보고 주마다 주제 하나씩 제안해요. 고른 것만 기획안으로 만들어요.</p>
                </div>
                {month >= today.slice(0, 7) && (
                  <button type="button" className="btn btn-primary" disabled={!!busy} onClick={suggest}>
                    {busy === "suggest" ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} 주제 제안 받기
                  </button>
                )}
              </div>
              {ideas && ideas.length > 0 && (
                <div className="mt-4 space-y-2">
                  {ideas.map((x) => (
                    <label key={x.key} className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line p-3 has-[:checked]:border-brand">
                      <input type="checkbox" className="mt-1.5 h-5 w-5" checked={chosen.has(x.key)} onChange={(e) => setChosen((c) => { const n = new Set(c); if (e.target.checked) n.add(x.key); else n.delete(x.key); return n; })} />
                      <span className="flex-1">
                        <span className="block text-[14px] text-sub">{md(x.plannedDate)} 발행 · {x.contentType} · {EVIDENCE[x.evidence]}</span>
                        <span className="block text-[16px] font-semibold">{x.title}</span>
                        <span className="mt-1 block text-[14px] text-sub">근거: {x.reasons.slice(0, 3).join(" / ")}</span>
                      </span>
                    </label>
                  ))}
                  <div className="flex justify-end pt-1">
                    <button type="button" className="btn btn-primary" disabled={!!busy || chosen.size === 0} onClick={place}>
                      {busy?.startsWith("place") ? <><Loader2 size={16} className="animate-spin" /> 기획안 만드는 중 {busy.slice(6)}</> : `고른 ${chosen.size}개 기획안 만들어 달력에 놓기`}
                    </button>
                  </div>
                  <p className="text-right text-[13px] text-sub">기획안 1개를 만들 때마다 AI 가 한 번 쓰입니다(글 생성 한도는 글을 만들 때 차감).</p>
                </div>
              )}
            </section>

            {(plans.some((p) => p.status === "approved") || Object.keys(runs).length > 0) && (
              <section className="flex flex-wrap items-center gap-3 rounded-3xl border border-line bg-white p-4">
                <Layers size={20} className="text-brand" />
                <div className="min-w-[200px] flex-1">
                  <p className="text-[16px] font-bold">여러 글 한 번에 만들기</p>
                  <p className="text-[14px] text-sub">
                    {batch.allowed
                      ? `승인한 기획안을 최대 ${BATCH_MAX}개 골라 차례로 글을 만들어요. 글마다 생성 1건이 차감돼요${Number.isFinite(batch.left) ? ` (남은 ${batch.left}건)` : ""}. 만드는 동안 이 화면을 닫지 마세요.`
                      : "PLUS 요금제에서 승인한 기획안 여러 개를 한 번에 글로 만들 수 있어요."}
                  </p>
                  {Object.keys(runs).length > 0 && (
                    <p className="mt-1 text-[14px] font-semibold">
                      {Object.values(runs).filter((x) => x === "done").length} / {Object.keys(runs).length} 완료
                      {running ? " · 만드는 중" : ""}
                    </p>
                  )}
                </div>
                {batch.allowed ? (
                  <button type="button" className="btn btn-primary" disabled={running || batch.busy || pick.size === 0} onClick={startBatch}>
                    {running ? <Loader2 size={16} className="animate-spin" /> : null} 고른 {pick.size}개 글 만들기
                  </button>
                ) : (
                  <button type="button" className="btn" onClick={() => go({ name: "billing" })}>요금제 보기</button>
                )}
              </section>
            )}

            {/* 넓은 화면: 달력, 좁은 화면: 날짜 목록 */}
            <div className="hidden overflow-hidden rounded-3xl border border-line bg-white md:block">
              <div className="grid grid-cols-7 border-b border-line text-center text-[14px] font-semibold text-sub">
                {WEEK.map((w) => <div key={w} className="py-2">{w}</div>)}
              </div>
              <div className="grid grid-cols-7">
                {cells.map((d, i) => (
                  <div key={d ?? `x${i}`} className={`min-h-[120px] border-b border-r border-line p-1.5 ${d === today ? "bg-brand-soft/30" : ""}`}>
                    {d && <div className={`mb-1 text-[14px] ${d === today ? "font-bold text-brand" : "text-sub"}`}>{Number(d.slice(8))}</div>}
                    <div className="space-y-1">{d && byDay.get(d)?.map((p) => <Item key={p.id} p={p} />)}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-3 md:hidden">
              {plans.length === 0 ? (
                <p className="rounded-3xl border border-line bg-white p-6 text-center text-[15px] text-sub">이 달에 잡힌 기획안이 없어요.</p>
              ) : (
                [...byDay.entries()].map(([d, ps]) => (
                  <div key={d} className="rounded-2xl border border-line bg-white p-3">
                    <p className="mb-2 text-[15px] font-semibold">{md(d)} ({WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]})</p>
                    <div className="space-y-2">{ps.map((p) => <Item key={p.id} p={p} />)}</div>
                  </div>
                ))
              )}
            </div>
            {plans.length === 0 && <p className="hidden text-center text-[15px] text-sub md:block">이 달에 잡힌 기획안이 없어요. 위에서 주제 제안을 받아 보세요.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
