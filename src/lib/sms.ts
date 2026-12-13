import "server-only";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { LMS_MAX_BYTES, smsBytes, smsType } from "./tuitionNotice";
import { consume, refund } from "./usage";
import { supabaseAdmin } from "./supabase/server";

// 문자 발송(솔라피 SOLAPI). 키는 서버 환경변수로만 받는다. 키가 하나라도 없으면 실제 발송 없이 콘솔에만 찍는다(MOCK).
const API_KEY = (process.env.SMS_API_KEY ?? "").trim();
const API_SECRET = (process.env.SMS_API_SECRET ?? "").trim();
const SENDER = (process.env.SMS_SENDER ?? "").replace(/\D/g, "");
export const IS_MOCK = !API_KEY || !API_SECRET || !SENDER;
/** 운영에서 키가 없으면 보낸 것처럼 기록하지 않고 발송을 막는다(MOCK 은 개발용) */
export const SMS_READY = !IS_MOCK || process.env.NODE_ENV !== "production";

const mask = (p: string) => `${p.slice(0, 3)}****${p.slice(-4)}`;

/** 한 건 발송. 90바이트(EUC-KR) 넘으면 LMS. */
export async function sendSms(to: string, text: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (smsBytes(text) > LMS_MAX_BYTES) return { ok: false, error: "문자가 너무 깁니다. 문구를 줄여 주세요." };
  const type = smsType(text);
  if (!SMS_READY) return { ok: false, error: "문자 발송 준비 중입니다." };
  if (IS_MOCK) {
    console.log(`[sms:mock] ${type} → ${mask(to)}\n${text}`);
    return { ok: true, id: `mock_${randomUUID()}` };
  }
  const date = new Date().toISOString();
  const salt = randomBytes(16).toString("hex");
  const signature = createHmac("sha256", API_SECRET).update(date + salt).digest("hex");
  try {
    const res = await fetch("https://api.solapi.com/messages/v4/send", {
      method: "POST",
      headers: { Authorization: `HMAC-SHA256 apiKey=${API_KEY}, date=${date}, salt=${salt}, signature=${signature}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { to, from: SENDER, text, type } }),
      signal: AbortSignal.timeout(15_000),
    });
    const b = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof b.messageId !== "string") {
      console.error("[sms:send]", res.status, b.errorCode ?? b.statusCode);
      return { ok: false, error: `문자 업체가 거절했습니다(${String(b.errorCode ?? b.statusCode ?? res.status)}${b.errorMessage ? `: ${String(b.errorMessage).slice(0, 120)}` : ""}).` };
    }
    return { ok: true, id: b.messageId };
  } catch {
    // shortcut: 시간 초과 뒤 업체가 실제로 접수했을 수 있다(그러면 재발송 시 두 번 감). 업체 조회 API로 확인하는 정리 작업은 문자량이 늘면 추가.
    return { ok: false, error: "문자 업체에 연결하지 못했습니다. 잠시 뒤 다시 보내 주세요." };
  }
}

export type DeliverResult = { status: "sent" | "failed" | "skipped" | "limit"; error?: string };

/**
 * 학원비 안내 한 건: 납부 확인 → 발송 기록 선점(같은 학생·같은 달 한 번) → 사용량 차감 → 발송 → 결과 저장.
 * 실패하면 기록을 failed 로 남기고 사용량을 되돌린다. 실패한 기록만 다시 보낼 수 있다.
 */
export async function deliverTuitionNotice(
  c: { tenantId: string; userId: string | null; period: string },
  s: { id: string; parent_phone: string },
  body: string,
): Promise<DeliverResult> {
  const db = supabaseAdmin();
  const paid = await db.from("tuition_payments").select("id").eq("student_id", s.id).eq("period", c.period).maybeSingle();
  if (paid.data) return { status: "skipped", error: "이번 달 납부 완료" };

  const row = { tenant_id: c.tenantId, student_id: s.id, phone: s.parent_phone, body, kind: "tuition", period: c.period, status: "queued", error: null };
  let claim = await db.from("sms_messages").insert(row).select("id").maybeSingle();
  if (claim.error?.code === "23505") {
    // shortcut: 'queued' 로 멈춘 기록(발송 도중 서버 중단)은 다시 잡지 않는다. 생기면 운영자가 failed 로 바꿔 재발송.
    claim = await db.from("sms_messages").update(row).eq("student_id", s.id).eq("kind", "tuition").eq("period", c.period).eq("status", "failed").select("id").maybeSingle();
    if (!claim.error && !claim.data) return { status: "skipped", error: "이번 달 이미 보냈습니다" };
  }
  if (claim.error || !claim.data) {
    console.error("[sms:claim]", claim.error?.message);
    return { status: "failed", error: "발송 기록을 만들지 못했습니다." };
  }
  const id: string = claim.data.id;
  const fail = async (error: string) => {
    await db.from("sms_messages").update({ status: "failed", error }).eq("id", id);
  };

  const key = `sms:${id}:${Date.now()}`; // 재발송마다 새 차감(실패분은 환불)
  const usage = await consume(c.tenantId, c.userId, "sms", key).catch((e: Error) => (console.error("[sms:usage]", e.message), null));
  if (!usage) {
    await fail("사용량을 확인하지 못했습니다.");
    return { status: "failed", error: "사용량을 확인하지 못했습니다." };
  }
  if (!usage.allowed) {
    const error = usage.usage_limit ? `이번 달 문자 한도(${usage.usage_limit}건)를 다 썼습니다.` : "지금 요금제에서는 문자를 보낼 수 없습니다.";
    await fail(error);
    return { status: "limit", error };
  }

  const r = await sendSms(s.parent_phone, body);
  if (r.ok) {
    await db.from("sms_messages").update({ status: "sent", provider_message_id: r.id, sent_at: new Date().toISOString(), error: null }).eq("id", id);
    return { status: "sent" };
  }
  await fail(r.error);
  await refund(c.tenantId, c.userId, "sms", key);
  return { status: "failed", error: r.error };
}
