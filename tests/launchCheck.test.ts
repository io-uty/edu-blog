import { describe, expect, it } from "vitest";
import { envChecks } from "@/lib/launchCheckEnv";

// 출시 준비 점검: 설정 여부만 판단하고 비밀값은 결과에 절대 넣지 않는다
const secret = "live_sk_SUPERSECRETVALUE0000";
const env = {
  NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-SECRET",
  ANTHROPIC_API_KEY: "sk-ant-SECRET",
  OPENAI_API_KEY: "sk-SECRET",
  BILLING_KEY_SECRET: "b".repeat(32),
  CRON_SECRET: "c".repeat(16),
  TOSS_SECRET_KEY: secret,
  TOSS_CLIENT_KEY: "live_ck_PUBLIC",
  SMS_API_KEY: "k",
  SMS_API_SECRET: "s",
  SMS_SENDER: "0212345678",
  RESEND_API_KEY: "re_SECRET",
  MAIL_FROM: "a@b.c",
};

describe("출시 준비 환경변수 점검", () => {
  it("모두 있으면 전부 통과, 결과에 값이 없다", () => {
    const r = envChecks(env);
    expect(r.every((c) => c.ok)).toBe(true);
    const dump = JSON.stringify(r);
    for (const v of Object.values(env)) if (v.length > 6) expect(dump).not.toContain(v);
  });
  it("test 키·짧은 비밀값·빠진 키를 잡는다", () => {
    const r = envChecks({ ...env, TOSS_SECRET_KEY: "test_sk_x", TOSS_CLIENT_KEY: "test_ck_x", BILLING_KEY_SECRET: "short", SMS_SENDER: "", LLM_MODE: "mock" });
    const by = (l: string) => r.find((c) => c.label.includes(l))!;
    expect(by("토스").ok).toBe(false);
    expect(by("토스").detail).toContain("test");
    expect(by("BILLING_KEY_SECRET").ok).toBe(false);
    expect(by("문자").detail).toBe("빠짐: SMS_SENDER");
    expect(by("Anthropic").ok).toBe(false);
  });
  it("토스 두 키의 환경이 다르면 실패", () => {
    expect(envChecks({ ...env, TOSS_CLIENT_KEY: "test_ck_x" }).find((c) => c.label.includes("토스"))!.detail).toBe("두 키의 환경이 다름");
  });
});
