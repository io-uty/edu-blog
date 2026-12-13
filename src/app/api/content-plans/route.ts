import { z } from "zod";
import { academyDetails, collectEvidence, planPrompt, PlanOutSchema, type PlanOut } from "@/lib/contentPlan";
import { generateJson, toUserMessage, withLlmCalls } from "@/lib/llm";
import { mockAnalysis, mockPlan } from "@/lib/mock";
import { systemPrompt } from "@/lib/prompts";
import { allow, HOUR, tooMany } from "@/lib/rateLimit";
import { findRecommendation, kstToday } from "@/lib/recommendData";
import { isMonth, withinYear } from "@/lib/season";
import { getCtx } from "@/lib/requestCtx";
import { requireFeature } from "@/lib/entitlements";
import { supabaseAdmin, type TenantSession } from "@/lib/supabase/server";
import { saveLlmCalls } from "@/lib/usage";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({
  key: z.string().max(200),
  memo: z.string().trim().max(500).optional(),
  asOf: z.string().max(10).optional(), // 시즌 기획: 이날 기준 추천으로 만든다(PLUS season_planning)
  plannedDate: z.string().max(10).optional(), // 월간 계획: 발행 예정일(PLUS monthly_calendar)
});

/** 추천 주제 → DB 근거 → 기획안(LLM 1회). 사용자가 확인·수정한 뒤 승인하면 본문을 만든다. */
export async function POST(req: Request) {
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "추천 주제를 확인해 주세요." }, { status: 400 });
  const got = await getCtx({});
  if (!got.ok) return got.res;
  const s = got.session as (TenantSession & { tenantId: string }) | null;
  if (!s) return Response.json({ error: "기획안은 로그인(DB 연결) 상태에서 만들 수 있습니다." }, { status: 400 });
  const gate = await requireFeature(s, "topic_recommend");
  if (gate) return gate;
  const today = kstToday();
  const { asOf, plannedDate } = p.data;
  if ((asOf && !withinYear(asOf, today)) || (plannedDate && !withinYear(plannedDate, today)))
    return Response.json({ error: "날짜는 오늘부터 1년 안에서 골라 주세요." }, { status: 400 });
  for (const [on, feature] of [[asOf, "season_planning"], [plannedDate, "monthly_calendar"]] as const) {
    if (!on) continue;
    const g = await requireFeature(s, feature);
    if (g) return g;
  }
  if (!(await allow(`plan:${s.user.id}`, 20, HOUR))) return tooMany("기획안을 너무 많이 만들었습니다. 잠시 뒤 다시 시도해 주세요.");

  const found = await findRecommendation(s, p.data.key, asOf).catch((e) => (console.error("[plan:find]", e), null));
  if (!found) return Response.json({ error: "추천 주제를 다시 찾지 못했습니다. 추천 목록을 새로 불러와 주세요." }, { status: 404 });
  const r = found.item;
  const evidence = await collectEvidence(s.db, r);
  const details = await academyDetails(s.db, r);
  if (details.length) evidence.academy = details;

  const run = await withLlmCalls(() =>
    generateJson<PlanOut>({
      system: systemPrompt(got.ctx),
      user: planPrompt(r, evidence, p.data.memo),
      schema: PlanOutSchema,
      mock: () => {
        const a = mockAnalysis(r.title);
        const analysis = { core_topic: a.core_topic, target_reader: a.target_reader, reader_problem: a.reader_problem, search_intent: a.search_intent, main_keyword: a.main_keyword, sub_keywords: a.sub_keywords, core_message: a.core_message };
        return { analysis, plan: mockPlan(r.title), content_purpose: "[MOCK]", education_points: [{ point: "[MOCK]", ref: "일반" }], exam_data_use: "[MOCK]", academy_link: "[MOCK]" };
      },
      maxTokens: 4000,
      tag: "content_plan",
      // 실측(2026-12-02): medium 대비 출력 3.5K→3.0K, 품질 차이 없음. 사람이 바로 확인·수정하는 단계라 low 로 둔다
      effort: "low",
    }),
  );
  if (!run.result) {
    await saveLlmCalls(run.calls, { tenantId: s.tenantId, userId: s.user.id });
    console.error("[plan:llm]", run.error);
    return Response.json({ error: toUserMessage(run.error) }, { status: 502 });
  }
  const out = run.result;

  // 기획안은 서버만 만든다(클라이언트 insert 권한 없음, 20261213000003): 주제 추천 권한을 위에서 확인했다
  const { data, error } = await supabaseAdmin()
    .from("content_plans")
    .insert({
      tenant_id: s.tenantId,
      topic_id: r.topicId,
      school_id: r.school?.id ?? null,
      exam_analysis_result_id: r.examAnalysis?.verified ? r.examAnalysis.resultId : null,
      content_type: r.contentType,
      target_audience: out.analysis.target_reader,
      marketing_goal: r.marketingGoal,
      planning_reason: r.reasons.join("\n"),
      evidence_summary: evidence.facts.map((f) => `(${f.ref}) ${f.source}`).join("\n"),
      score: r.score,
      score_parts: r.parts,
      recommended_title: out.plan.recommended_title,
      recommended_keywords: [out.analysis.main_keyword, ...out.analysis.sub_keywords],
      // 본문 생성은 이 스냅숏(같은 근거)으로 한다
      content_outline: { out, outOriginal: out, evidence, recKey: r.key, topic: r.title, appContentType: r.appContentType, memo: p.data.memo ?? null },
      evidence_status: r.evidence,
      created_by: s.user.id,
      planned_date: plannedDate ?? null,
    })
    .select("id")
    .single();
  if (error) {
    console.error("[plan:save]", error.message);
    await saveLlmCalls(run.calls, { tenantId: s.tenantId, userId: s.user.id });
    return Response.json({ error: "기획안을 저장하지 못했습니다." }, { status: 500 });
  }
  if (evidence.ids.length) {
    const ev = await s.db.from("content_plan_evidence").insert(evidence.ids.map((x) => ({ content_plan_id: data.id, kind: x.kind, ref_id: x.id })));
    if (ev.error) console.error("[plan:evidence]", ev.error.message);
  }
  await saveLlmCalls(run.calls, { tenantId: s.tenantId, userId: s.user.id, planId: data.id });
  return Response.json({ id: data.id, out, evidence, status: "draft", recommendation: r });
}

/** 월간 계획: 그 달에 발행 예정일이 잡힌 기획안(PLUS monthly_calendar) */
export async function GET(req: Request) {
  const got = await getCtx({});
  if (!got.ok) return got.res;
  const s = got.session as (TenantSession & { tenantId: string }) | null;
  if (!s) return Response.json({ error: "월간 계획은 로그인(DB 연결) 상태에서 쓸 수 있습니다." }, { status: 400 });
  const gate = await requireFeature(s, "monthly_calendar");
  if (gate) return gate;
  const month = new URL(req.url).searchParams.get("month") ?? "";
  if (!isMonth(month)) return Response.json({ error: "달을 확인해 주세요." }, { status: 400 });
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const { data, error } = await s.db
    .from("content_plans")
    .select("id, status, recommended_title, planned_date, evidence_status, project_id, planning_reason, content_type:content_outline->>appContentType")
    .eq("tenant_id", s.tenantId)
    .gte("planned_date", `${month}-01`)
    .lt("planned_date", `${next}-01`)
    .order("planned_date")
    .limit(200);
  if (error) {
    console.error("[plan:month]", error.message);
    return Response.json({ error: "월간 계획을 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json({ month, today: kstToday(), plans: data });
}
