import { z } from "zod";
import { assemble } from "@/lib/assemble";
import { cleanRefs, DRAFT_EXTRA, DraftPlusSchema, PlanOutSchema, toAnalysis, type DraftPlus, type Evidence } from "@/lib/contentPlan";
import { tidyDraft } from "@/lib/humanize";
import { generateJson, IS_MOCK, MODEL, toUserMessage, withLlmCalls } from "@/lib/llm";
import { mockDraft } from "@/lib/mock";
import { runBrief, runDraft, runPolish, type StageName } from "@/lib/pipeline";
import { draftPrompt, systemPrompt } from "@/lib/prompts";
import { checkQuality } from "@/lib/quality";
import { renderHtml, renderPlainText } from "@/lib/render";
import { verticalOf } from "@/lib/prompt/verticals";
import { getCtx } from "@/lib/requestCtx";
import { requireFeature } from "@/lib/entitlements";
import { docToRow } from "@/lib/tenantDb";
import { consume, logEvent, refund, saveLlmCalls } from "@/lib/usage";
import { randomUUID } from "node:crypto";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { displayName } from "@/lib/tenant";
import { AnalysisSchema, PlanSchema, type Analysis, type Draft, type Plan } from "@/lib/schemas";

export const runtime = "nodejs";
export const maxDuration = 300;

const BodySchema = z.object({
  topic: z.string().trim().min(2).max(200),
  contentType: z.string().trim().min(1).max(40),
  memo: z.string().trim().max(500).optional(),
  resume: z.object({ analysis: AnalysisSchema.optional(), plan: PlanSchema.optional() }).optional(),
  regionIndex: z.number().int().min(0).nullable().optional(),
  // 승인한 기획안(추천 주제 → DB 근거). 있으면 웹 검색·별도 윤문 없이 본문 1회 호출로 만든다.
  planId: z.string().uuid().optional(),
  brand: z.unknown().optional(),
  tenant: z.unknown().optional(),
  recent: z.unknown().optional(),
});

