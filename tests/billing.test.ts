import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 빌링키 암호화·결제 모드 분리(외부 호출 없음)
describe("billing", () => {
  const env = { ...process.env };
  beforeEach(() => vi.resetModules());
  afterEach(() => {
    process.env = { ...env };
  });

  it("빌링키는 복호화 가능한 암호문으로만 저장되고, 변조되면 거부된다", async () => {
    process.env.BILLING_KEY_SECRET = "x".repeat(40);
    const { encrypt, decrypt } = await import("@/lib/billing");
    const c = encrypt("bk_test_123");
    expect(c).not.toContain("bk_test_123");
    expect(c).not.toBe(encrypt("bk_test_123")); // 매번 다른 IV
    expect(decrypt(c)).toBe("bk_test_123");
    const parts = c.split(".");
    parts[3] = Buffer.from("tampered").toString("base64");
    expect(() => decrypt(parts.join("."))).toThrow();
  });

  it("암호화 키가 없으면 카드 등록을 열지 않는다", async () => {
    process.env.TOSS_CLIENT_KEY = "test_ck_a";
    process.env.TOSS_SECRET_KEY = "test_sk_a";
    delete process.env.BILLING_KEY_SECRET;
    const { billingConfig, encrypt } = await import("@/lib/billing");
    expect(billingConfig()).toBeNull();
    expect(() => encrypt("x")).toThrow();
  });

  it("live 키는 운영 빌드가 아니면 쓰지 않는다(테스트/실결제 분리)", async () => {
    process.env.TOSS_CLIENT_KEY = "live_ck_a";
    process.env.TOSS_SECRET_KEY = "live_sk_a";
    process.env.BILLING_KEY_SECRET = "x".repeat(40);
    const { billingConfig } = await import("@/lib/billing");
    expect(billingConfig()).toBeNull(); // vitest 는 NODE_ENV=test
  });

  it("test 키는 test 모드로", async () => {
    process.env.TOSS_CLIENT_KEY = "test_ck_a";
    process.env.TOSS_SECRET_KEY = "test_sk_a";
    process.env.BILLING_KEY_SECRET = "x".repeat(40);
    const { billingConfig } = await import("@/lib/billing");
    expect(billingConfig()).toEqual({ mode: "test", clientKey: "test_ck_a" });
  });
});
