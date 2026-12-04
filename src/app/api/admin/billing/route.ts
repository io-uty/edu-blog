import { requireAdmin } from "@/lib/adminAuth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** 운영자: 결제 내역(실패·환불·해지 포함). ?status=failed|paid|canceled&mode=test|live */
export async function GET(req: Request) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  const u = new URL(req.url).searchParams;
  let q = supabaseAdmin()
    .from("payments")
    .select("order_id, plan_id, amount, canceled_amount, status, mode, kind, provider, created_at, verified_at, failure_code, failure_message, tenants(name, branch_name)")
    .order("created_at", { ascending: false })
    .limit(300);
  const status = u.get("status");
  if (status && ["pending", "paid", "failed", "canceled", "partial_canceled"].includes(status)) q = q.eq("status", status);
  const mode = u.get("mode");
  if (mode === "test" || mode === "live") q = q.eq("mode", mode);
  const [{ data }, { data: canceled }] = await Promise.all([
    q,
    supabaseAdmin().from("subscriptions").select("id, plan_id, status, canceled_at, expires_at, cancel_at_period_end, tenants(name, branch_name)").not("canceled_at", "is", null).order("canceled_at", { ascending: false }).limit(100),
  ]);
  const name = (t: unknown) => {
    const x = t as { name: string; branch_name: string | null } | null;
    return x ? [x.name, x.branch_name].filter(Boolean).join(" ") : "(삭제된 학원)";
  };
  return Response.json({
    payments: (data ?? []).map((p) => ({ ...p, tenant: name(p.tenants), tenants: undefined })),
    cancellations: (canceled ?? []).map((s) => ({ ...s, tenant: name(s.tenants), tenants: undefined })),
  });
}
