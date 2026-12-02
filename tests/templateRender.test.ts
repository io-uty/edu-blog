import { describe, expect, it } from "vitest";
import { assignLine, fillSlots, lineOf, normalize, pickLine, wrap, type CardTemplate, type TplLayer } from "@/lib/templateRender";
import type { ImageCopy } from "@/lib/imageCopy";

const box = { x: 0, y: 0, w: 100, h: 40 };
const t = (z: number, role: "title" | "eyebrow" | "sub" | "body", idx: number): TplLayer => ({ z, type: "text", box, px: 30, color: "#000", bold: false, align: "left", role, idx });
const copy: ImageCopy = { eyebrow: "중등 영어", title: ["행당중 2학년", "기말고사", "준비 순서"], highlight: 1, sub: "범위부터 확인", points: ["범위 확인", "서술형 연습"], items: [], visual: "scene", scene: "" };

describe("템플릿 글자 자리 채우기", () => {
  it("제목 줄은 제목 자리에, 자리가 모자라면 마지막 자리에 이어 붙인다", () => {
    const m = fillSlots([t(1, "title", 0), t(2, "title", 1), t(3, "eyebrow", 0), t(4, "sub", 0)], copy);
    expect(m.get(1)).toBe("행당중 2학년");
    expect(m.get(2)).toBe("기말고사 준비 순서");
    expect(m.get(3)).toBe("중등 영어");
    expect(m.get(4)).toBe("범위부터 확인");
  });

  it("본문 자리는 항목으로 채우고 남는 자리는 비운다(템플릿 예시 문구를 남기지 않음)", () => {
    const m = fillSlots([t(1, "title", 0), t(5, "body", 0), t(6, "body", 1), t(7, "body", 2), { z: 9, type: "image", url: "u", box }], copy);
    expect(m.get(1)).toBe("행당중 2학년 기말고사 준비 순서");
    expect([m.get(5), m.get(6), m.get(7)]).toEqual(["범위 확인", "서술형 연습", ""]);
    expect(m.has(9)).toBe(false);
    const withItems = fillSlots([t(5, "body", 0)], { ...copy, items: [{ label: "범위", detail: "학교 공지로 확인" }] });
    expect(withItems.get(5)).toBe("범위 학교 공지로 확인");
  });
});

describe("템플릿 라인", () => {
  const slide = (deck: string, n: number, bodies: number, raw = ""): CardTemplate => ({
    id: `${deck}/${String(n).padStart(2, "0")}`, deck, slide_no: n, text_count: bodies + 1, preview_url: null,
    layers: [{ ...t(1, "title", 0), raw } as TplLayer, ...Array.from({ length: bodies }, (_, i) => t(10 + i, "body", i))],
  });
  const tpls = [slide("a", 1, 0), slide("a", 2, 2), slide("a", 3, 4), slide("a", 4, 0), slide("b", 1, 0, "중간고사 영어 내신"), slide("b", 2, 2), slide("b", 3, 2)];
  const item = (id: string, kind: "thumbnail" | "section", sectionIndex: number | null, n: number): { id: string; kind: "thumbnail" | "section"; sectionIndex: number | null; copy: ImageCopy; templateId?: string } => ({
    id, kind, sectionIndex, copy: { ...copy, points: Array.from({ length: n }, (_, i) => `p${i}`) },
  });
  const items = [item("x", "section", 0, 2), item("t", "thumbnail", null, 0), item("y", "section", 1, 4)];

  it("썸네일은 표지, 소주제는 가운데 장 중 글자 자리가 맞는 장", () => {
    const out = assignLine(items, tpls, "a");
    expect(Object.fromEntries(out.map((i) => [i.id, i.templateId]))).toEqual({ t: "a/01", x: "a/02", y: "a/03" });
    expect(lineOf(out)).toBe("a");
  });

  it("직접 고른 슬라이드는 두고 빈 자리만 같은 라인으로 채운다", () => {
    const out = assignLine([{ ...items[0], templateId: "a/03" }, items[1], items[2]], tpls, "a");
    // y(항목 4개)는 a/03 이 맞지만 이미 쓰여서, 겹치지 않는 a/02 로
    expect(out.map((i) => i.templateId)).toEqual(["a/03", "a/01", "a/02"]);
    expect(assignLine(items, tpls, "none").every((i) => i.templateId === "none")).toBe(true);
  });

  it("글 내용과 겹치는 라인을 고른다", () => {
    const exam = items.map((i) => ({ ...i, copy: { ...i.copy, title: ["영어 내신", "중간고사"], points: ["a", "b"] } }));
    expect(pickLine(exam, tpls)).toBe("b");
  });

  it("본문 자리가 항목의 두 배면 항목/설명 짝으로 채운다", () => {
    const m = fillSlots([t(5, "body", 0), t(6, "body", 1)], { ...copy, items: [{ label: "범위", detail: "공지로 확인" }] });
    expect([m.get(5), m.get(6)]).toEqual(["범위", "공지로 확인"]);
  });

  it("줄바꿈: 단어 단위, 긴 단어는 글자 단위", () => {
    const fits = (s: string) => s.length <= 5;
    expect(wrap("가나 다라 마바사아자차", fits)).toEqual(["가나 다라", "마바사아자", "차"]);
  });
});

describe("템플릿 배치 고치기", () => {
  const tx = (z: number, x: number, y: number, w: number, idx: number): TplLayer => ({ z, type: "text", box: { x, y, w, h: 100 }, px: 80, color: "#000", bold: true, align: "left", role: "title", idx, raw: `t${z}` });
  it("한 줄에 나란히 놓인 제목 조각은 한 상자로 합친다", () => {
    const out = normalize([tx(1, 300, 200, 200, 0), tx(2, 520, 205, 260, 1), tx(3, 170, 360, 740, 2)]).filter((l) => l.type === "text");
    expect(out.map((l) => [l.z, l.box.x, l.box.w, (l as { idx: number }).idx])).toEqual([[1, 300, 480, 0], [3, 170, 740, 1]]);
  });
  it("위에 그려지는 그림이 가리는 아랫부분은 쓰지 않는다", () => {
    const out = normalize([{ ...tx(1, 100, 200, 800, 0), box: { x: 100, y: 200, w: 800, h: 300 } }, { z: 2, type: "image", url: "u", box: { x: 250, y: 380, w: 500, h: 500 } }]);
    expect(out[0].box.h).toBe(180);
  });
});
