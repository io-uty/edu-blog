import { describe, expect, it } from "vitest";
import { saasMetrics } from "@/lib/saasMetrics";

const NOW = Date.parse("2026-12-20T00:00:00Z");
const d = (days: number) => new Date(NOW + days * 86_400_000).toISOString();
const base = { subscriptionPlans: new Set(["basic", "plus"]), acct: (t: string) => t, inRange: () => true };

describe("saasMetrics", () => {
  it("상태별 계정 수·MRR(테스트 결제 분리)·전환율", () => {
    const m = saasMetrics(
      {
        ...base,
        subs: [
          { tenant_id: "a", plan_id: "basic", status: "active", started_at: d(-5), expires_at: d(25), price: 10000, mode: "live", trial_ends_at: d(-6) },
          { tenant_id: "b", plan_id: "plus", status: "active", started_at: d(-5), expires_at: d(25), price: 20000, mode: "test", trial_ends_at: null },
          { tenant_id: "c", plan_id: "plus", status: "trialing", started_at: d(-1), expires_at: d(6), price: 20000, mode: "live", trial_ends_at: d(6) },
          { tenant_id: "d", plan_id: "basic", status: "trialing", started_at: d(-8), expires_at: d(-1), price: 10000, mode: "live", trial_ends_at: d(-1) },
          { tenant_id: "e", plan_id: "trial", status: "trialing", started_at: d(-1), expires_at: null, price: null, mode: null, trial_ends_at: null },
        ],
        payments: [
          { tenant_id: "a", amount: 10000, status: "paid", mode: "live", kind: "subscription", created_at: d(-5), verified_at: d(-5) },
          { tenant_id: "d", amount: 10000, status: "failed", mode: "live", kind: "subscription", created_at: d(-1), verified_at: null },
        ],
      },
      NOW,
    );
    expect(m).toMatchObject({ trialing: 1, pendingConfirm: 1, basic: 1, plus: 1, mrrLive: 10000, mrrTest: 20000, paySuccessLive: 1, payFailLive: 1, trialEnded: 2, converted: 1 });
    expect(m.conversionRate).toBe(0.5);
  });
});
