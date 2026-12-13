import { getEntitlement } from "@/lib/entitlements";
import { getSession, SUPABASE_ENABLED, UNAUTHORIZED } from "@/lib/supabase/server";

/** 카드뉴스 템플릿 목록(공개된 것만 — RLS). 고급 템플릿은 premium_templates 권한이 있을 때만 내려준다. */
export async function GET() {
  if (!SUPABASE_ENABLED) return Response.json({ templates: [] });
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  const premium = s.tenantId ? (await getEntitlement(s.tenantId).catch(() => null))?.features.includes("premium_templates") : false;
  let q = s.db.from("card_templates").select("id, deck, slide_no, name, layers, text_count, preview_url").order("text_count").order("id");
  if (!premium) q = q.eq("is_premium", false);
  const { data, error } = await q;
  if (error) {
    console.error("[templates]", error.message);
    return Response.json({ error: "템플릿을 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json({ templates: data }, { headers: { "Cache-Control": "private, max-age=600" } });
}
