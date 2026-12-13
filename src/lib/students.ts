// 학생 명단: 입력 검증(서버·화면 공용), 전화번호 정규화, 엑셀/CSV 붙여 넣기 파싱
import { z } from "zod";

export const STATUS_LABEL = { active: "재원", paused: "휴원", left: "퇴원" } as const;
export type StudentStatus = keyof typeof STATUS_LABEL;

export interface StudentRow {
  id: string;
  name: string;
  grade: string | null;
  school_id: string | null;
  parent_name: string | null;
  parent_phone: string | null;
  tuition_amount: number | null;
  billing_day: number | null;
  sms_enabled: boolean;
  status: StudentStatus;
  memo: string | null;
}

export const STUDENT_COLUMNS = "id, name, grade, school_id, parent_name, parent_phone, tuition_amount, billing_day, sms_enabled, status, memo";

/** 숫자만 남긴다. +82 / 82 로 시작하면 0 으로 바꾼다. 빈 값은 null */
export function normalizePhone(v: string | null | undefined): string | null {
  const d = (v ?? "").replace(/\D/g, "").replace(/^82(?=1)/, "0");
  return d || null;
}
export const PHONE_RE = /^01[016789]\d{7,8}$/; // DB check 와 같은 식

/** 01012345678 → 010-1234-5678 */
export const formatPhone = (p: string | null) => (p ? p.replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3") : "");

const text = (n: number, msg: string) => z.string().trim().max(n, msg).nullish().transform((v) => v || null);

const Fields = z.object({
  name: z.string().trim().min(1, "이름을 적어 주세요.").max(40, "이름은 40자까지 적을 수 있습니다."),
  grade: text(20, "학년은 20자까지 적을 수 있습니다."),
  school_id: z.string().uuid().nullish().transform((v) => v ?? null),
  parent_name: text(40, "학부모 이름은 40자까지 적을 수 있습니다."),
  parent_phone: z
    .string()
    .nullish()
    .transform(normalizePhone)
    .refine((v) => v === null || PHONE_RE.test(v), "학부모 전화번호를 확인해 주세요. (예: 010-1234-5678)"),
  tuition_amount: z.number("원비는 숫자로 적어 주세요.").int("원비는 원 단위로 적어 주세요.").min(0, "원비를 확인해 주세요.").max(100_000_000, "원비를 확인해 주세요.").nullish().transform((v) => v ?? null),
  billing_day: z.number("안내일은 1~31 사이 숫자로 적어 주세요.").int("안내일은 1~31 사이 숫자로 적어 주세요.").min(1, "안내일은 1~31 사이로 적어 주세요.").max(31, "안내일은 1~31 사이로 적어 주세요.").nullish().transform((v) => v ?? null),
  sms_enabled: z.boolean(),
  status: z.enum(["active", "paused", "left"]),
  memo: text(500, "메모는 500자까지 적을 수 있습니다."),
});
export const StudentInput = Fields.extend({ sms_enabled: Fields.shape.sms_enabled.default(false), status: Fields.shape.status.default("active") });
export type StudentInput = z.output<typeof StudentInput>;
/** 수정: 보낸 칸만 바꾼다(기본값을 다시 채우지 않도록 기본값 없는 Fields 로 만든다) */
export const StudentPatch = Fields.partial();

/** 첫 오류 문구 하나(화면·API 공용) */
export const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? "입력값을 확인해 주세요.";

/** "350,000원" → 350000, "25일" → 25, 빈 칸 → null, 숫자가 아니면 NaN(검증에서 걸린다) */
function num(v: string | undefined): number | null {
  const s = (v ?? "").replace(/[\s,원일]/g, "");
  return s ? (/^\d+$/.test(s) ? Number(s) : NaN) : null;
}

/** 한 줄을 칸으로 나눈다. 엑셀 복사는 탭, CSV 는 쉼표(큰따옴표로 감싼 칸 안의 쉼표는 칸 구분이 아님) */
function cells(line: string): string[] {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim().replace(/^"(.*)"$/, "$1"));
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && q && line[i + 1] === '"') cur += line[i++]; // "" → "
    else if (ch === '"') q = !q;
    else if (ch === "," && !q) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export const PASTE_COLUMNS = ["이름", "학년", "학부모 이름", "학부모 전화", "원비", "안내일"] as const;

/**
 * 엑셀/CSV 붙여 넣기 → 학생 목록. 열 순서는 PASTE_COLUMNS.
 * 첫 줄이 "이름"으로 시작하면 제목 줄로 보고 건너뛴다. 빈 줄은 무시한다. line 은 붙여 넣은 글의 줄 번호(1부터).
 */
export function parseStudentPaste(raw: string): { rows: StudentInput[]; errors: { line: number; reason: string }[] } {
  const rows: StudentInput[] = [];
  const errors: { line: number; reason: string }[] = [];
  raw.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const c = cells(line);
    if (i === 0 && c[0]?.replace(/\s/g, "") === "이름") return;
    const r = StudentInput.safeParse({
      name: c[0],
      grade: c[1],
      parent_name: c[2],
      parent_phone: c[3],
      tuition_amount: num(c[4]),
      billing_day: num(c[5]),
    });
    if (r.success) rows.push(r.data);
    else errors.push({ line: i + 1, reason: firstIssue(r.error) });
  });
  return { rows, errors };
}
