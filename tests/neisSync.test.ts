import { describe, expect, it } from "vitest";
import { classify, gradesOf, mergeDays } from "../scripts/schools/neis_sync.mjs";

const day = (ymd: string, name: string, flags = ["Y", "Y", "Y"]) => ({
  AY: "2026",
  AA_YMD: ymd,
  EVENT_NM: name,
  ONE_GRADE_EVENT_YN: flags[0],
  TW_GRADE_EVENT_YN: flags[1],
  THREE_GRADE_EVENT_YN: flags[2],
});

describe("NEIS 학사일정 정리", () => {
  it("행사명을 시험·방학·개학으로 나누고 나머지는 버린다", () => {
    expect(classify("1학기 중간고사", 4)).toBe("midterm");
    expect(classify("1차 지필평가", 4)).toBe("midterm");
    expect(classify("2학기 기말고사", 12)).toBe("final");
    expect(classify("지필평가", 7)).toBe("final");
    expect(classify("여름방학식", 7)).toBe("vacation_start");
    expect(classify("2학기 개학", 8)).toBe("vacation_end");
    expect(classify("영어듣기평가", 4)).toBe("listening_test");
    expect(classify("전국연합학력평가(3)", 6)).toBe("mock_exam");
    expect(classify("대수능모의평가", 9)).toBe("mock_exam");
    expect(classify("대학수학능력시험", 11)).toBe("csat");
    expect(classify("수능예비소집", 11)).toBeNull();
    expect(classify("대학수학능력시험(휴업)", 11)).toBeNull();
    expect(classify("중간평가안내(1)", 4)).toBeNull();
    expect(classify("중간평가", 4)).toBe("midterm");
    expect(classify("학업성취도평가", 10)).toBeNull();
    expect(classify("기초학력진단평가", 3)).toBeNull();
    expect(classify("토요휴업일", 4)).toBeNull();
    expect(classify("자율", 4)).toBeNull();
  });

  it("전 학년 행사는 grade=null, 일부 학년이면 학년별로", () => {
    expect(gradesOf(day("20260428", "x"), 3)).toEqual([null]);
    expect(gradesOf(day("20260428", "x", ["N", "Y", "Y"]), 3)).toEqual([2, 3]);
  });

  it("연속된 시험일(주말 포함)을 하나로 합친다", () => {
    const ev = mergeDays(
      [day("20260430", "1학기 중간고사", ["N", "Y", "Y"]), day("20260428", "1학기 중간고사", ["N", "Y", "Y"]), day("20260504", "1학기 중간고사", ["N", "Y", "Y"]), day("20260403", "자율")],
      3,
    );
    expect(ev).toEqual([
      expect.objectContaining({ grade: 2, event_type: "midterm", start_date: "2026-04-28", end_date: "2026-05-04", semester: 1 }),
      expect.objectContaining({ grade: 3, event_type: "midterm", start_date: "2026-04-28", end_date: "2026-05-04" }),
    ]);
  });
});
