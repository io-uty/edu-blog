// 구독 운영 지표(관리자 대시보드). DB 원본 행만 받아 계산한다(추정 없음). 테스트 결제(mode=test)는 매출에서 분리한다.

export interface SubRow {
  tenant_id: string;
  plan_id: string;
  status: string;
  started_at: string;
  expires_at: string | null;
  price: number | null;
  mode: string | null;
  trial_ends_at: string | null;
}
export interface PayRow {
  tenant_id: string | null;
  amount: number;
  status: string;
  mode: string;
  kind?: string | null;
  created_at: string;
  verified_at: string | null;
}

export function saasMetrics(
  input: { subs: SubRow[]; payments: PayRow[]; subscriptionPlans: Set<string>; acct: (tenantId: string) => string; inRange: (iso: string | null | undefined) => boolean },
  now = Date.now(),
) {
  const live = (iso: string | null) => !iso || new Date(iso).getTime() > now;
  // 계정별 가장 최근 정기구독
  const latest = new Map<string, SubRow>();
  for (const s of [...input.subs].filter((s) => input.subscriptionPlans.has(s.plan_id)).sort((a, b) => a.started_at.localeCompare(b.started_at)))
    latest.set(input.acct(s.tenant_id), s);
  const cur = [...latest.values()];
  const inPeriod = (s: SubRow) => (s.status === "active" || s.status === "canceled") && live(s.expires_at);
  const byPlan = (plan: string) => cur.filter((s) => s.plan_id === plan && inPeriod(s)).length;
  const mrr = (mode: string) => cur.filter((s) => s.status === "active" && live(s.expires_at) && s.mode === mode).reduce((a, s) => a + (s.price ?? 0), 0);

  // 유료 전환율: 체험이 끝난 계정 중 구독 결제가 한 번이라도 된 비율
  const trialEnded = cur.filter((s) => s.trial_ends_at && new Date(s.trial_ends_at).getTime() <= now);
  const paidAccts = new Set(input.payments.filter((p) => p.status === "paid" && p.tenant_id && (p.kind === "subscription" || p.kind === "renewal")).map((p) => input.acct(p.tenant_id!)));
  const converted = trialEnded.filter((s) => paidAccts.has(input.acct(s.tenant_id))).length;

  const subPays = input.payments.filter((p) => (p.kind === "subscription" || p.kind === "renewal") && input.inRange(p.verified_at ?? p.created_at));
  const count = (status: string, mode: string) => subPays.filter((p) => p.status === status && p.mode === mode).length;
  return {
    trialing: cur.filter((s) => s.status === "trialing" && live(s.expires_at)).length,
    pendingConfirm: cur.filter((s) => s.status === "pending" || (s.status === "trialing" && !live(s.expires_at))).length,
    pastDue: cur.filter((s) => s.status === "past_due").length,
    basic: byPlan("basic"),
    plus: byPlan("plus"),
    mrrLive: mrr("live"),
    mrrTest: mrr("test"),
    paySuccessLive: count("paid", "live"),
    payFailLive: count("failed", "live"),
    paySuccessTest: count("paid", "test"),
    payFailTest: count("failed", "test"),
    trialEnded: trialEnded.length,
    converted,
    conversionRate: trialEnded.length ? converted / trialEnded.length : null,
  };
}
