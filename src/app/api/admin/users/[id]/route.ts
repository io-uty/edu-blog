import { z } from "zod";
import { audit, requireAdmin, requireAdminWrite } from "@/lib/adminAuth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
const Id = z.string().uuid();

/** 운영자: 사용자 상세(학원·구독 이력·결제·콘텐츠 생성/발행 이력). 열람도 기록한다. 글 본문은 내려주지 않는다. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  const id = Id.safeParse((await params).id);
  if (!id.success) return Response.json({ error: "잘못된 사용자입니다." }, { status: 400 });
  const db = supabaseAdmin();
  const { data: u } = await db.auth.admin.getUserById(id.data);
  if (!u.user) return Response.json({ error: "사용자를 찾을 수 없습니다." }, { status: 404 });
  const { data: ms } = await db.from("tenant_members").select("tenant_id, role, tenants(name, branch_name, academy_type, created_at)").eq("user_id", id.data);
  const tids = (ms ?? []).map((m) => m.tenant_id);
  const [subs, pays, projects, usage, flags, ent] = await Promise.all([
    db.from("subscriptions").select("id, tenant_id, plan_id, status, started_at, expires_at, trial_ends_at, price, mode, cancel_at_period_end, convert_confirmed_at, retry_count, admin_note").in("tenant_id", tids).order("started_at", { ascending: false }),
    db.from("payments").select("order_id, plan_id, amount, status, mode, kind, provider, created_at, verified_at, failure_message").or(`customer_ref.eq.${id.data}${tids.length ? `,tenant_id.in.(${tids.join(",")})` : ""}`).order("created_at", { ascending: false }).limit(100),
    db.from("projects").select("id, tenant_id, title, content_type, status, created_at, published_confirmed_at").in("tenant_id", tids).order("created_at", { ascending: false }).limit(200),
    db.from("usage_ledger").select("usage_type, quantity, created_at").in("tenant_id", tids).order("created_at", { ascending: false }).limit(500),
    db.from("account_flags").select("suspended_at, reason, trial_used_at").eq("user_id", id.data).maybeSingle(),
    tids.length ? db.rpc("current_entitlement", { p_tenant: (ms ?? []).find((m) => m.role === "owner")?.tenant_id ?? tids[0] }) : Promise.resolve({ data: null }),
  ]);
  await audit(a.user, "view_user", id.data);
  return Response.json({
    user: { id: u.user.id, email: u.user.email, createdAt: u.user.created_at, confirmed: !!u.user.email_confirmed_at, lastSignIn: u.user.last_sign_in_at ?? null, provider: u.user.app_metadata?.provider ?? null },
    flags: flags.data,
    entitlement: Array.isArray(ent.data) ? ent.data[0] : ent.data,
    tenants: (ms ?? []).map((m) => ({ id: m.tenant_id, role: m.role, ...(m.tenants as unknown as object) })),
    subscriptions: subs.data ?? [],
    payments: pays.data ?? [],
    projects: projects.data ?? [],
    usage: {
      content: (usage.data ?? []).filter((x) => x.usage_type === "content").reduce((s, x) => s + x.quantity, 0),
      image: (usage.data ?? []).filter((x) => x.usage_type === "image").reduce((s, x) => s + x.quantity, 0),
    },
  });
}

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("suspend"), reason: z.string().trim().min(1).max(300) }),
  z.object({ action: z.literal("unsuspend") }),
  // 구독 상태 직접 변경(고객 응대·오류 정정). 결제 없이 기간을 늘리는 것도 여기서만, 사유 필수.
  z.object({ action: z.literal("set_subscription"), subscriptionId: z.string().uuid(), status: z.enum(["trialing", "active", "past_due", "canceled", "expired", "pending"]), extendDays: z.number().int().min(0).max(365).default(0), note: z.string().trim().min(1).max(300) }),
  z.object({ action: z.literal("reset_trial"), note: z.string().trim().min(1).max(300) }),
]);

/** 운영자: 이용 정지·재활성화, 구독 상태 변경. 모든 작업은 사유와 함께 기록된다. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await requireAdminWrite(req);
  if (!a.ok) return a.res;
  const id = Id.safeParse((await params).id);
  const p = Action.safeParse(await req.json().catch(() => null));
  if (!id.success || !p.success) return Response.json({ error: "요청을 확인해 주세요(사유 필수)." }, { status: 400 });
  const db = supabaseAdmin();
  const uid = id.data;
  const b = p.data;
  const now = new Date().toISOString();
  if (b.action === "suspend" || b.action === "unsuspend") {
    if (uid === a.user.id) return Response.json({ error: "본인 계정은 정지할 수 없습니다." }, { status: 400 });
    const { error } = await db.from("account_flags").upsert({ user_id: uid, suspended_at: b.action === "suspend" ? now : null, reason: b.action === "suspend" ? b.reason : null, updated_at: now }, { onConflict: "user_id" });
    if (error) return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
    if (b.action === "suspend") await db.auth.admin.signOut(uid).catch(() => undefined); // shortcut: 이미 받은 access token 은 만료(기본 1시간)까지 남지만 모든 API 가 정지 여부를 다시 확인한다
    await audit(a.user, b.action, uid, b.action === "suspend" ? { reason: b.reason } : {});
    return Response.json({ ok: true });
  }
  if (b.action === "reset_trial") {
    await db.from("account_flags").upsert({ user_id: uid, trial_used_at: null, updated_at: now }, { onConflict: "user_id" });
    await audit(a.user, "reset_trial", uid, { note: b.note });
    return Response.json({ ok: true });
  }
  // set_subscription: 이 사용자 학원의 구독만
  const { data: sub } = await db.from("subscriptions").select("id, tenant_id, status, expires_at").eq("id", b.subscriptionId).maybeSingle();
  const { data: mem } = sub ? await db.from("tenant_members").select("user_id").eq("tenant_id", sub.tenant_id).eq("user_id", uid).maybeSingle() : { data: null };
  if (!sub || !mem) return Response.json({ error: "이 사용자의 구독이 아닙니다." }, { status: 404 });
  const base = Math.max(Date.now(), sub.expires_at ? new Date(sub.expires_at).getTime() : 0);
  const patch: Record<string, unknown> = { status: b.status, admin_note: b.note, updated_at: now, next_attempt_at: null };
  if (b.extendDays) patch.expires_at = new Date(base + b.extendDays * 86_400_000).toISOString();
  if (b.status === "canceled") Object.assign(patch, { cancel_at_period_end: true, canceled_at: now });
  if (b.status === "active" || b.status === "trialing") Object.assign(patch, { cancel_at_period_end: false, canceled_at: null });
  const { error } = await db.from("subscriptions").update(patch).eq("id", sub.id);
  if (error) return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  await audit(a.user, "set_subscription", uid, { subscriptionId: sub.id, from: sub.status, to: b.status, extendDays: b.extendDays, note: b.note });
  return Response.json({ ok: true });
}
