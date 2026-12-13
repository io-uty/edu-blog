import { describe, expect, it } from "vitest";
import { isMonth, pickDistinct, seasonSlots, withinYear } from "@/lib/season";

// 시즌 기획: 주별 발행 칸, 주제 겹침 없이 고르기, 날짜 입력 검증
describe("주별 발행 칸", () => {
  it("다음 달이면 1·8·15·22일", () => expect(seasonSlots("2027-01", "2026-12-13")).toEqual(["2027-01-01", "2027-01-08", "2027-01-15", "2027-01-22"]));
  it("이번 달이면 지난 칸은 빼고 오늘을 첫 칸으로", () => expect(seasonSlots("2026-12", "2026-12-13")).toEqual(["2026-12-13", "2026-12-15", "2026-12-22"]));
  it("마지막 칸이 지났으면 오늘 하나", () => expect(seasonSlots("2026-12", "2026-12-28")).toEqual(["2026-12-28"]));
  it("오늘이 칸 날짜와 같으면 한 번만", () => expect(seasonSlots("2026-12", "2026-12-08")).toEqual(["2026-12-08", "2026-12-15", "2026-12-22"]));
});

describe("주제 겹침 없이 고르기", () => {
  it("앞 칸에서 쓴 주제는 다음 후보로 넘어가고, 후보가 없으면 null", () => {
    const a = { topicId: "a" }, b = { topicId: "b" }, c = { topicId: "c" };
    expect(pickDistinct([[a, b], [a, c], [a], [b, c]])).toEqual([a, c, null, b]);
  });
});

describe("날짜 입력", () => {
  it("달 형식", () => {
    expect(isMonth("2027-01")).toBe(true);
    expect(isMonth("2027-13")).toBe(false);
    expect(isMonth("2027-1")).toBe(false);
  });
  it("오늘부터 1년 안만 허용", () => {
    expect(withinYear("2026-12-13", "2026-12-13")).toBe(true);
    expect(withinYear("2026-12-12", "2026-12-13")).toBe(false);
    expect(withinYear("2027-12-14", "2026-12-13")).toBe(true);
    expect(withinYear("2027-12-15", "2026-12-13")).toBe(false);
    expect(withinYear("2027-02-30x", "2026-12-13")).toBe(false);
  });
});
