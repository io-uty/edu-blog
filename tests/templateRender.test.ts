import { describe, expect, it } from "vitest";
import { fillSlots, type TplLayer } from "@/lib/templateRender";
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
