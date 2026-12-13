// 출시 준비 점검 중 환경변수 부분(순수 함수). 값은 절대 돌려주지 않고 있음/없음·test/live 만 판단한다.

export interface LaunchCheck {
  group: string;
  label: string;
  ok: boolean;
  detail?: string;
}

type Env = Record<string, string | undefined>;
const has = (e: Env, k: string, min = 1) => (e[k] ?? "").trim().length >= min;

export function envChecks(e: Env): LaunchCheck[] {
  const g = "환경변수";
  const sk = /^(test|live)_sk_/.exec((e.TOSS_SECRET_KEY ?? "").trim())?.[1];
  const ck = /^(test|live)_ck_/.exec((e.TOSS_CLIENT_KEY ?? "").trim())?.[1];
  const toss = !sk || !ck ? "없음" : sk !== ck ? "두 키의 환경이 다름" : sk;
  const sms = ["SMS_API_KEY", "SMS_API_SECRET", "SMS_SENDER"].filter((k) => !has(e, k));
  const mail = ["RESEND_API_KEY", "MAIL_FROM"].filter((k) => !has(e, k));
  return [
    { group: g, label: "Supabase 서버 키", ok: has(e, "SUPABASE_SERVICE_ROLE_KEY") && has(e, "NEXT_PUBLIC_SUPABASE_URL") },
    { group: g, label: "Anthropic API 키(글 생성)", ok: has(e, "ANTHROPIC_API_KEY") && e.LLM_MODE !== "mock", detail: e.LLM_MODE === "mock" ? "LLM_MODE=mock" : undefined },
    { group: g, label: "OpenAI API 키(이미지·받아쓰기)", ok: has(e, "OPENAI_API_KEY") },
    { group: g, label: "결제 키 암호화(BILLING_KEY_SECRET, 32자 이상)", ok: has(e, "BILLING_KEY_SECRET", 32) },
    { group: g, label: "크론 비밀값(CRON_SECRET, 16자 이상)", ok: has(e, "CRON_SECRET", 16) },
    { group: g, label: "토스 결제 키(실결제)", ok: toss === "live", detail: toss === "live" ? "live" : toss === "test" ? "test 키(실결제 안 됨)" : toss },
    { group: g, label: "문자(솔라피) 키", ok: sms.length === 0, detail: sms.length ? `빠짐: ${sms.join(", ")}` : undefined },
    { group: g, label: "안내 메일(Resend) 키", ok: mail.length === 0, detail: mail.length ? `빠짐: ${mail.join(", ")}` : undefined },
  ];
}
