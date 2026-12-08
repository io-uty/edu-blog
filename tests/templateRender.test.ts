import { describe, expect, it } from "vitest";
import { assignLine, fillSlots, lineOf, normalize, pickLine, wrap, type CardTemplate, type TextLayer, type TplLayer } from "@/lib/templateRender";
import type { ImageCopy } from "@/lib/imageCopy";
import { LINE_META } from "@/config/templateMeta";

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

  // 실측 템플릿 글자 레이어(145816 덱): [z, role, idx, x, y, w, h, px, raw]
  const real = (rows: [number, TextLayer["role"], number, number, number, number, number, number, string][]): TplLayer[] =>
    rows.map(([z, role, idx, x, y, w, h, px, raw]) => ({ z, type: "text", role, idx, box: { x, y, w, h }, px, raw, color: "#000", bold: false, align: "left" }));
  const scene = (points: string[]): ImageCopy => ({ ...copy, sub: "직접 쓰게 하기", points, items: [] });

  it("줄 앞 번호 동그라미는 번호로 두고, 문구는 목록 줄에 넣는다(실측: 145816/04 둘째·셋째 줄이 빔)", () => {
    const m = fillSlots(real([
      [20, "sub", 0, 227.5, 417.3, 661.9, 49.6, 38.7, "주인공은"], [21, "body", 6, 181.2, 891.7, 717.1, 109.6, 42.7, "이 책은"],
      [22, "body", 2, 227.5, 514.3, 790.6, 49.6, 38.7, "내가"], [23, "body", 4, 227.5, 605.3, 603.1, 101.7, 39.7, "이 이야기"],
      [24, "body", 5, 450.1, 820.7, 180.8, 39.6, 30.9, "한줄 감상문"], [25, "body", 0, 170.5, 420.5, 25, 43.7, 34.1, "1"],
      [26, "body", 1, 166.5, 517.5, 35, 43.7, 34.1, "2"], [27, "body", 3, 165.5, 605.5, 35, 43.7, 34.1, "3"],
    ]), scene(["빈 종이에 쓰기", "보고 아는 단어와 구분"]));
    expect([20, 22, 23, 25, 26, 27].map((z) => m.get(z))).toEqual(["직접 쓰게 하기", "빈 종이에 쓰기", "보고 아는 단어와 구분", "1", "2", "3"]);
  });

  it("문구가 칸보다 적으면 모양이 같은 이름표 띠에 하나씩 넣는다(실측: 145816/02 띠 2개가 빔)", () => {
    const m = fillSlots(real([
      [19, "body", 0, 192.2, 376.9, 95.5, 36.2, 28.2, "난이도"], [20, "body", 2, 177.5, 468.7, 258.8, 39.9, 31.1, "초등"],
      [21, "body", 1, 177.5, 429.7, 175.1, 39.9, 31.1, "★★"], [22, "body", 3, 193.5, 530.9, 68, 36.2, 28.2, "분량"],
      [23, "body", 5, 177.5, 628.8, 289.1, 38.8, 30.3, "부담"], [24, "body", 4, 177.5, 587.7, 98.6, 39.9, 31.1, "120쪽"],
      [25, "body", 6, 193.5, 681.9, 67, 36.2, 28.2, "주제"], [26, "body", 7, 177.5, 743.7, 399.9, 39.9, 31.1, "역사"],
      [28, "body", 8, 230.5, 888, 719.6, 145.2, 37.8, "하루"],
    ]), scene(["단어 쓰기", "문장 구조", "읽기 속도와 이해"]));
    expect([19, 22, 25].map((z) => m.get(z))).toEqual(["단어 쓰기", "문장 구조", "읽기 속도와 이해"]);
  });
});

describe("템플릿 라인", () => {
  const slide = (deck: string, n: number, bodies: number, raw = ""): CardTemplate => ({
    id: `${deck}/${String(n).padStart(2, "0")}`, deck, slide_no: n, text_count: bodies + 1, preview_url: null,
    layers: [{ ...t(1, "title", 0), raw } as TplLayer, ...Array.from({ length: bodies }, (_, i) => t(10 + i, "body", i))],
  });
  const tpls = [slide("a", 1, 0), slide("a", 2, 2), slide("a", 3, 4), slide("a", 4, 0), slide("b", 1, 0, "중간고사 영어 내신"), slide("b", 2, 2), slide("b", 3, 2), slide("b", 4, 0)];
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
    expect(pickLine(exam, tpls)?.deck).toBe("b");
  });

  it("글 목적 유형이 라인 메타데이터와 맞으면 낱말 겹침보다 앞선다", () => {
    // b 는 예시 문구("영어 내신")가 겹치지만, 모집 홍보 글이면 모집 라인(untitled-15)을 고른다
    const recruit = [...tpls, slide("untitled-15", 1, 0), slide("untitled-15", 2, 2), slide("untitled-15", 3, 2), slide("untitled-15", 4, 0)]; // b 와 같은 모양
    const exam = items.map((i) => ({ ...i, copy: { ...i.copy, title: ["영어 내신", "중간고사"], points: ["a", "b"] } }));
    const got = pickLine(exam, recruit, [{ kind: "모집 홍보", score: 5 }]);
    expect(got?.deck).toBe("untitled-15");
    expect(got?.reason).toContain("모집 홍보");
  });

  it("부 유형 여러 개가 맞는 라인보다 주 유형이 맞는 라인을 고른다(실측: 커리큘럼 소개 글)", () => {
    const decks = ["145073", "untitled-16", "untitled-13", "143168"].flatMap((d) => [slide(d, 1, 0), slide(d, 2, 2), slide(d, 3, 4)]);
    const kinds = [{ kind: "커리큘럼 소개", score: 6.5 }, { kind: "학부모 안내", score: 5.5 }, { kind: "시험 분석", score: 3.5 }] as const;
    const got = pickLine(items, decks, [...kinds]);
    expect(LINE_META[got!.deck].kinds[0]).toBe("커리큘럼 소개");
  });

  it("본문 칸이 좀 남더라도 같은 장을 연달아 쓰지 않는다(실측: 소주제 3장이 모두 같은 장)", () => {
    // 가운데 장: 2칸 하나, 5칸 둘. 항목 2개짜리 소주제 셋 → 2칸 장만 세 번 쓰지 않는다
    const deck = [slide("c", 1, 0), slide("c", 2, 5), slide("c", 3, 5), slide("c", 4, 2), slide("c", 5, 0)];
    const three = [0, 1, 2].map((i) => item(`s${i}`, "section", i, 2));
    const ids = assignLine(three, deck, "c").map((i) => i.templateId);
    expect(new Set(ids).size).toBe(3);
  });

  it("그림 속 나이대가 글 대상과 다른 라인(유아 등원)은 유형이 맞아도 고르지 않는다", () => {
    const decks = ["143170", "145817"].flatMap((d) => [slide(d, 1, 0), slide(d, 2, 2), slide(d, 3, 4)]);
    const k = [{ kind: "학부모 안내" as const, score: 6 }];
    expect(pickLine(items, decks, k, ["중등"])?.deck).toBe("145817");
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
