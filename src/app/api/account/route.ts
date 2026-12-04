import { z } from "zod";
import { sameOrigin } from "@/lib/adminAuth";
import { deleteTenantData } from "@/lib/accountDelete";
import { getSession, securityEvent, supabaseAdmin, UNAUTHORIZED } from "@/lib/supabase/server";

/**
 * 회원 탈퇴: 정기결제 중지 → 카드(빌링키) 삭제 → 내가 소유한 학원 데이터 삭제 → 계정 삭제.
 * 결제 기록(금액·일시·주문번호)은 전자상거래법상 보존 기간 동안 학원·계정 연결 없이 남는다.
 */
export async function DELETE(req: Request) {
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  if (!sameOrigin(req)) return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
  const p = z.object({ confirm: z.literal("탈퇴") }).safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "확인 문구 '탈퇴'를 입력해 주세요." }, { status: 400 });
  if (s.isPlatformAdmin) return Response.json({ error: "운영자 계정은 여기서 탈퇴할 수 없습니다." }, { status: 403 });

  const db = supabaseAdmin();
  const uid = s.user.id;
  const { data: owned } = await db.from("tenant_members").select("tenant_id").eq("user_id", uid).eq("role", "owner");
  const ids = (owned ?? []).map((m) => m.tenant_id as string);
  const now = new Date().toISOString();
  if (ids.length)
    await db.from("subscriptions").update({ status: "expired", cancel_at_period_end: true, canceled_at: now, next_attempt_at: null, updated_at: now }).in("tenant_id", ids).neq("status", "expired");
  await db.from("billing_methods").delete().eq("user_id", uid);

  // 다른 소유자가 함께 있는 학원은 지우지 않고 내 소속만 뺀다
  for (const id of ids) {
    const { count } = await db.from("tenant_members").select("user_id", { count: "exact", head: true }).eq("tenant_id", id).eq("role", "owner").neq("user_id", uid);
    if (count) continue;
    try {
      await deleteTenantData(id);
    } catch (e) {
      console.error("[account:delete-tenant]", e);
      return Response.json({ error: "학원 데이터를 지우지 못했습니다. 잠시 뒤 다시 시도해 주세요." }, { status: 500 });
    }
  }
  await securityEvent("account_deleted", req, uid, { tenants: ids.length });
  const { error } = await db.auth.admin.deleteUser(uid); // profiles·소속·동의 기록은 계정과 함께 삭제(cascade)
  if (error) {
    console.error("[account:delete]", error.message);
    return Response.json({ error: "계정을 지우지 못했습니다. 고객센터로 문의해 주세요." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
