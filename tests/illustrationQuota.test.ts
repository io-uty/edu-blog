import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// 학원이 없는 계정이 이미지 API 를 차감 없이 부르지 못하는지 확인한다.
const session = vi.hoisted(() => ({ current: null as null | { user: { id: string }; tenantId: string | null } }));
const consume = vi.hoisted(() => vi.fn());
const gate = vi.hoisted(() => ({ res: null as Response | null }));

vi.mock("@/lib/supabase/server", () => ({
  SUPABASE_ENABLED: true,
  getSession: async () => session.current,
  UNAUTHORIZED: () => Response.json({ error: "login" }, { status: 401 }),
  NO_TENANT_YET: () => Response.json({ error: "no tenant" }, { status: 403 }),
}));
vi.mock("@/lib/usage", () => ({ consume, refund: vi.fn() }));
vi.mock("@/lib/entitlements", () => ({ requireFeature: async () => gate.res }));

let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubEnv("OPENAI_API_KEY", "test-key"); // 라우트가 모듈을 읽을 때 키를 확인한다
  ({ POST } = await import("@/app/api/images/illustration/route"));
}, 120_000);

const call = () => POST(new Request("http://localhost/api/images/illustration", { method: "POST", body: JSON.stringify({ scene: "a desk" }) }));

afterEach(() => {
  consume.mockReset();
  gate.res = null;
});
afterAll(() => vi.unstubAllEnvs());

describe("/api/images/illustration 차감", () => {
  it("로그인하지 않으면 401", async () => {
    session.current = null;
    expect((await call()).status).toBe(401);
  });

  it("학원이 없는 계정은 403, 이미지 API·차감을 부르지 않는다", async () => {
    session.current = { user: { id: "u1" }, tenantId: null };
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect((await call()).status).toBe(403);
    expect(consume).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("구독·체험이 없으면(권한 검사 402) 차감·이미지 API 를 부르지 않는다", async () => {
    session.current = { user: { id: "u1" }, tenantId: "t1" };
    gate.res = Response.json({ code: "SUBSCRIPTION_REQUIRED" }, { status: 402 });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect((await call()).status).toBe(402);
    expect(consume).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("학원이 있으면 먼저 차감하고, 한도 초과면 402", async () => {
    session.current = { user: { id: "u1" }, tenantId: "t1" };
    consume.mockResolvedValue({ allowed: false, used: 50, usage_limit: 50 });
    expect((await call()).status).toBe(402);
    expect(consume).toHaveBeenCalledWith("t1", "u1", "image", expect.stringMatching(/^img:/));
  });
});
