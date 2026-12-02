// 가상 예시 시험지(tests/fixtures)로 시험지 분석을 실제 API 로 한 번 돌려 정답표와 비교한다. DB 에는 쓰지 않는다(성취기준만 읽음).
// 실행(비용 발생): set -a; . ./.env.local; set +a; LIVE=1 npx vitest run tests/live/examAnalysis.live.test.ts
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { examFacts, normalizeCode, summarize } from "@/lib/examAnalysis";
import { runExamAnalysis } from "@/lib/examRun";
import { withLlmCalls } from "@/lib/llm";

describe.skipIf(!process.env.LIVE)("시험지 분석 실측(가상 시험지)", () => {
  it("문항 수·형식·영역을 정답표와 비교", async () => {
    const key = JSON.parse(readFileSync("tests/fixtures/sample_exam_fictional.key.json", "utf8"));
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    const { data } = await db.from("achievement_standards").select("standard_code, original_text").like("standard_code", "[9영%");
    const run = await withLlmCalls(() =>
      runExamAnalysis(readFileSync("tests/fixtures/sample_exam_fictional.pdf"), "application/pdf", {
        school: "가상중학교",
        grade: 2,
        exam: "2학기 기말고사(가상)",
        standards: (data ?? []).map((s) => ({ code: s.standard_code, text: s.original_text })),
      }),
    );
    expect(run.error).toBeUndefined();
    const out = run.result!;
    const s = summarize(out);
    const per = out.questions.map((q) => {
      const k = key.per_question[q.number];
      return { n: q.number, format: q.answer_format, ok_format: k?.format === q.answer_format, cats: q.categories.join("+"), key_cats: k?.categories.join("+"), std: normalizeCode(q.related_standard_code), diff: q.difficulty };
    });
    console.table(per);
    console.log("집계:", JSON.stringify(s));
    console.log("반복 유형:", JSON.stringify(out.recurring_patterns));
    console.log("요약:", out.summary);
    console.log("사용량:", JSON.stringify(run.calls.map((c) => ({ model: c.model, in: c.inputTokens, out: c.outputTokens, usd: c.costUsd.toFixed(4), ms: c.latencyMs }))));
    console.log("검증 후 글 근거:", examFacts({ ...s, recurring_patterns: out.recurring_patterns, evidence_status: "VERIFIED" }, "가상중 2학년 기말(가상)"));

    expect(out.is_exam).toBe(true);
    expect(s.total_question_count).toBe(key.questions);
    expect(out.recurring_patterns.every((p) => !/번호|배점|인쇄/.test(p.pattern))).toBe(true);
    expect(per.filter((p) => p.ok_format).length).toBeGreaterThanOrEqual(key.questions - 1); // 형식은 거의 다 맞아야 한다
  }, 300_000);
});
