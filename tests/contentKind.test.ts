import { describe, expect, it } from "vitest";
import { classifyContent, lengthTarget } from "@/lib/contentKind";
import { tidyDraft } from "@/lib/humanize";
import type { Draft } from "@/lib/schemas";

const draft = (over: Partial<Draft> = {}): Draft => ({
  title: "중2 영어 시험 대비｜모집 안내",
  introduction: ["기말고사 준비로 바쁘시죠?"],
  sections: [
    { heading: "이번 시험 범위와 출제 경향", paragraphs: ["시험 범위는 3과까지입니다. 서술형 문항 배점이 커졌습니다.", "오답이 많은 문항은 난이도가 높은 서술형입니다."], bullets: null, table: { headers: ["영역", "확인할 내용"], rows: [["서술형", "조건 확인"]] }, example: null },
    { heading: "자주 틀리는 문법", paragraphs: ["기출에서 시제 오답이 많습니다."], bullets: null, table: null, example: null },
    { heading: "복습 순서", paragraphs: ["오답부터 다시 풉니다."], bullets: null, table: null, example: null },
  ],
  conclusion: ["궁금한 점은 문의해 주세요."],
  hashtags: ["영어내신"],
  ...over,
});

describe("글 목적 유형", () => {
  it("제목 낱말(모집)이 아니라 본문으로 판단한다", () => {
    expect(classifyContent(draft())[0].kind).toBe("시험 분석");
  });

  it("LLM이 고른 유형이 규칙보다 앞선다, 목록 밖 값은 버린다", () => {
    const k = classifyContent(draft(), ["학부모 안내", "없는유형"]);
    expect(k[0].kind).toBe("학부모 안내");
    expect(k.some((x) => (x.kind as string) === "없는유형")).toBe(false);
  });
});

describe("문단 정리", () => {
  it("문단 안 줄바꿈은 공백으로, 빈 줄은 문단 나눔으로", () => {
    const d = tidyDraft(draft({ introduction: ["기말고사 준비로\n바쁘시죠?\n\n오늘은 범위를 봅니다."] }));
    expect(d.introduction).toEqual(["기말고사 준비로 바쁘시죠?", "오늘은 범위를 봅니다."]);
  });
});

describe("대상 학령과 표 가리키는 문단", () => {
  it("주제·소제목에서 대상 학령을 찾는다", async () => {
    const { audienceOf } = await import("@/lib/contentKind");
    expect(audienceOf(draft(), "중2 영어 기말고사")).toEqual(["중등"]);
    expect(audienceOf(draft({ title: "첫 등원 준비", introduction: ["어린이집 적응"] }), "")).toContain("유아");
  });

  it("중간에 낀 '아래 표' 한 문장 문단은 표 바로 앞(마지막)으로 옮기고, 여러 문장 문단은 그대로 둔다", () => {
    const s = { heading: "단계", paragraphs: ["첫 설명입니다.", "단계별 내용은 아래 표와 같습니다.", "가정에서 물어보세요."], bullets: null, table: { headers: ["a", "b"], rows: [["1", "2"]] }, example: null };
    const d = tidyDraft(draft({ sections: [s, s, { ...s, paragraphs: ["아래 표를 보세요. 두 문장입니다.", "끝."] }] }));
    expect(d.sections[0].paragraphs).toEqual(["첫 설명입니다.", "가정에서 물어보세요.", "단계별 내용은 아래 표와 같습니다."]);
    // 첫 문장이 "아래 ~"인 두 문장 문단도 옮긴다(실측: "아래 수치는 가상의 예시입니다. 상황에 맞게 조정해 주세요.")
    expect(d.sections[2].paragraphs).toEqual(["끝.", "아래 표를 보세요. 두 문장입니다."]);
    const long = tidyDraft(draft({ sections: [s, s, { ...s, paragraphs: ["설명입니다. 아래 표를 보세요. 셋째 문장입니다.", "끝."] }] }));
    expect(long.sections[2].paragraphs[0]).toBe("설명입니다. 아래 표를 보세요. 셋째 문장입니다.");
  });
});

describe("글 목적별 권장 분량", () => {
  it("주 유형으로 분량 기준을 고르고, 모르면 일반 정보 기준", () => {
    expect(lengthTarget(["학부모 안내", "시험 분석"]).max).toBe(600);
    expect(lengthTarget(["시험 분석"])).toMatchObject({ min: 1000, max: 1500 });
    expect(lengthTarget(["모집 홍보"])).toMatchObject({ min: 600, max: 1000 });
    expect(lengthTarget(undefined).max).toBe(1000);
  });
});