// NDJSON 스트림으로 단계별 진행 상태를 내려준다.
export async function POST(req: Request) {
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "주제(2~200자)와 콘텐츠 유형을 확인해 주세요." }, { status: 400 });
  const got = await getCtx(parsed.data, { recent: true });
  if (!got.ok) return got.res;
  const { ctx, session } = got;
  const gate = await requireFeature(session, "ai_blog");
  if (gate) return gate;

  // 기획안 경로: 이 학원의 승인된 기획안과 그때 모은 근거 스냅숏을 쓴다(RLS 로 다른 학원 기획안은 보이지 않음)
  let planned: { id: string; out: z.infer<typeof PlanOutSchema>; evidence: Evidence; memo: string | null } | null = null;
  if (parsed.data.planId) {
    if (!session?.tenantId) return Response.json({ error: "기획안은 로그인 상태에서만 쓸 수 있습니다." }, { status: 400 });
    const { data } = await session.db.from("content_plans").select("id, status, content_outline").eq("id", parsed.data.planId).maybeSingle();
    const o = data?.content_outline as { out?: unknown; evidence?: Evidence; memo?: string | null } | undefined;
    const out = PlanOutSchema.safeParse(o?.out);
    if (!data || !out.success || !o?.evidence) return Response.json({ error: "기획안을 찾지 못했습니다." }, { status: 404 });
    if (data.status !== "approved") return Response.json({ error: data.status === "used" ? "이미 글을 만든 기획안입니다." : "기획안을 먼저 확인(승인)해 주세요." }, { status: 409 });
    planned = { id: data.id, out: out.data, evidence: o.evidence, memo: o.memo ?? null };
  }

  // 사용량: 서버에서만 계산·차감한다. 실패하면 아래에서 되돌린다.
  let chargedKey: string | null = null;
  if (session?.tenantId && !IS_MOCK) {
    // 키는 서버가 만든다: 클라이언트 키를 쓰면 같은 키 재전송이 "이미 차감됨"으로 통과해 한도 없이 생성된다
    const key = `gen:${randomUUID()}`;
    try {
      const r = await consume(session.tenantId, session.user.id, "content", key);
      if (!r.allowed)
        return Response.json(
          {
            code: "QUOTA_EXCEEDED",
            error: "이번 이용 기간의 글 생성 한도를 모두 사용했습니다. 다음 결제일에 초기화되며, PLUS 로 바꾸면 더 만들 수 있어요.",
            used: r.used,
            limit: r.usage_limit,
          },
          { status: 402 },
        );
      chargedKey = key;
      await logEvent(session.tenantId, session.user.id, "content_generation_started", { type: parsed.data.contentType, planned: !!planned }, key);
    } catch (e) {
      console.error("[generate:usage]", e);
      return Response.json({ error: "사용량을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요." }, { status: 500 });
    }
  }
  const input = { ...parsed.data, ctx };
  const brand = ctx.brand;
  // 인사말·마무리 소제목의 {학원명}이 비지 않게 학원 이름으로 채운다
  const settings = { ...DEFAULT_SETTINGS, brand: { ...brand, name: brand.name.trim() || displayName(ctx.tenant) } };
  const vertical = verticalOf(ctx.tenant.academyType);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (o: unknown) => ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      let stage: StageName = "analysis";
      let projectId: string | null = null;
      send({ type: "meta", mock: IS_MOCK, model: IS_MOCK ? null : MODEL });

      const run = await withLlmCalls(async () => {
        let analysis: Analysis | undefined;
        let plan: Plan | undefined;
        let raw: Draft;
        let extras: Omit<DraftPlus, keyof Draft> | null = null;

        if (planned) {
          // 기획안 경로: 분석·기획은 승인된 기획안, 사실 근거는 DB 스냅숏(verified_facts 자리)
          analysis = toAnalysis(planned.out, planned.evidence);
          plan = planned.out.plan;
          send({ type: "stage", stage, status: "done", data: analysis });
          stage = "plan";
          send({ type: "stage", stage, status: "done", data: plan });
          stage = "draft";
          send({ type: "stage", stage, status: "running" });
          const memo = planned.memo || input.memo;
          const subject = memo ? `${input.topic}\n현장 메모(이 학원에서 실제로 있었던 일 — 적힌 내용 이상의 사실·숫자·학생 이야기는 지어내지 않는다): ${memo}` : input.topic;
          const dp = await generateJson<DraftPlus>({
            system: systemPrompt(ctx),
            user: draftPrompt(subject, input.contentType, analysis, plan, ctx) + "\n" + DRAFT_EXTRA(planned.evidence),
            schema: DraftPlusSchema,
            mock: () => ({ ...mockDraft(input.topic), summary: ["[MOCK]", "[MOCK]"], content_purpose: "[MOCK]", target_audience: "[MOCK]", keywords: ["[MOCK]"], image_tags: [], evidence_references: [] }),
            maxTokens: 8000,
            tag: "draft_planned",
          });
          const { summary, content_purpose, target_audience, keywords, image_tags, evidence_references, ...written } = dp;
          extras = { summary, content_purpose, target_audience, keywords, image_tags, evidence_references: cleanRefs(evidence_references, planned.evidence) };
          // 윤문 규칙은 시스템 프롬프트(COMMON_RULES)에 있으므로 별도 윤문 호출 대신 규칙 기반 정리만 한다
          raw = tidyDraft(written);
        } else {
          // 분석과 기획은 한 번의 호출로 만든다(화면 단계 표시는 그대로 둘로 보낸다)
          ({ analysis, plan } = input.resume ?? {});
          if (!analysis || !plan) {
            send({ type: "stage", stage, status: "running" });
            ({ analysis, plan } = await runBrief(input, vertical.factSensitiveTypes.includes(input.contentType)));
          }
          send({ type: "stage", stage, status: "done", data: analysis });
          stage = "plan";
          send({ type: "stage", stage, status: "done", data: plan });

          stage = "draft";
          send({ type: "stage", stage, status: "running" });
          const written = await runDraft(input, analysis, plan);
          // AI 티 윤문: 실패해도 생성은 끝까지 간다(윤문 전 원고 사용)
          raw = await runPolish(input, written).catch((e) => {
            console.warn("[generate:polish]", String(e).slice(0, 200));
            return tidyDraft(written); // 윤문이 실패해도 문단 안 줄바꿈은 정리한다
          });
        }
        // 제목 지역 표기·고정/지역 태그는 코드가 조립(AI 생성 아님)
        const { draft, regionIndex } = assemble(raw, input.topic, input.regionIndex, brand);
        send({ type: "stage", stage, status: "done" });

        const quality = checkQuality(draft, brand, ctx.tenant.prohibited, plan.content_types);
        if (
          !planned &&
          vertical.factSensitiveTypes.includes(input.contentType) &&
          (analysis.facts_needed.length > 0 || !analysis.can_write_without_sources)
        ) {
          quality.issues.unshift({
            code: "SOURCES_REQUIRED",
            severity: "warning",
            message: `공식 근거 자료가 필요한 주제입니다. 참고 자료 업로드(Phase 2) 전까지 해당 사실은 본문에서 제외했습니다: ${analysis.facts_needed.join(", ") || "입시 사실 전반"}`,
          });
        }

        // 로그인 사용 시 생성 결과를 바로 학원 콘텐츠로 저장한다(저장 실패해도 결과는 보낸다)
        if (session?.tenantId) {
          const row = docToRow(
            { title: draft.title, topic: input.topic, contentType: input.contentType, mock: IS_MOCK, plan, regionIndex, draft, images: [] },
            session.tenantId,
            session.user.id,
          );
          const meta = planned ? { planId: planned.id, evidenceRefs: planned.evidence.facts.map((f) => f.ref), ...extras } : {};
          const { data, error } = await session.db
            .from("projects")
            .insert({ ...row, content_plan_id: planned?.id ?? null, generation_meta: meta })
            .select("id")
            .single();
          if (error) console.error("[generate:save]", error.message);
          else projectId = data.id;
          if (planned) {
            const u = await session.db.from("content_plans").update({ status: "used", project_id: projectId, updated_at: new Date().toISOString() }).eq("id", planned.id);
            if (u.error) console.error("[generate:plan-used]", u.error.message);
          }
        }

        if (session?.tenantId && chargedKey)
          await logEvent(session.tenantId, session.user.id, "content_generation_completed", { type: input.contentType, planned: !!planned }, chargedKey);

        send({
          type: "result",
          projectId,
          mock: IS_MOCK,
          draft,
          plan,
          regionIndex,
          extras,
          plainText: renderPlainText(draft, settings),
          html: renderHtml(draft, settings),
          quality,
        });
      });

      if (run.error) {
        console.error(`[generate:${stage}]`, run.error);
        if (session?.tenantId && chargedKey) await refund(session.tenantId, session.user.id, "content", chargedKey);
        send({ type: "error", stage, message: toUserMessage(run.error) });
      }
      if (session?.tenantId) await saveLlmCalls(run.calls, { tenantId: session.tenantId, userId: session.user.id, projectId, planId: planned?.id ?? null });
      ctrl.close();
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
