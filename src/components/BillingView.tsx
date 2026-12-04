"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, CreditCard, Loader2 } from "lucide-react";
import { daysLeft, FEATURES, STATUS_LABEL, won, type Entitlement, type Feature, type PublicPlan } from "@/lib/plans";
import { openCardRegistration } from "@/lib/tossClient";
import { PageHeader } from "./ui";

interface BillingData {
  entitlement: Entitlement | null;
  convertConfirmedAt: string | null;
  trialEndsAt: string | null;
  plans: PublicPlan[];
  trial: { enabled: boolean; days: number; eligible: boolean };
  card: { company: string | null; number: string | null } | null;
  payments: { orderId: string; amount: number; status: string; mode: string; kind: string; planId: string; at: string; failure: string | null; receiptUrl: string | null }[];
  payment: { available: boolean; test: boolean };
  canManage: boolean;
}

const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric" }) : "-");
const limitText = (n: number | null) => (n === null ? "무제한" : `${n.toLocaleString()}`);
const PAY_STATUS: Record<string, string> = { paid: "결제 완료", failed: "실패", pending: "확인 중", canceled: "취소(환불)", partial_canceled: "부분 취소" };

async function post(body: object) {
  const r = await fetch("/api/billing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const j = await r?.json().catch(() => ({}));
  return { ok: !!r?.ok && j?.ok !== false, status: r?.status ?? 0, j: (j ?? {}) as Record<string, unknown> };
}

/** 필수 동의. 문구의 금액·날짜는 서버에서 받은 값만 쓴다 */
function Consent({ terms, setTerms, recurring, setRecurring, recurringText }: { terms: boolean; setTerms: (v: boolean) => void; recurring?: boolean; setRecurring?: (v: boolean) => void; recurringText?: string }) {
  return (
    <div className="mt-3 space-y-2 rounded-xl bg-bg2 p-3 text-[13px] leading-5">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
        <span>
          [필수] <a className="underline" href="/terms" target="_blank">이용약관</a>, <a className="underline" href="/privacy" target="_blank">개인정보 처리방침</a>,{" "}
          <a className="underline" href="/billing-policy" target="_blank">구독·결제·환불 안내</a>를 확인했고 동의합니다.
        </span>
      </label>
      {setRecurring && (
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={!!recurring} onChange={(e) => setRecurring(e.target.checked)} />
          <span>[필수] {recurringText}</span>
        </label>
      )}
    </div>
  );
}

function PlanCard({ plan, current, children }: { plan: PublicPlan; current?: boolean; children?: React.ReactNode }) {
  const extra = plan.entitlements.filter((f) => !["ai_blog", "brand_curriculum", "templates", "editor", "auto_publish", "publish_history"].includes(f));
  return (
    <div className={`flex flex-col rounded-2xl border p-5 ${current ? "border-brand" : "border-line"} bg-white`}>
      <div className="flex items-center gap-2">
        <p className="text-[18px] font-bold">{plan.name}</p>
        {current && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-dark">이용 중</span>}
      </div>
      <p className="mt-1 text-[22px] font-extrabold">
        {won(plan.price)}
        {plan.price != null && <span className="text-[14px] font-medium text-sub"> / 월</span>}
      </p>
      <p className="text-xs text-sub">
        글 {limitText(plan.content_limit)}편 · 이미지 {limitText(plan.image_limit)}장 / 월
      </p>
      <ul className="mt-3 flex-1 space-y-1.5 text-[14px]">
        {(plan.id === "plus" ? ["BASIC의 모든 기능", ...extra.map((f) => FEATURES[f as Feature])] : plan.entitlements.map((f) => FEATURES[f as Feature])).map((t) => (
          <li key={t} className="flex items-start gap-2">
            <Check size={15} className="mt-0.5 shrink-0 text-ok" /> {t}
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}

export default function BillingView({ notify, onChanged }: { notify: (m: string) => void; onChanged: () => void }) {
  const [d, setD] = useState<BillingData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);
  const [recurring, setRecurring] = useState(false);
  const [leave, setLeave] = useState("");

  const load = useCallback(async () => {
    const r = await fetch("/api/billing", { cache: "no-store" }).catch(() => null);
    const j = await r?.json().catch(() => null);
    if (!r?.ok || !j) return setErr(j?.error || "구독 정보를 불러오지 못했습니다.");
    setD(j);
    setErr(null);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  /** 카드 등록 결제창(체험 시작·구독·카드 변경) */
  const registerCard = (kind: "trial" | "subscribe" | "change_card", planId?: string) =>
    run(kind, async () => {
      const r = await post({ action: "intent", kind, planId, agree: { terms, recurring } });
      if (!r.ok) return notify(String(r.j.error ?? "결제창을 열지 못했습니다."));
      try {
        await openCardRegistration(r.j as { clientKey: string; customerKey: string; successUrl: string; failUrl: string; customerEmail: string | null });
      } catch {
        notify("결제창을 열지 못했습니다. 팝업 차단을 확인하고 다시 시도해 주세요.");
      }
    });

  const act = (key: string, body: object, done: (j: Record<string, unknown>) => string) =>
    run(key, async () => {
      const r = await post(body);
      if (!r.ok) {
        if (r.j.code === "NEED_CARD") return registerCard("subscribe", (body as { planId?: string }).planId);
        return notify(String(r.j.error ?? "처리하지 못했습니다."));
      }
      notify(done(r.j));
      setTerms(false);
      setRecurring(false);
      await load();
      onChanged();
    });

  if (err) return <div className="p-8 text-err">{err}</div>;
  if (!d)
    return (
      <div className="flex flex-1 items-center justify-center text-sub">
        <Loader2 className="animate-spin" />
      </div>
    );

  const e = d.entitlement;
  const status = e?.status ?? "none";
  const cur = d.plans.find((p) => p.id === e?.planId);
  const selected = d.plans.find((p) => p.id === (pick ?? e?.planId ?? d.plans.find((x) => x.active)?.id));
  const left = daysLeft(e?.periodEnd);
  const isSub = !!e?.subscriptionId && !e.legacy;
  const nextPlan = d.plans.find((p) => p.id === e?.nextPlanId);
  const sellable = d.plans.filter((p) => p.active && p.price != null);
  const canAct = d.canManage && d.payment.available;

  // 지금 할 수 있는 결제 동작
  let mode: "trial" | "subscribe" | "convert" | "manage" | "resume" | "fix" = "subscribe";
  if (status === "none" && d.trial.eligible) mode = "trial";
  else if (isSub && status === "trialing") mode = d.convertConfirmedAt ? "manage" : "convert";
  else if (isSub && status === "active") mode = "manage";
  else if (isSub && status === "canceled") mode = "resume";
  else if (isSub && status === "past_due") mode = "fix";

  const recurringText = selected?.price != null ? `${selected.name} 월 ${won(selected.price)}이 매월 자동결제되는 것에 동의합니다. 언제든 해지할 수 있고, 해지하면 이미 결제한 기간 끝까지 이용합니다.` : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="구독·결제" sub="요금제, 무료 체험, 결제 수단과 결제 내역" status={d.payment.test ? <span className="rounded-full bg-warn/15 px-2.5 py-1 font-semibold text-warn">테스트 결제 모드 · 실제로 결제되지 않습니다</span> : undefined} />
      <div className="flex-1 overflow-auto">
        <div className="mx-auto w-full max-w-[880px] space-y-6 px-5 py-8 md:px-8">
          {/* 현재 상태 */}
          <section className="rounded-2xl border border-line bg-white p-6">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-[20px] font-bold">{e?.planName ?? "요금제 선택 전"}</h2>
              <span className={`rounded-full px-2.5 py-0.5 text-[13px] font-semibold ${e?.hasAccess ? "bg-ok/15 text-ok" : "bg-warn/15 text-warn"}`}>{e?.legacy ? "기존 생성권 이용 중" : STATUS_LABEL[status]}</span>
            </div>
            <dl className="mt-4 grid gap-3 text-[14px] sm:grid-cols-3">
              {status === "trialing" && (
                <div>
                  <dt className="text-sub">무료 체험 남은 기간</dt>
                  <dd className="text-[18px] font-bold">{left}일 <span className="text-[13px] font-normal text-sub">({date(e?.periodEnd)} 종료)</span></dd>
                </div>
              )}
              {isSub && (status === "active" || (status === "trialing" && d.convertConfirmedAt)) && !e?.cancelAtPeriodEnd && (
                <div>
                  <dt className="text-sub">다음 결제 예정</dt>
                  <dd className="text-[18px] font-bold">
                    {date(e?.periodEnd)} · {won(nextPlan?.price ?? e?.price ?? null)}
                  </dd>
                  {nextPlan && <dd className="text-xs text-sub">이 날부터 {nextPlan.name}으로 바뀝니다</dd>}
                </div>
              )}
              {status === "canceled" && (
                <div>
                  <dt className="text-sub">이용 가능 기간</dt>
                  <dd className="text-[18px] font-bold">{date(e?.periodEnd)}까지</dd>
                  <dd className="text-xs text-sub">이후 자동결제되지 않습니다</dd>
                </div>
              )}
              {e?.hasAccess && (
                <div>
                  <dt className="text-sub">이번 기간 사용량</dt>
                  <dd className="text-[15px]">
                    글 <b>{e.usage.content.used}</b>/{limitText(e.usage.content.limit)} · 이미지 <b>{e.usage.image.used}</b>/{limitText(e.usage.image.limit)}
                  </dd>
                </div>
              )}
            </dl>
            {status === "trialing" && !d.convertConfirmedAt && (
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-bg2 px-4 py-3 text-[14px]">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" />
                체험이 끝나도 자동으로 결제되지 않습니다. 계속 쓰려면 아래에서 구독을 확정해 주세요. 확정하지 않으면 {date(e?.periodEnd)}부터 새 글 만들기가 멈추고, 만든 글은 그대로 볼 수 있어요.
              </p>
            )}
            {status === "trialing" && d.convertConfirmedAt && (
              <p className="mt-4 text-[14px] text-sub">유료 전환을 확정했습니다. 체험 종료일({date(e?.periodEnd)})에 등록한 카드로 첫 결제가 진행됩니다.</p>
            )}
            {status === "pending" && <p className="mt-4 text-[14px]">무료 체험이 끝났습니다. 구독을 확정하면 바로 이어서 쓸 수 있어요.</p>}
            {status === "past_due" && <p className="mt-4 text-[14px] text-err">최근 결제가 완료되지 않아 새 글 만들기가 잠겼습니다. 카드를 바꾸거나 다시 결제해 주세요.</p>}
            {status === "expired" && <p className="mt-4 text-[14px]">이용 기간이 끝났습니다. 다시 구독하면 이어서 쓸 수 있어요. 만든 글은 그대로 남아 있습니다.</p>}
            {!d.canManage && <p className="mt-4 text-[13px] text-sub">구독과 결제는 학원 소유자 계정만 바꿀 수 있습니다.</p>}
            {!d.payment.available && <p className="mt-4 text-[13px] text-warn">결제 준비 중입니다. 준비가 끝나면 이 화면에서 바로 신청할 수 있어요.</p>}
          </section>

          {/* 요금제 */}
          <section>
            <h2 className="mb-3 text-[17px] font-bold">
              {mode === "trial" ? `요금제를 고르고 ${d.trial.days}일 무료 체험을 시작하세요` : mode === "manage" ? "요금제 변경" : "요금제"}
            </h2>
            {sellable.length === 0 && <p className="rounded-2xl border border-line bg-white p-5 text-[14px] text-sub">요금제를 준비하고 있습니다. 가격이 정해지면 이곳에서 신청할 수 있어요.</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              {d.plans.map((p) => (
                <PlanCard key={p.id} plan={p} current={p.id === cur?.id && e?.hasAccess}>
                  {p.active && p.price != null && canAct && (
                    <button className={`btn mt-4 w-full ${selected?.id === p.id ? "btn-primary" : ""}`} onClick={() => setPick(p.id)} aria-pressed={selected?.id === p.id}>
                      {selected?.id === p.id ? "선택됨" : "선택"}
                    </button>
                  )}
                </PlanCard>
              ))}
            </div>

            {canAct && selected && selected.active && selected.price != null && (
              <div className="mt-4 rounded-2xl border border-line bg-white p-5">
                {mode === "trial" && (
                  <>
                    <p className="text-[15px] font-semibold">{selected.name} · {d.trial.days}일 무료 체험</p>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-[14px] text-sub">
                      <li>카드를 등록하면 체험이 바로 시작되고, 체험 동안 {selected.name}의 모든 기능을 쓸 수 있어요.</li>
                      <li>체험 중에는 결제되지 않으며, 체험이 끝나도 자동으로 결제되지 않습니다.</li>
                      <li>체험 후 계속 쓰려면 직접 구독을 확정해 주세요. 확정하면 월 {won(selected.price)}이 매월 결제됩니다.</li>
                      <li>무료 체험은 계정당 한 번만 받을 수 있어요.</li>
                    </ul>
                    <Consent terms={terms} setTerms={setTerms} />
                    <button className="btn btn-primary mt-4 w-full gap-2" disabled={!terms || !!busy} onClick={() => registerCard("trial", selected.id)}>
                      {busy === "trial" ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />} 카드 등록하고 무료 체험 시작
                    </button>
                  </>
                )}
                {(mode === "subscribe" || mode === "convert" || mode === "fix") && (
                  <>
                    <p className="text-[15px] font-semibold">
                      {mode === "convert" ? `체험 후 ${selected.name} 구독 확정` : `${selected.name} 구독`} · 월 {won(selected.price)}
                    </p>
                    <p className="mt-1 text-[14px] text-sub">
                      {mode === "convert"
                        ? `체험 종료일(${date(e?.periodEnd)})에 첫 결제가 되고, 이후 매월 같은 날 결제됩니다. 체험 남은 기간은 그대로 이용해요.`
                        : "지금 첫 결제가 되고, 오늘부터 한 달씩 매월 같은 날 결제됩니다."}
                    </p>
                    <Consent terms={terms} setTerms={setTerms} recurring={recurring} setRecurring={setRecurring} recurringText={recurringText} />
                    <button
                      className="btn btn-primary mt-4 w-full gap-2"
                      disabled={!terms || !recurring || !!busy}
                      onClick={() =>
                        d.card
                          ? act("confirm", { action: "confirm", planId: selected.id, agree: { terms, recurring } }, (j) => (j.scheduled ? "구독을 확정했습니다. 체험 종료일에 결제됩니다." : "결제가 완료되었습니다. 바로 이어서 쓸 수 있어요."))
                          : registerCard("subscribe", selected.id)
                      }
                    >
                      {busy === "confirm" || busy === "subscribe" ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} />}
                      {mode === "convert" ? "구독 확정" : d.card ? `${won(selected.price)} 결제하고 구독 시작` : "카드 등록하고 구독 시작"}
                    </button>
                  </>
                )}
                {mode === "manage" && selected.id !== e?.planId && (
                  <>
                    <p className="text-[15px] font-semibold">{selected.name}으로 변경</p>
                    <p className="mt-1 text-[14px] text-sub">
                      {status === "trialing" ? "체험 중에는 바로 바뀝니다." : `다음 결제일(${date(e?.periodEnd)})부터 ${selected.name}(월 ${won(selected.price)})으로 바뀌고, 그날 바뀐 금액으로 결제됩니다. 그 전까지는 지금 요금제를 그대로 씁니다.`}
                    </p>
                    <Consent terms={terms} setTerms={setTerms} />
                    <button className="btn btn-primary mt-4 w-full" disabled={!terms || !!busy} onClick={() => act("change", { action: "change_plan", planId: selected.id, agree: { terms, recurring: true } }, (j) => (j.immediate ? "요금제를 바꿨습니다." : "다음 결제일부터 요금제가 바뀝니다."))}>
                      요금제 변경
                    </button>
                  </>
                )}
                {mode === "manage" && selected.id === e?.planId && nextPlan && (
                  <button className="btn w-full" disabled={!!busy} onClick={() => act("change", { action: "change_plan", planId: selected.id, agree: { terms: true, recurring: true } }, () => "요금제 변경 예약을 취소했습니다.")}>
                    예약한 요금제 변경 취소
                  </button>
                )}
                {mode === "resume" && (
                  <button className="btn btn-primary w-full" disabled={!!busy} onClick={() => act("resume", { action: "resume" }, () => "해지 예약을 취소했습니다.")}>
                    해지 취소하고 계속 이용
                  </button>
                )}
              </div>
            )}
          </section>

          {/* 결제 수단 */}
          {d.canManage && (
            <section className="rounded-2xl border border-line bg-white p-6">
              <h2 className="text-[17px] font-bold">결제 수단</h2>
              <div className="mt-3 flex flex-wrap items-center gap-3 text-[14px]">
                <CreditCard size={18} className="text-sub" />
                <span className="flex-1">{d.card ? `${d.card.company ?? "카드"} ${d.card.number ?? ""}` : "등록된 카드가 없습니다."}</span>
                {d.card && (
                  <button className="btn btn-sm" disabled={!!busy || !d.payment.available} onClick={() => registerCard("change_card")}>
                    카드 변경
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs text-sub">카드 번호는 토스페이먼츠 결제창에만 입력되며, 뚝딱 서버에는 저장되지 않습니다.</p>
              {isSub && (status === "active" || status === "trialing") && (
                <div className="mt-5 border-t border-line pt-4">
                  <button
                    className="btn btn-sm btn-ghost text-err"
                    disabled={!!busy}
                    onClick={() => {
                      if (confirm(status === "trialing" ? `무료 체험을 해지할까요? ${date(e?.periodEnd)}까지는 계속 쓸 수 있어요.` : `구독을 해지할까요? ${date(e?.periodEnd)}까지 이용하고 이후 결제되지 않습니다.`))
                        act("cancel", { action: "cancel" }, () => "해지했습니다. 남은 기간까지 이용할 수 있어요.");
                    }}
                  >
                    {status === "trialing" ? "무료 체험 해지" : "구독 해지"}
                  </button>
                </div>
              )}
            </section>
          )}

          {/* 결제 내역 */}
          <section className="rounded-2xl border border-line bg-white p-6">
            <h2 className="text-[17px] font-bold">결제 내역</h2>
            {d.payments.length === 0 ? (
              <p className="mt-3 text-[14px] text-sub">결제 내역이 없습니다.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[520px] text-[14px]">
                  <thead className="text-left text-xs text-sub">
                    <tr>
                      <th className="py-2">날짜</th>
                      <th>내용</th>
                      <th className="text-right">금액</th>
                      <th className="pl-4">상태</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-bg2">
                    {d.payments.map((p) => (
                      <tr key={p.orderId}>
                        <td className="py-2 tabular-nums">{date(p.at)}</td>
                        <td>
                          {d.plans.find((x) => x.id === p.planId)?.name ?? p.planId} {p.kind === "renewal" ? "정기결제" : p.kind === "subscription" ? "구독 결제" : "구매"}
                          {p.mode === "test" && <span className="ml-1 text-xs text-warn">(테스트)</span>}
                        </td>
                        <td className="text-right tabular-nums">{p.amount.toLocaleString()}원</td>
                        <td className="pl-4">
                          {PAY_STATUS[p.status] ?? p.status}
                          {p.failure && <span className="block text-xs text-err">{p.failure}</span>}
                        </td>
                        <td className="text-right">{p.receiptUrl && <a className="text-xs underline" href={p.receiptUrl} target="_blank" rel="noreferrer">영수증</a>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-sub">
              환불·해지 기준은 <a className="underline" href="/billing-policy" target="_blank">구독·결제·환불 안내</a>를 확인해 주세요.
            </p>
          </section>

          {/* 계정 */}
          <section className="rounded-2xl border border-line bg-white p-6">
            <h2 className="text-[17px] font-bold">회원 탈퇴</h2>
            <p className="mt-2 text-[14px] text-sub">
              탈퇴하면 정기결제가 멈추고, 등록한 카드 정보와 내가 소유한 학원의 글·설정·업로드 자료가 모두 삭제되며 되돌릴 수 없습니다. 결제 기록은 관련 법에 따라 정해진 기간 동안 보관됩니다.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input className="h-9 rounded-lg border border-line px-3 text-[14px]" placeholder="'탈퇴' 입력" value={leave} onChange={(ev) => setLeave(ev.target.value)} aria-label="탈퇴 확인 문구" />
              <button
                className="btn btn-sm text-err"
                disabled={leave !== "탈퇴" || !!busy}
                onClick={() =>
                  run("leave", async () => {
                    const r = await fetch("/api/account", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: leave }) }).catch(() => null);
                    const j = await r?.json().catch(() => ({}));
                    if (!r?.ok) return notify(j?.error || "탈퇴하지 못했습니다.");
                    window.location.href = "/login?left=1";
                  })
                }
              >
                탈퇴하기
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
