import { requireFeature } from "@/lib/entitlements";
import { loadRecommendations, RecommendFilters } from "@/lib/recommendData";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";

/** 학원 상황에 맞춘 추천 주제(외부 검색·LLM 호출 없음) */
export async function GET(req: Request) {
  if (!SUPABASE_ENABLED) return Response.json({ error: "추천은 로그인(DB 연결) 상태에서 쓸 수 있습니다." }, { status: 400 });
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  if (!s.tenantId) return NO_TENANT_YET();
  const gate = await requireFeature(s, "topic_recommend");
  if (gate) return gate;
  const f = RecommendFilters.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!f.success) return Response.json({ error: "조건을 확인해 주세요." }, { status: 400 });
  try {
    const r = await loadRecommendations(s as TenantSession & { tenantId: string }, f.data);
    return Response.json({ today: r.today, items: r.items.slice(0, 12), total: r.items.length, schools: r.targets.map((t) => t.school), hasAcademyData: r.hasAcademyData });
  } catch (e) {
    console.error("[recommendations]", e);
    return Response.json({ error: "추천 주제를 불러오지 못했습니다." }, { status: 500 });
  }
}
