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

describe("글자 상자 둘레 빈 곳", () => {
  const txt = (z: number, box: { x: number; y: number; w: number; h: number }, align: "left" | "center" = "center"): TplLayer => ({ z, type: "text", box, px: 40, color: "#000", bold: false, align, role: "body", idx: 0 });
  it("가운데 정렬은 양옆으로 같이, 아래는 다음 글자 상자 전까지 넓힌다", async () => {
    const { roomFor } = await import("@/lib/templateRender");
    const r = roomFor([txt(1, { x: 440, y: 100, w: 200, h: 50 }), txt(2, { x: 140, y: 300, w: 800, h: 50 })]).get(1)!;
    expect(r.w).toBe(360); // 1.8배까지
    expect(r.h).toBe(110); // 2.2배까지(다음 상자 286 보다 위)
  });
  it("감싼 띠 그림 밖으로는 넓히지 않고, 아래 그림에서 멈춘다", async () => {
    const { roomFor } = await import("@/lib/templateRender");
    const band: TplLayer = { z: 0, type: "image", url: "u", box: { x: 400, y: 80, w: 280, h: 100 } };
    const pic: TplLayer = { z: 3, type: "image", url: "u", box: { x: 300, y: 400, w: 500, h: 300 } };
    const a = roomFor([band, txt(1, { x: 460, y: 100, w: 160, h: 50 })]).get(1)!;
    expect(a.w).toBe(240); // 띠 안쪽 여백 20
    const b = roomFor([pic, txt(1, { x: 340, y: 300, w: 400, h: 60 }, "left")]).get(1)!;
    expect(b.h).toBe(86); // 400 - 14 - 300
  });
});
