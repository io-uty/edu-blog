import "server-only";
import { randomUUID } from "node:crypto";
import { getSettings } from "./appSettings";
import { subscriptionMail, type SubMailKind } from "./mailTemplates";
import { supabaseAdmin } from "./supabase/server";

// 메일 발송(Resend REST, 패키지 없이 fetch). 키는 서버 환경변수로만 받는다.
// 키가 없으면 개발에서는 콘솔에만 찍고(MOCK), 운영에서는 보내지 않는다(보낸 것처럼 기록하지 않음).
const API_KEY = (process.env.RESEND_API_KEY ?? "").trim();
const FROM = (process.env.MAIL_FROM ?? "").trim();
export const MAIL_MOCK = !API_KEY || !FROM;
const MAIL_OFF = MAIL_MOCK && process.env.NODE_ENV === "production";

const mask = (e: string) => e.replace(/^(.{2}).*(@.*)$/, "$1***$2");

export async function sendMail(m: { to: string; subject: string; text: string; html: string; idempotencyKey: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  if (MAIL_OFF) return { ok: false, error: "MAIL_NOT_CONFIGURED" };
  if (MAIL_MOCK) {
    console.log(`[mail:mock] ${m.subject} → ${mask(m.to)}\n${m.text}`);
    return { ok: true, id: `mock_${randomUUID()}` };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": m.idempotencyKey.slice(0, 256) },
      body: JSON.stringify({ from: FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(10_000),
    });
    const b = (await res.json().catch(() => ({}))) as { id?: string; name?: string; message?: string };
    if (!res.ok || !b.id) return { ok: false, error: `${res.status} ${b.name ?? ""} ${String(b.message ?? "").slice(0, 120)}`.trim() };
    return { ok: true, id: b.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "fetch" };
  }
}

function siteUrl() {
  const u = process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
  return u.replace(/\/$/, "");
}

/** 학원 소유자의 인증된 메일 주소(없으면 null) */
async function ownerEmail(tenantId: string): Promise<string | null> {
  const admin = supabaseAdmin();
  const { data: m } = await admin.from("tenant_members").select("user_id").eq("tenant_id", tenantId).eq("role", "owner").limit(1).maybeSingle();
  if (!m) return null;
  const { data } = await admin.auth.admin.getUserById(m.user_id);
  return data.user?.email && data.user.email_confirmed_at ? data.user.email : null;
}

/**
 * 구독 안내 메일 한 통. 같은 (종류, 구독, key) 는 한 번만 보낸다(mail_log 선점).
 * 결제·크론 흐름을 막지 않도록 어떤 오류도 던지지 않는다.
 */
export async function notifySubscription(
  subId: string,
  kind: SubMailKind,
  key: string,
  extra: { amount?: number | null; date?: string | null; retryAt?: string | null; reason?: string | null; receiptUrl?: string | null } = {},
): Promise<"sent" | "skipped" | "failed"> {
  if (MAIL_OFF) return "skipped";
  const admin = supabaseAdmin();
  try {
    const { data: sub } = await admin.from("subscriptions").select("id, tenant_id, plan_id, price, trial_ends_at, expires_at, convert_confirmed_at, next_plan").eq("id", subId).maybeSingle();
    if (!sub) return "skipped";
    const to = await ownerEmail(sub.tenant_id);
    if (!to) return "skipped";
    const dedupe = `${sub.id}:${key}`;
    const claim = await admin.from("mail_log").insert({ tenant_id: sub.tenant_id, subscription_id: sub.id, kind, dedupe_key: dedupe }).select("id").maybeSingle();
    if (claim.error?.code === "23505") return "skipped";
    if (claim.error || !claim.data) {
      console.error("[mail:claim]", claim.error?.message);
      return "failed";
    }
    const planId = (sub.next_plan as { plan_id?: string } | null)?.plan_id ?? sub.plan_id;
    const [{ data: tenant }, { data: plan }, settings] = await Promise.all([
      admin.from("tenants").select("name").eq("id", sub.tenant_id).single(),
      admin.from("plans").select("name").eq("id", planId).maybeSingle(),
      getSettings(),
    ]);
    const mail = subscriptionMail(kind, {
      academy: tenant?.name ?? "학원",
      plan: plan?.name ?? planId ?? "구독",
      amount: extra.amount ?? (sub.next_plan as { price?: number } | null)?.price ?? sub.price,
      date: "date" in extra ? (extra.date ?? null) : sub.expires_at,
      confirmed: !!sub.convert_confirmed_at,
      retryAt: extra.retryAt,
      reason: extra.reason,
      receiptUrl: extra.receiptUrl,
      link: `${siteUrl()}/#/billing`,
      support: settings.support.email || settings.support.phone || null,
    });
    const r = await sendMail({ to, ...mail, idempotencyKey: `${kind}:${dedupe}` });
    if (r.ok) {
      await admin.from("mail_log").update({ status: "sent", provider_id: r.id }).eq("id", claim.data.id);
      return "sent";
    }
    console.error("[mail:send]", kind, r.error);
    await admin.from("mail_log").delete().eq("id", claim.data.id); // 다음 기회(크론)에 다시 보낼 수 있게
    return "failed";
  } catch (e) {
    console.error("[mail]", kind, e instanceof Error ? e.message : e);
    return "failed";
  }
}
