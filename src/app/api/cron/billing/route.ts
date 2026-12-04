import { timingSafeEqual } from "node:crypto";
import { billingConfig, chargeSubscription, reconcilePending } from "@/lib/billing";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  return secret.length >= 16 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/**
 * 정기결제 작업(Vercel Cron, CRON_SECRET 필요).
 * 1) 결과를 모르는 결제 정리 2) 갱신·체험 후 확정분 결제 3) 기간이 지난 상태 표시 정리.
 * 사용자가 확정하지 않은 체험은 결제하지 않는다(구독 확정 대기로만 바꾼다).
 */
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const admin = supabaseAdmin();
  const out = { reconciled: 0, charged: 0, failed: 0, pending: 0, labeled: 0 };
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
  const b = await admin.from("subscriptions").update({ status: "expired", updated_at: now }).eq("status", "canceled").lte("expires_at", now).select("id");
  out.labeled = (a.data?.length ?? 0) + (b.data?.length ?? 0);
  console.log("[cron:billing]", JSON.stringify(out));
  return Response.json(out);
}
