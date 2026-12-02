import "server-only";
import { examPrompt, ExamAnalysisOut } from "./examAnalysis";
import { generateJson, MODEL } from "./llm";

/** 시험지 파일 1개를 한 번의 호출로 문항 분류한다(PDF 는 문서 블록, 이미지는 이미지 블록). */
export function runExamAnalysis(file: Buffer, mime: string, meta: Parameters<typeof examPrompt>[0]) {
  const data = file.toString("base64");
  return generateJson<ExamAnalysisOut>({
    system: "당신은 중학교 영어 시험지를 문항 단위로 분류하는 분석가입니다. 시험지에 보이는 것만 기록하고, 보이지 않는 것은 추측이라고 표시합니다.",
    user: examPrompt(meta),
    attachments: [
      mime === "application/pdf"
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
        : { type: "image", source: { type: "base64", media_type: mime as "image/png" | "image/jpeg", data } },
    ],
    schema: ExamAnalysisOut,
    mock: () => ({ is_exam: false, questions: [], textbook_units: [], recurring_patterns: [], summary: "[MOCK]" }),
    maxTokens: 12000,
    model: MODEL,
    tag: "exam_analysis",
  });
}
