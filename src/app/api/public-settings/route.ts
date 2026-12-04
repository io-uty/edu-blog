import { getSettings, publicSettings } from "@/lib/appSettings";
import { SUPABASE_ENABLED, supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** 로그인 없이 보이는 서비스 정보: 공지·점검·약관·사업자 정보·요금제(가격 미정이면 null) */
export async function GET() {
  const s = await getSettings();
  const plans = SUPABASE_ENABLED
    ? ((await supabaseAdmin().from("plans").select("id, name, price, content_limit, image_limit, entitlements, active").eq("kind", "subscription").order("sort")).data ?? [])
    : [];
  return Response.json({ ...publicSettings(s), plans }, { headers: { "Cache-Control": "public, max-age=30" } });
}
