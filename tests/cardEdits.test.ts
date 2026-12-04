import { describe, expect, it } from "vitest";
import { applyEdits, hasHiddenTemplate, type TplLayer } from "@/lib/templateRender";
import { dropTextEdits, isEdited, type ImageItem } from "@/lib/store";
import type { ImageCopy } from "@/lib/imageCopy";

const text: TplLayer = { z: 2, type: "text", box: { x: 100, y: 100, w: 200, h: 50 }, px: 40, color: "#000", bold: false, align: "left", role: "title", idx: 0 };
const pic: TplLayer = { z: 1, type: "image", url: "u", box: { x: 0, y: 0, w: 1080, h: 1080 } };
const copy: ImageCopy = { eyebrow: "", title: ["제목"], highlight: -1, sub: "", points: [], items: [], visual: "card", scene: "" };
const item = (p: Partial<ImageItem> = {}): ImageItem => ({ id: "a", kind: "thumbnail", sectionIndex: null, copy, illustration: "none", updatedAt: 0, ...p });

describe("결과 카드 직접 수정", () => {
  it("편집이 없으면 템플릿 레이어를 그대로 쓴다", () => {
    expect(applyEdits([pic, text])).toEqual([pic, text]);
  });

  it("옮기기·크기·색·굵기를 반영하고 원본 레이어는 바꾸지 않는다", () => {
    const [, t] = applyEdits([pic, text], { layers: { 2: { dx: 50, dy: -20, scale: 2, color: "#f00", bold: true } } }) as Extract<TplLayer, { type: "text" }>[];
    expect(t.box).toEqual({ x: 50, y: 55, w: 400, h: 100 });
    expect([t.px, t.color, t.bold]).toEqual([80, "#f00", true]);
    expect(text.box).toEqual({ x: 100, y: 100, w: 200, h: 50 });
  });

  it("상자 가운데는 캔버스 밖으로 나가지 않는다", () => {
    const [t] = applyEdits([text], { layers: { 2: { dx: 5000, dy: -5000 } } });
    expect(t.box.x + t.box.w / 2).toBe(1080);
    expect(t.box.y + t.box.h / 2).toBe(0);
  });

  it("지운 요소는 빠지고 추가한 글상자는 들어간다", () => {
    const added = { ...text, z: 1000 } as Extract<TplLayer, { type: "text" }>;
    expect(applyEdits([pic, text], { layers: { 2: { hidden: true } }, added: [added] }).map((l) => l.z)).toEqual([1, 1000]);
  });

  it("AI 원본과 다른 문구나 디자인 수정이 있으면 고친 것으로 본다", () => {
    const original = { draft: {} as never, images: [item()], at: 0 };
    expect(isEdited(item(), original)).toBe(false);
    expect(isEdited(item({ copy: { ...copy, sub: "바꿈" } }), original)).toBe(true);
    expect(isEdited(item({ edits: { t1: { layers: { 2: { color: "#f00" } } } } }), original)).toBe(true);
    expect(isEdited(item({ colors: { bg: "#fff" } }))).toBe(true);
  });

  it("AI 문구를 새로 받으면 직접 넣은 글자만 지우고 디자인 수정은 남긴다", () => {
    expect(dropTextEdits({ t1: { layers: { 2: { text: "내 문구", color: "#f00" } } } })).toEqual({ t1: { layers: { 2: { text: undefined, color: "#f00" } } } });
  });

  it("겹침 순서(order)대로 그리고, 없으면 z 순서", () => {
    expect(applyEdits([text, pic]).map((l) => l.z)).toEqual([1, 2]);
    expect(applyEdits([pic, text], { layers: { 2: { order: 0.5 } } }).map((l) => l.z)).toEqual([2, 1]);
  });

  it("템플릿 잠금은 저장된 수정보다 우선한다(로고 위치 고정·삭제 불가·스타일 고정)", () => {
    const logo = { ...text, lock: { move: true, remove: true, style: true } } as TplLayer;
    const [t] = applyEdits([logo], { layers: { 2: { dx: 100, scale: 2, hidden: true, color: "#f00", text: "학원명" } } }) as Extract<TplLayer, { type: "text" }>[];
    expect(t.box).toEqual(text.box);
    expect(t.color).toBe("#000");
  });

  it("숨긴 템플릿을 쓰는 이미지를 찾는다(기본 디자인·미지정은 제외)", () => {
    const ids = new Set(["a/01"]);
    expect(hasHiddenTemplate([{ templateId: "a/01" }, { templateId: "none" }, {}], ids)).toBe(false);
    expect(hasHiddenTemplate([{ templateId: "a/01" }, { templateId: "untitled-9/02" }], ids)).toBe(true);
  });
});
