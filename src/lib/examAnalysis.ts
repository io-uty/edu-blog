// 학원이 제공한 학교 시험지 분석. 문항 하나하나를 시험지에서 읽어 분류하고(observed), 비율은 코드가 센다.
// 난이도처럼 시험지에 적혀 있지 않은 판단은 inferred 로 표시한다. 학원이 확인(검증)하기 전에는 글 생성 근거로 쓰지 않는다.
import { z } from "zod";

export const QUESTION_CATEGORIES = ["grammar", "vocabulary", "reading", "dialogue", "writing", "listening"] as const;
const CATEGORY_LABEL: Record<(typeof QUESTION_CATEGORIES)[number], string> = {
  grammar: "문법",
  vocabulary: "어휘",
  reading: "독해",
  dialogue: "대화문",
  writing: "영작",
  listening: "듣기",
};

export const ExamAnalysisOut = z.object({
  is_exam: z.boolean(),
  questions: z
    .array(
      z.object({
        number: z.number().int().min(1),
        answer_format: z.enum(["multiple_choice", "written", "short_answer"]),
        categories: z.array(z.enum(QUESTION_CATEGORIES)).min(1).max(3),
        difficulty: z.enum(["easy", "medium", "hard"]),
        grammar_tags: z.array(z.string()).max(4),
        vocabulary_tags: z.array(z.string()).max(4),
        reading_tags: z.array(z.string()).max(4),
        related_standard_code: z.string().nullable(),
        points: z.number().nullable(),
      }),
    )
    .max(60),
  textbook_units: z.array(z.string()).max(10),
  recurring_patterns: z.array(z.object({ pattern: z.string(), evidence: z.enum(["observed", "inferred"]), questions: z.array(z.number().int()) })).max(8),
  summary: z.string(),
});
export type ExamAnalysisOut = z.infer<typeof ExamAnalysisOut>;

export function examPrompt(meta: { school: string; grade: number; exam: string; standards: { code: string; text: string }[] }) {
  return `첨부한 파일은 학원이 제공한 학교 영어 시험지입니다(${meta.school} ${meta.grade}학년 ${meta.exam}). 문항을 하나씩 분류하세요.

[규칙 — 시험지에 보이는 것만]
- is_exam: 영어 시험지(문항 번호와 문제)가 맞으면 true. 아니면 false 로 하고 나머지는 비워 둔다.
- questions: 시험지에 있는 모든 문항을 번호 순서대로. 번호를 건너뛰거나 만들어 내지 않는다.
  · answer_format: 보기 중 고르면 multiple_choice, 문장·단락을 쓰면 written, 단어·어구 한두 개를 쓰면 short_answer.
  · categories: 문항이 실제로 묻는 것(문법·어휘·독해·대화문·영작·듣기) 1~3개.
  · grammar_tags / vocabulary_tags / reading_tags: 묻는 문법 항목(예: 현재완료, to부정사), 어휘 성격, 독해 유형(예: 주제 파악, 세부 정보, 순서 배열)을 짧게. 해당 없으면 [].
  · difficulty: 문항 형태로 본 추정(easy/medium/hard). 이 값은 추정으로 따로 표시된다.
  · related_standard_code: 아래 성취기준 중 가장 가까운 코드 하나를 대괄호까지 그대로(예: "[9영01-02]"), 애매하면 null.
  · points: 배점이 인쇄돼 있으면 그 숫자, 없으면 null.
- textbook_units: 시험지에 단원명·Lesson 표기가 인쇄돼 있을 때만.
- recurring_patterns: 여러 문항에 반복되는 출제 내용·방식(예: 같은 문법 항목을 객관식과 서술형에서 모두 물음). 시험지에서 직접 셀 수 있으면 observed, 짐작이면 inferred. questions 에 해당 문항 번호.
  · 번호 체계·배점 표기 여부·인쇄 상태 같은 시험지 형식 이야기는 패턴이 아니다(필요하면 summary 에).
- summary: 시험지에서 확인한 내용만 2~3문장.
- 시험지 본문(지문·보기)을 그대로 옮겨 적지 않는다.

[성취기준]
${meta.standards.map((s) => `${s.code} ${s.text}`).join("\n")}`;
}

/** 비율·분포는 모델이 아니라 코드가 문항 분류에서 센다 */
export function summarize(out: ExamAnalysisOut) {
  const q = out.questions;
  const n = q.length;
  const pct = (k: number) => (n ? Math.round((k / n) * 1000) / 10 : 0);
  const has = (c: (typeof QUESTION_CATEGORIES)[number]) => q.filter((x) => x.categories.includes(c)).length;
  const diff = { easy: 0, medium: 0, hard: 0 } as Record<"easy" | "medium" | "hard", number>;
  q.forEach((x) => diff[x.difficulty]++);
  const grammar = new Map<string, number>();
  q.forEach((x) => x.grammar_tags.forEach((t) => grammar.set(t, (grammar.get(t) ?? 0) + 1)));
  return {
    total_question_count: n,
    multiple_choice_ratio: pct(q.filter((x) => x.answer_format === "multiple_choice").length),
    written_question_ratio: pct(q.filter((x) => x.answer_format !== "multiple_choice").length),
    grammar_ratio: pct(has("grammar")),
    vocabulary_ratio: pct(has("vocabulary")),
    reading_ratio: pct(has("reading")),
    difficulty_distribution: { ...diff, evidence: "inferred" as const },
    top_grammar: [...grammar.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([tag, count]) => ({ tag, count })),
  };
}

export type ExamResultRow = {
  total_question_count: number | null;
  multiple_choice_ratio: number | null;
  written_question_ratio: number | null;
  grammar_ratio: number | null;
  vocabulary_ratio: number | null;
  reading_ratio: number | null;
  recurring_patterns: { pattern: string; evidence: "observed" | "inferred"; questions: number[] }[];
  evidence_status: "VERIFIED" | "PARTIAL" | "UNVERIFIED";
};

/** 검증된 분석만 글의 사실 근거로 쓴다. 추정(inferred) 패턴과 난이도는 넣지 않는다. */
export function examFacts(r: ExamResultRow, label: string): string[] {
  if (r.evidence_status !== "VERIFIED" || !r.total_question_count) return [];
  const out = [
    `${label}: 총 ${r.total_question_count}문항, 객관식 ${r.multiple_choice_ratio}% / 서술형·단답형 ${r.written_question_ratio}%, 문법 문항 ${r.grammar_ratio}% / 어휘 ${r.vocabulary_ratio}% / 독해 ${r.reading_ratio}%`,
  ];
  for (const p of r.recurring_patterns.filter((x) => x.evidence === "observed").slice(0, 3)) out.push(`${label} 반복 출제: ${p.pattern} (${p.questions.length}문항)`);
  return out;
}

/** 모델이 대괄호를 빼고 줄 때가 있어 "[9영01-02]" 형식으로 맞춘다 */
export const normalizeCode = (c: string | null) => (c ? `[${c.trim().replace(/^\[|\]$/g, "")}]` : null);

export const categoryLabel = (c: (typeof QUESTION_CATEGORIES)[number]) => CATEGORY_LABEL[c];
