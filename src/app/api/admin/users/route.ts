import { requireAdmin } from "@/lib/adminAuth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 운영자: 사용자(계정) 목록 — 이메일·가입일·학원·현재 구독·정지 여부 */
export async function GET(req: Request) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  const db = supabaseAdmin();
  const users: { id: string; email: string | null; created_at: string; email_confirmed_at?: string | null; last_sign_in_at?: string | null }[] = [];
  for (let page = 1; page < 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) return Response.json({ error: "사용자 목록을 불러오지 못했습니다." }, { status: 500 });
    users.push(...data.users.map((u) => ({ id: u.id, email: u.email ?? null, created_at: u.created_at, email_confirmed_at: u.email_confirmed_at, last_sign_in_at: u.last_sign_in_at })));
    if (data.users.length < 1000) break;
  }
  const [{ data: members }, { data: flags }, { data: admins }] = await Promise.all([
    db.from("tenant_members").select("user_id, tenant_id, role, tenants(name, branch_name)"),
    db.from("account_flags").select("user_id, suspended_at, trial_used_at"),
    db.from("platform_admins").select("user_id"),
  ]);
  const flagOf = new Map((flags ?? []).map((f) => [f.user_id, f]));
  const adminSet = new Set((admins ?? []).map((x) => x.user_id));
  // 현재 구독은 DB 함수로 계산(화면·API 와 같은 기준). 소유 학원이 있는 계정만.
  const firstOwned = new Map<string, string>();
  for (const m of members ?? []) if (m.role === "owner" && !firstOwned.has(m.user_id)) firstOwned.set(m.user_id, m.tenant_id);
  const ent = new Map<string, { plan_id: string | null; effective_status: string; period_end: string | null; mode: string | null }>();
  const ids = [...firstOwned.entries()];
  for (let i = 0; i < ids.length; i += 20)
    await Promise.all(
      ids.slice(i, i + 20).map(async ([uid, tid]) => {
        const { data } = await db.rpc("current_entitlement", { p_tenant: tid });
        const r = Array.isArray(data) ? data[0] : data;
        if (r) ent.set(uid, r);
      }),
    );
  return Response.json({
    users: users
      .map((u) => {
        const e = ent.get(u.id);
        return {
          id: u.id,
          email: u.email,
          createdAt: u.created_at,
          confirmed: !!u.email_confirmed_at,
          lastSignIn: u.last_sign_in_at ?? null,
          admin: adminSet.has(u.id),
          suspended: !!flagOf.get(u.id)?.suspended_at,
          tenants: (members ?? [])
            .filter((m) => m.user_id === u.id)
            .map((m) => {
              const t = m.tenants as unknown as { name: string; branch_name: string | null } | null;
              return { id: m.tenant_id, name: [t?.name, t?.branch_name].filter(Boolean).join(" "), role: m.role };
            }),
          plan: e?.plan_id ?? null,
          status: e?.effective_status ?? "none",
          periodEnd: e?.period_end ?? null,
          mode: e?.mode ?? null,
        };
      })
      .sort((x, y) => y.createdAt.localeCompare(x.createdAt)),
  });
}
