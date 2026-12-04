import { beforeEach, describe, expect, it, vi } from "vitest";

// requireFeature: 점검 모드 → 구독 상태 → 요금제 기능 순서로 서버에서 막는지
const row = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const settings = vi.hoisted(() => ({ maintenance: { on: false, message: "" } }));

vi.mock("@/lib/appSettings", () => ({ getSettings: async () => settings }));
vi.mock("@/lib/supabase/server", () => {
  const chain = { select: () => chain, in: () => chain, gte: () => chain, then: (f: (r: unknown) => unknown) => Promise.resolve({ data: [{ usage_type: "content", quantity: 3 }] }).then(f) };
  return {
    SUPABASE_ENABLED: true,
    supabaseAdmin: () => ({
      rpc: async (name: string) => ({ data: name === "current_entitlement" ? [row.current] : ["t1"], error: null }),
      from: () => chain,
    }),
  };
});

const { requireFeature, getEntitlement } = await import("@/lib/entitlements");
const s = (admin = false) => ({ user: { id: "u1" }, tenantId: "t1", role: "owner", isPlatformAdmin: admin, db: {} }) as never;
const base = { subscription_id: "s1", plan_id: "basic", plan_name: "BASIC", status: "trialing", effective_status: "trialing", has_access: true, entitlements: ["ai_blog", "editor"], content_limit: 10, image_limit: 5, period_start: "2026-12-01", period_end: "2026-12-08", price: 1000, cancel_at_period_end: false, next_plan_id: null, mode: "test", legacy: false };

describe("requireFeature", () => {
  beforeEach(() => {
    row.current = { ...base };
    settings.maintenance = { on: false, message: "" };
  });

  it("로그인·학원 없으면 막는다", async () => {
    expect((await requireFeature(null, "ai_blog"))?.status).toBe(401);
    expect((await requireFeature({ ...(s() as object), tenantId: null } as never, "ai_blog"))?.status).toBe(403);
  });
  it("요금제에 있는 기능은 통과", async () => {
    expect(await requireFeature(s(), "ai_blog")).toBeNull();
  });
  it("요금제에 없는 기능은 402 PLAN_REQUIRED", async () => {
    const r = await requireFeature(s(), "topic_recommend");
    expect(r?.status).toBe(402);
    expect((await r!.json()).code).toBe("PLAN_REQUIRED");
  });
  it("체험 종료(확정 대기)는 402 SUBSCRIPTION_REQUIRED", async () => {
    row.current = { ...base, effective_status: "pending", has_access: false };
    const r = await requireFeature(s(), "ai_blog");
    expect(r?.status).toBe(402);
    expect(await r!.json()).toMatchObject({ code: "SUBSCRIPTION_REQUIRED", status: "pending" });
  });
  it("점검 모드는 운영자만 통과", async () => {
    settings.maintenance = { on: true, message: "점검" };
    expect((await requireFeature(s(), "ai_blog"))?.status).toBe(503);
    expect(await requireFeature(s(true), "ai_blog")).toBeNull();
  });
  it("이번 기간 사용량을 함께 돌려준다", async () => {
    const e = await getEntitlement("t1");
    expect(e.usage.content).toEqual({ used: 3, limit: 10 });
    expect(e.features).toEqual(["ai_blog", "editor"]);
  });
});
