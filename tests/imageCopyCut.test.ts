import { describe, expect, it } from "vitest";
import { cut, dropCut, type ImageCopy } from "@/lib/imageCopy";
import { fillSlots, type TplLayer } from "@/lib/templateRender";

describe("문구 자르기: 말줄임표 없이 완성된 낱말로 끝낸다", () => {
  it("낱말 단위로 자른다", () => {
    expect(cut("중학 영어에서 고1 공통영어로 넘어가는 겨울방학", 22)).toBe("중학 영어에서 고1 공통영어로 넘어가는");
    expect(cut("학습 습관/학부모 가이드", 12)).toBe("학습 습관/학부모");
    expect(cut("짧은 문구", 12)).toBe("짧은 문구");
  });

  it("예전에 저장된 '…' 문구는 끊긴 낱말을 뗀다", () => {
    expect(dropCut("학습 습관/학부모 가…")).toBe("학습 습관/학부모");
    expect(dropCut("주제나 요지를 …")).toBe("주제나 요지를");
    expect(dropCut("멀쩡한 문구")).toBe("멀쩡한 문구");
  });
});

describe("템플릿 글자 자리 채우기", () => {
  const t = (z: number, role: "title" | "sub" | "body", idx = 0): TplLayer => ({ z, type: "text", box: { x: 0, y: z * 100, w: 800, h: 80 }, px: 40, color: "#000", bold: false, align: "left", role, idx });
  const copy: ImageCopy = { eyebrow: "", title: ["제목"], highlight: -1, sub: "", points: [], visual: "card", scene: "", items: [{ label: "첫째", detail: "" }, { label: "둘째", detail: "" }] };

  it("부제가 비고 항목이 남으면 첫 항목을 부제 자리에 넣는다", () => {
    const m = fillSlots([t(1, "title"), t(2, "sub"), t(3, "body")], copy);
    expect([m.get(2), m.get(3)]).toEqual(["첫째", "둘째"]);
  });

  it("항목이 본문 자리보다 많지 않으면 부제 자리를 비워 둔다", () => {
    const m = fillSlots([t(1, "title"), t(2, "sub"), t(3, "body"), t(4, "body", 1)], copy);
    expect([m.get(2), m.get(3), m.get(4)]).toEqual(["", "첫째", "둘째"]);
  });
});
