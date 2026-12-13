import { describe, expect, it } from "vitest";
import { formatPhone, normalizePhone, parseStudentPaste, StudentInput, StudentPatch } from "@/lib/students";

describe("학부모 전화번호", () => {
  it("숫자만 남겨 저장한다", () => {
    expect(normalizePhone("010-1234-5678")).toBe("01012345678");
    expect(normalizePhone(" 010 1234 5678 ")).toBe("01012345678");
    expect(normalizePhone("+82 10-1234-5678")).toBe("01012345678");
    expect(normalizePhone("")).toBeNull();
    expect(normalizePhone(undefined)).toBeNull();
    expect(formatPhone("01012345678")).toBe("010-1234-5678");
    expect(formatPhone("0111234567")).toBe("011-123-4567");
  });

  it("휴대폰 번호가 아니면 거부한다", () => {
    expect(StudentInput.safeParse({ name: "김하나", parent_phone: "02-123-4567" }).success).toBe(false);
    expect(StudentInput.safeParse({ name: "김하나", parent_phone: "010-12-34" }).success).toBe(false);
    expect(StudentInput.parse({ name: "김하나", parent_phone: "010.1234.5678" }).parent_phone).toBe("01012345678");
  });
});

describe("학생 입력 검증", () => {
  it("빈 칸은 null, 기본값은 재원·문자 안 보냄", () => {
    const r = StudentInput.parse({ name: " 김하나 ", grade: "  " });
    expect(r).toMatchObject({ name: "김하나", grade: null, parent_phone: null, tuition_amount: null, billing_day: null, sms_enabled: false, status: "active" });
  });

  it("안내일은 1~31, 원비는 0 이상 정수", () => {
    expect(StudentInput.safeParse({ name: "a", billing_day: 0 }).success).toBe(false);
    expect(StudentInput.safeParse({ name: "a", billing_day: 32 }).success).toBe(false);
    expect(StudentInput.safeParse({ name: "a", tuition_amount: -1 }).success).toBe(false);
    expect(StudentInput.safeParse({ name: "a", tuition_amount: 350000, billing_day: 25 }).success).toBe(true);
  });

  it("수정은 보낸 칸만 바꾼다(빠진 칸을 null·기본값으로 덮지 않음)", () => {
    expect(StudentPatch.parse({ status: "paused" })).toEqual({ status: "paused" });
    expect(StudentPatch.parse({ parent_phone: "010-1111-2222", memo: "" })).toEqual({ parent_phone: "01011112222", memo: null });
  });
});

describe("엑셀/CSV 붙여 넣기", () => {
  it("엑셀(탭) 복사: 제목 줄과 빈 줄을 건너뛰고 원비 쉼표·'원'·'일'을 읽는다", () => {
    const raw = "이름\t학년\t학부모 이름\t학부모 전화\t원비\t안내일\n김하나\t중2\t김엄마\t010-1234-5678\t350,000원\t25일\n\n이두리\t초5\t\t\t\t\n";
    const { rows, errors } = parseStudentPaste(raw);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "김하나", grade: "중2", parent_name: "김엄마", parent_phone: "01012345678", tuition_amount: 350000, billing_day: 25, sms_enabled: false });
    expect(rows[1]).toMatchObject({ name: "이두리", grade: "초5", parent_phone: null, tuition_amount: null, billing_day: null });
  });

  it("CSV: 큰따옴표 안의 쉼표는 칸 구분이 아니다", () => {
    const { rows, errors } = parseStudentPaste('박세나,고1,박아빠,01098765432,"420,000",5');
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ name: "박세나", tuition_amount: 420000, billing_day: 5 });
    expect(parseStudentPaste('"김""별""",중1').rows[0].name).toBe('김"별"');
  });

  it("잘못된 행은 줄 번호와 이유를 알려 주고 나머지는 살린다", () => {
    const raw = ["김하나\t중2\t김엄마\t010-1234-5678\t350000\t25", "\t중1\t\t\t\t", "최셋\t중3\t\t02-123-4567\t\t", "정넷\t중3\t\t\t삼십만\t", "한다섯\t중3\t\t\t\t40"].join("\n");
    const { rows, errors } = parseStudentPaste(raw);
    expect(rows.map((r) => r.name)).toEqual(["김하나"]);
    expect(errors).toEqual([
      { line: 2, reason: "이름을 적어 주세요." },
      { line: 3, reason: "학부모 전화번호를 확인해 주세요. (예: 010-1234-5678)" },
      { line: 4, reason: "원비는 숫자로 적어 주세요." },
      { line: 5, reason: "안내일은 1~31 사이로 적어 주세요." },
    ]);
  });
});
