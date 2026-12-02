import { getSession, SUPABASE_ENABLED, UNAUTHORIZED } from "@/lib/supabase/server";

/** 카드뉴스 템플릿 목록(디자인 에셋 슬라이드). 글자 자리가 적은 것부터. */
export async function GET() {
  if (!SUPABASE_ENABLED) return Response.json({ templates: [] });
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  const { data, error } = await s.db.from("card_templates").select("id, deck, slide_no, layers, text_count, preview_url").order("text_count").order("id");
  if (error) {
    console.error("[templates]", error.message);
    return Response.json({ error: "템플릿을 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json({ templates: data }, { headers: { "Cache-Control": "private, max-age=600" } });
}
