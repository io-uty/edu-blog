import { describe, expect, it } from "vitest";
import { AUTO_MIN_SCORE, candidatesFor, planImages, scoreAsset, type Asset } from "@/lib/assetMatch";
import type { Draft } from "@/lib/schemas";

const asset = (id: string, tags: string[], usages = ["section_image", "thumbnail"]): Asset => ({ id, url: `u/${id}`, tags, usages, category: "student", hasAlpha: true, description: null });
const draft: Draft = {
  title: "행당중 2학년 영어 기말고사｜범위 확인부터 서술형까지",
  introduction: ["도입"],
  sections: [
    { heading: "시험 날짜부터 확인하세요", paragraphs: ["p"], bullets: null, table: null, example: null },
    { heading: "범위 체크리스트", paragraphs: ["p"], bullets: ["교과서 단원", "프린트", "부교재"], table: null, example: null },
    { heading: "서술형은 직접 쓰세요", paragraphs: ["p"], bullets: null, table: null, example: null },
  ],
  conclusion: ["c"],
  hashtags: ["a"],
};

describe("에셋 매칭·자동 배치", () => {
  it("태그가 겹칠수록, 용도가 맞을수록 높고, 학교급이 어긋나면 깎는다", () => {
    expect(scoreAsset(asset("a", ["student", "study"]), ["student", "study"], "section_image")).toBe(8);
    expect(scoreAsset(asset("b", ["book"]), ["student"], "section_image")).toBe(0);
    expect(scoreAsset(asset("c", ["student", "elementary"]), ["student", "middle_school"], "section_image")).toBeLessThan(scoreAsset(asset("d", ["student"]), ["student", "middle_school"], "section_image"));
    // 자리 태그에 학교급이 없어도 글 전체의 학교급으로 거른다
    expect(scoreAsset(asset("e", ["reading", "elementary"]), ["reading"], "section_image", ["middle_school"])).toBeLessThan(0);
  });

  it("한 글에서 같은 에셋을 반복하지 않고, 점수가 낮으면 자동으로 넣지 않는다", () => {
    const assets = [asset("a", ["student", "study", "exam"]), asset("b", ["student", "study"]), asset("weak", ["calendar"])];
    const plan = planImages(
      draft,
      [{ section_index: -1, tags: ["student", "study", "exam"] }, { section_index: 0, tags: ["student", "study"] }, { section_index: 2, tags: ["calendar"] }],
      "내신 대비",
      assets,
    );
    expect(plan.map((p) => p.target.sectionIndex)).toEqual([null, 0, 1, 2]);
    expect(plan[0].auto?.id).toBe("a");
    expect(plan[1].auto?.id).toBe("b"); // a 는 썸네일에서 이미 씀
    expect(plan[2].copy.visual).toBe("card"); // 체크 항목 3개 → 정리 카드, 그림 없음
    expect(plan[2].candidates).toEqual([]);
    expect(plan[3].auto).toBeNull(); // calendar 1개만 겹침(3점) → 후보로만
    expect(plan[3].candidates[0].id).toBe("weak");
    expect(plan[3].candidates[0].score).toBeLessThan(AUTO_MIN_SCORE);
  });

  it("문구는 본문에서 만든다(새 LLM 호출 없음)", () => {
    const [thumb] = planImages(draft, [], "내신 대비", []);
    expect(thumb.copy.title.join("")).toContain("행당중");
    expect(thumb.copy.eyebrow).toBe("내신 대비");
    expect(candidatesFor([], ["student"], "thumbnail", new Set())).toEqual([]);
  });
});
