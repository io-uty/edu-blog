import "server-only";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, UNAUTHORIZED, type TenantSession } from "./supabase/server";

/** 학원 데이터 API 공통: 로그인·학원 확인. admin=true 면 학원 관리자(owner·admin)만 */
export async function tenantCtx(admin = false): Promise<{ res: Response } | { s: TenantSession & { tenantId: string } }> {
  if (!SUPABASE_ENABLED) return { res: Response.json({ error: "로그인(DB 연결) 상태에서만 쓸 수 있습니다." }, { status: 400 }) };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  if (admin && s.role === "editor") return { res: Response.json({ error: "학원 관리자만 할 수 있습니다." }, { status: 403 }) };
  return { s: s as TenantSession & { tenantId: string } };
}
