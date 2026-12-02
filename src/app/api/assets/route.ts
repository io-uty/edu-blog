import { getSession, SUPABASE_ENABLED, UNAUTHORIZED } from "@/lib/supabase/server";

const PUBLIC = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/`;

/** 사용 가능한 이미지 에셋 목록(라이선스 확인·사용 가능 판정된 것만 — RLS 가 거른다). 매칭은 클라이언트에서 한다. */
export async function GET() {
  if (!SUPABASE_ENABLED) return Response.json({ assets: [] });
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  const { data, error } = await s.db.from("asset_images").select("id, file_path, tags, usages, category, has_alpha, description").eq("is_usable", true).limit(1000);
  if (error) {
    console.error("[assets]", error.message);
    return Response.json({ error: "이미지 목록을 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json(
    {
      assets: (data ?? []).map((a) => ({ id: a.id, url: PUBLIC + a.file_path, tags: a.tags, usages: a.usages, category: a.category, hasAlpha: a.has_alpha, description: a.description })),
    },
    { headers: { "Cache-Control": "private, max-age=600" } },
  );
}
