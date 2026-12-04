import { requireAdmin } from "@/lib/adminAuth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** 운영자: 운영자 작업 기록 + 보안 기록(로그인 실패·권한 없는 접근 등) */
export async function GET(req: Request) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  const db = supabaseAdmin();
  const [audit, security] = await Promise.all([
    db.from("admin_audit").select("created_at, admin_email, action, target, detail").order("created_at", { ascending: false }).limit(300),
    db.from("security_events").select("created_at, kind, user_id, ip, detail").order("created_at", { ascending: false }).limit(300),
  ]);
  return Response.json({ audit: audit.data ?? [], security: security.data ?? [] });
}
