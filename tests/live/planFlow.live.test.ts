// 실제 DB(읽기 전용)·실제 Claude API 로 기존 방식과 기획안 방식을 한 번씩 돌려 호출 수·토큰을 비교한다. DB 에는 아무것도 쓰지 않는다.
// 실행(비용 발생): set -a; . ./.env.local; set +a; LIVE=1 npx vitest run tests/live/planFlow.live.test.ts
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { cleanRefs, collectEvidence, DRAFT_EXTRA, DraftPlusSchema, planPrompt, PlanOutSchema, toAnalysis, type DraftPlus, type PlanOut } from "@/lib/contentPlan";
import { generateJson, withLlmCalls, type LlmCall } from "@/lib/llm";
import { runBrief, runDraft, runPolish } from "@/lib/pipeline";
import { draftPrompt, systemPrompt, type PromptCtx } from "@/lib/prompts";
import { recommend, type Topic } from "@/lib/recommend";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { EMPTY_TENANT } from "@/lib/tenant";

const sum = (cs: LlmCall[]) => ({
  calls: cs.length,
  search: cs.reduce((a, c) => a + c.webSearchRequests, 0),
  input: cs.reduce((a, c) => a + c.inputTokens, 0),
  output: cs.reduce((a, c) => a + c.outputTokens, 0),
  usd: Number(cs.reduce((a, c) => a + c.costUsd, 0).toFixed(4)),
  ms: cs.reduce((a, c) => a + c.latencyMs, 0),
});

describe.skipIf(!process.env.LIVE)("기획안 경로 실측", () => {
  it("추천 → 근거 → 기획안 → 본문(1회), 기존 방식과 비교", async () => {
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    const { data: tp } = await db.from("content_topics").select("*, content_topic_standards(achievement_standards(id, standard_code, original_text))");
    const topics = (tp ?? []).map(({ content_topic_standards, ...t }) => ({
      ...t,
      standards: (content_topic_standards as { achievement_standards: { id: string; standard_code: string; original_text: string } }[]).map((l) => ({ id: l.achievement_standards.id, code: l.achievement_standards.standard_code, text: l.achievement_standards.original_text })),
    })) as Topic[];
    const { data: sc } = await db.from("schools").select("id, name, school_type").eq("name", "행당중학교").single();
    const { data: ev } = await db.from("school_events").select("*").eq("school_id", sc!.id);
    const today = "2026-12-02";
    const recs = recommend(topics, {
      today,
      academyName: "(가상) 뚝딱영어",
      levels: ["middle"],
      targets: [{ school: { id: sc!.id, name: sc!.name, type: "middle" }, grade: 2 }],
      events: (ev ?? []).map((e) => ({ id: e.id, schoolId: e.school_id, title: e.title, type: e.event_type, grade: e.grade, semester: e.semester, start: e.start_date, end: e.end_date })),
      curricula: [],
      programs: [],
    });
    const r = recs.find((x) => x.contentType === "학교 시험 분석형")!;
    expect(r.title).toContain("행당중 2학년");
    const evidence = await collectEvidence(db as never, r);
    console.log("추천:", r.title, "|", r.reasons.join(" | "));
    console.log("근거:", evidence.facts.map((f) => f.ref).join(", "));

    const ctx: PromptCtx = { tenant: { ...EMPTY_TENANT, name: "(가상) 뚝딱영어", academyType: "영어학원", grades: ["중등"] }, brand: DEFAULT_SETTINGS.brand, recent: [] };

    // 새 방식: 기획안 1회 + 본문 1회
    const planRun = await withLlmCalls(() =>
      generateJson<PlanOut>({ system: systemPrompt(ctx), user: planPrompt(r, evidence), schema: PlanOutSchema, mock: () => { throw new Error("mock"); }, maxTokens: 4000, tag: "content_plan", effort: "low" }),
    );
    expect(planRun.error).toBeUndefined();
    const out = planRun.result!;
    console.log("기획안 제목:", out.plan.recommended_title, "| 소주제:", out.plan.sections.map((s) => s.heading).join(" / "));
    console.log("교육 정보:", out.education_points.map((p) => `${p.ref}: ${p.point}`).join(" | "));
    const draftRun = await withLlmCalls(() =>
      generateJson<DraftPlus>({
        system: systemPrompt(ctx),
        user: draftPrompt(r.title, r.appContentType, toAnalysis(out, evidence), out.plan, ctx) + "\n" + DRAFT_EXTRA(evidence),
        schema: DraftPlusSchema,
        mock: () => { throw new Error("mock"); },
        maxTokens: 8000,
        tag: "draft_planned",
      }),
    );
    expect(draftRun.error).toBeUndefined();
    const d = draftRun.result!;
    console.log("본문 제목:", d.title, "| 요약:", d.summary.join(" "), "| 이미지 태그:", JSON.stringify(d.image_tags), "| 근거 표시:", JSON.stringify(d.evidence_references));
    console.log("도입:", d.introduction.join(" "));
    const refs = cleanRefs(d.evidence_references, evidence);
    console.log("근거 표시(정규화):", refs.length, "/", d.evidence_references.length);
    expect(refs.length).toBeGreaterThan(0);
    // 성취기준 코드는 독자가 읽는 본문에 노출하지 않는다(evidence_references 는 내부 표시라 제외)
    const body = JSON.stringify([d.title, d.introduction, d.sections, d.conclusion]);
    expect(body).not.toMatch(/\[9영0\d-\d\d\]/);

    // 기존 방식: 분석·기획(+웹 검색) 1회 + 본문 1회 + 윤문 1회 (같은 주제, '내신 대비' 유형)
    const input = { topic: r.title, contentType: "내신 대비", ctx };
    // 기존 방식 측정은 OLD=1 일 때만(비용 절약)
    const oldRun = !process.env.OLD ? { calls: [] as LlmCall[], error: undefined } : await withLlmCalls(async () => {
      const { analysis, plan } = await runBrief(input, true);
      const w = await runDraft(input, analysis, plan);
      return runPolish(input, w);
    });
    expect(oldRun.error).toBeUndefined();

    const now = sum([...planRun.calls, ...draftRun.calls]);
    const old = sum(oldRun.calls);
    console.table({ 기존: old, 기획안경로: now });
    console.table([...oldRun.calls, ...planRun.calls, ...draftRun.calls].map((c) => ({ type: c.requestType, model: c.model, in: c.inputTokens, out: c.outputTokens, search: c.webSearchRequests, usd: c.costUsd.toFixed(4), ms: c.latencyMs })));
    expect(now.search).toBe(0);
  }, 600_000);
});
