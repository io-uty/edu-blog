import { describe, expect, it } from "vitest";
import { examFacts, normalizeCode, summarize, type ExamAnalysisOut } from "@/lib/examAnalysis";

const q = (number: number, answer_format: "multiple_choice" | "written" | "short_answer", categories: ExamAnalysisOut["questions"][number]["categories"], grammar: string[] = []) => ({
  number,
  answer_format,
  categories,
  difficulty: "medium" as const,
  grammar_tags: grammar,
  vocabulary_tags: [],
  reading_tags: [],
  related_standard_code: null,
  points: null,
});
const out: ExamAnalysisOut = {
  is_exam: true,
  questions: [q(1, "multiple_choice", ["vocabulary"]), q(2, "multiple_choice", ["grammar"], ["현재완료"]), q(3, "multiple_choice", ["reading"]), q(4, "written", ["grammar", "writing"], ["현재완료"])],
  textbook_units: [],
  recurring_patterns: [
    { pattern: "현재완료 형태 고르기·쓰기", evidence: "observed", questions: [2, 4] },
    { pattern: "교과서 본문 변형 출제", evidence: "inferred", questions: [3] },
  ],
  summary: "",
};

describe("시험지 분석 집계", () => {
  it("비율은 문항 분류에서 코드가 센다", () => {
    const s = summarize(out);
    expect(s.total_question_count).toBe(4);
    expect(s.multiple_choice_ratio).toBe(75);
    expect(s.written_question_ratio).toBe(25);
    expect(s.grammar_ratio).toBe(50);
    expect(s.top_grammar[0]).toEqual({ tag: "현재완료", count: 2 });
    expect(s.difficulty_distribution.evidence).toBe("inferred");
  });

  it("검증 전 분석과 추정 패턴은 글의 사실 근거로 쓰지 않는다", () => {
    const s = summarize(out);
    const row = { ...s, recurring_patterns: out.recurring_patterns };
    expect(examFacts({ ...row, evidence_status: "PARTIAL" }, "행당중 2학년 기말")).toEqual([]);
    const facts = examFacts({ ...row, evidence_status: "VERIFIED" }, "행당중 2학년 기말");
    expect(facts[0]).toContain("총 4문항, 객관식 75%");
    expect(facts.join()).toContain("현재완료 형태 고르기·쓰기");
    expect(facts.join()).not.toContain("교과서 본문 변형");
  });

  it("성취기준 코드 표기를 맞춘다", () => {
    expect(normalizeCode("9영01-03")).toBe("[9영01-03]");
    expect(normalizeCode("[9영01-03]")).toBe("[9영01-03]");
    expect(normalizeCode(null)).toBeNull();
  });
});
