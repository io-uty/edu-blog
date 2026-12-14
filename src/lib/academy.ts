// 학원 자체 커리큘럼·프로그램·대상 학교. 클라이언트·서버 공용 입력 형식(학원이 입력한 값만 저장한다).
import { z } from "zod";

export const SchoolLevel = z.enum(["elementary", "middle", "high"]);
export type SchoolLevel = z.infer<typeof SchoolLevel>;
export const LEVEL_LABEL: Record<SchoolLevel, string> = { elementary: "초등", middle: "중등", high: "고등" };
/** 범위: 초3~6, 중1~3, 고1~3 */
export const GRADES: Record<SchoolLevel, number[]> = { elementary: [3, 4, 5, 6], middle: [1, 2, 3], high: [1, 2, 3] };
/** 온보딩 학원 정보의 대상 학년(초등·중등·고등) → 학교급 */
export const LEVEL_OF_GRADE: Record<string, SchoolLevel> = { 초등: "elementary", 중등: "middle", 고등: "high" };

const text = (n: number) => z.string().trim().max(n).optional().transform((v) => v || null);
const gradeOk = (level: SchoolLevel, g: number) => GRADES[level].includes(g);

export const ProgramInput = z
  .object({
    program_name: z.string().trim().min(1).max(60),
    category: text(30),
    school_level: SchoolLevel.nullable().optional(),
    grade_from: z.number().int().nullable().optional(),
    grade_to: z.number().int().nullable().optional(),
    description: text(500),
    strengths: z.array(z.string().trim().min(1).max(60)).max(5).default([]),
  })
  .refine((p) => !p.school_level || [p.grade_from, p.grade_to].every((g) => g == null || gradeOk(p.school_level!, g)), "학년 범위를 확인해 주세요.")
  .refine((p) => p.grade_from == null || p.grade_to == null || p.grade_from <= p.grade_to, "학년 범위를 확인해 주세요.");

export const CurriculumInput = z
  .object({
    school_level: SchoolLevel,
    grade: z.number().int(),
    course_name: text(40), // 고등만: 공통영어1, 영어Ⅰ 등(같은 학년에 과목이 여러 개)
    program_id: z.string().uuid().nullable().optional(),
    textbook: text(80),
    publisher: text(40),
    learning_stage: text(60),
    lesson_goal: text(300),
    teaching_method: text(300),
    description: text(500),
    standard_ids: z.array(z.string().uuid()).max(20).default([]),
  })
  .refine((c) => gradeOk(c.school_level, c.grade), "학년을 확인해 주세요.")
  .refine((c) => c.school_level !== "high" || !!c.course_name, "고등은 과목을 골라 주세요.");

export const TargetInput = z.object({
  school_id: z.string().uuid(),
  target_grade: z.number().int().min(1).max(6).nullable().optional(),
  priority: z.number().int().min(1).max(3).default(1),
});

export type ProgramRow = z.infer<typeof ProgramInput> & { id: string };
export type CurriculumRow = Omit<z.infer<typeof CurriculumInput>, "standard_ids"> & { id: string; standards: { id: string; code: string }[] };
export type TargetRow = { id: string; school_id: string; target_grade: number | null; priority: number };
/** 대상 학교로 고를 수 있는 구. scripts/schools/neis_sync.mjs 의 DISTRICTS 와 맞춘다 */
export const SCHOOL_DISTRICTS = ["성동구", "광진구", "동대문구"];
export type SchoolOption = { id: string; name: string; school_type: SchoolLevel; region_sigungu: string | null; region_dong: string | null };
export type StandardOption = { id: string; code: string; text: string; domain: string };
