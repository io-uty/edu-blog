import { requireFeature } from "@/lib/entitlements";
import { kstToday, loadRecommendations } from "@/lib/recommendData";
import { isMonth, pickDistinct, seasonSlots } from "@/lib/season";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";

export const maxDuration = 60;

/**
 * 시즌 기획(PLUS): 고른 달의 주별 발행 칸마다, 그날 기준 학사 일정·교육과정·학원 정보로 계산한 추천 1위(주제 겹치지 않게).
 * 규칙 기반이라 LLM 비용 없음. 근거(reasons·evidence)는 추천과 같은 DB 값이다.
 */
export async function GET(req: Request) {
  if (!SUPABASE_ENABLED) return Response.json({ error: "시즌 기획은 로그인(DB 연결) 상태에서 쓸 수 있습니다." }, { status: 400 });
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  if (!s.tenantId) return NO_TENANT_YET();
  const gate = await requireFeature(s, "season_planning");
  if (gate) return gate;
  const month = new URL(req.url).searchParams.get("month") ?? "";
  const today = kstToday();
  if (!isMonth(month) || month < today.slice(0, 7)) return Response.json({ error: "이번 달이나 다음 달 이후를 골라 주세요." }, { status: 400 });
  const slots = seasonSlots(month, today);
  if (!slots.length) return Response.json({ month, items: [] });
  try {
    const lists = await Promise.all(slots.map((d) => loadRecommendations(s as TenantSession & { tenantId: string }, {}, d).then((r) => r.items)));
    const picked = pickDistinct(lists);
    const items = slots.flatMap((d, i) => {
      const r = picked[i];
      return r ? [{ plannedDate: d, key: r.key, title: r.title, contentType: r.contentType, reasons: r.reasons, evidence: r.evidence, score: r.score, exam: r.exam ? { title: r.exam.title, schoolName: r.exam.schoolName, start: r.exam.start } : null }] : [];
    });
    return Response.json({ month, items });
  } catch (e) {
    console.error("[season]", e);
    return Response.json({ error: "시즌 기획을 만들지 못했습니다." }, { status: 500 });
  }
}
