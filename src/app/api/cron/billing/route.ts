import { billingConfig, chargeSubscription, reconcilePending } from "@/lib/billing";
import { purgeOldAudio } from "@/lib/consultRun";
import { cronAuthorized as authorized } from "@/lib/cronAuth";
import { recordCronRun } from "@/lib/launchCheck";
import { notifySubscription } from "@/lib/mail";
import { trialReminderKind } from "@/lib/mailTemplates";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * 정기결제 작업(Vercel Cron, CRON_SECRET 필요).
 * 1) 결과를 모르는 결제 정리 2) 갱신·체험 후 확정분 결제 3) 기간이 지난 상태 표시 정리 4) 보관 기간(30일)이 지난 상담 녹음 원본 삭제
 * 5) 안내 메일: 체험 종료 3일 전·당일, 기간 만료(결제 성공·실패·해지 메일은 그 처리 자리에서 보낸다).
 * 사용자가 확정하지 않은 체험은 결제하지 않는다(구독 확정 대기로만 바꾼다).
 */
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const admin = supabaseAdmin();
  const out = { reconciled: 0, charged: 0, failed: 0, pending: 0, labeled: 0, audioPurged: 0, mails: 0 };
  const cfg = billingConfig();
  if (cfg) {
    out.reconciled = await reconcilePending();
    const { data: due, error } = await admin.rpc("claim_due_subscriptions", { p_mode: cfg.mode, p_limit: 50 });
    if (error) console.error("[cron:claim]", error.message);
    for (const s of (due ?? []) as { id: string }[]) {
      const r = await chargeSubscription(s.id, true);
      if (r.ok) out.charged++;
      else if (r.pending) out.pending++;
      else out.failed++;
    }
  }
  const now = new Date().toISOString();
  const a = await admin.from("subscriptions").update({ status: "pending", updated_at: now }).eq("status", "trialing").is("convert_confirmed_at", null).lte("expires_at", now).not("trial_ends_at", "is", null).select("id");
  const b = await admin.from("subscriptions").update({ status: "expired", updated_at: now }).eq("status", "canceled").lte("expires_at", now).select("id, expires_at");
  out.labeled = (a.data?.length ?? 0) + (b.data?.length ?? 0);
  out.audioPurged = await purgeOldAudio();

  const sent = (r: string) => r === "sent" && out.mails++;
  for (const s of b.data ?? []) sent(await notifySubscription(s.id, "expired", `expired:${s.expires_at}`));
  const soon = await admin.from("subscriptions").select("id, trial_ends_at").eq("status", "trialing").gt("trial_ends_at", now).lte("trial_ends_at", new Date(Date.now() + 72 * 3_600_000).toISOString());
  for (const s of soon.data ?? []) {
    const kind = trialReminderKind(s.trial_ends_at);
    if (kind) sent(await notifySubscription(s.id, kind, `${kind}:${s.trial_ends_at}`, { date: s.trial_ends_at }));
  }
  console.log("[cron:billing]", JSON.stringify(out));
  await recordCronRun("billing", out);
  return Response.json(out);
}
