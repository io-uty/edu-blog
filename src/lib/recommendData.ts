import "server-only";
import { z } from "zod";
import { LEVEL_OF_GRADE, SchoolLevel } from "./academy";
import { recommend, type Curriculum, type EventType, type ExamInfo, type Level, type Program, type SchoolEvent, type Target, type Topic } from "./recommend";
import type { TenantSession } from "./supabase/server";
import { examLabel } from "./examStore";
import { displayName, type TenantProfile } from "./tenant";
import { loadTenant } from "./tenantDb";

export const RecommendFilters = z.object({
  level: SchoolLevel.optional(),
  grade: z.coerce.number().int().min(1).max(6).optional(),
  schoolId: z.string().uuid().optional(),
  type: z.string().max(30).optional(),
  goal: z.string().max(30).optional(),
});
export type RecommendFilters = z.infer<typeof RecommendFilters>;

export const kstToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);

/**
 * 학원 정보·대상 학교 학사일정·학원 커리큘럼·주제 DB 를 읽어 추천한다(외부 검색·LLM 호출 없음). RLS 가 걸린 사용자 클라이언트로 읽는다.
 * asOf(YYYY-MM-DD)를 주면 그날을 오늘로 보고 계산한다(시즌 기획: 다음 달 주별 추천).
 */
export async function loadRecommendations(s: TenantSession & { tenantId: string }, f: RecommendFilters, asOf?: string) {
  const { db, tenantId } = s;
  const today = asOf ?? kstToday();
  const [{ tenant }, topics, targets, curricula, programs] = await Promise.all([
    loadTenant(db, tenantId),
    db
      .from("content_topics")
      .select(
        "id, title, school_level, grade_from, grade_to, content_type, parent_concerns, marketing_goal, recommended_structure, recommended_months, timing, requires_school_data, event_types, content_topic_standards(achievement_standards(id, standard_code, original_text))",
      )
      .eq("subject", "영어")
      .eq("is_active", true),
    db.from("academy_school_targets").select("target_grade, schools(id, name, school_type)").eq("tenant_id", tenantId),
    db.from("academy_curricula").select("id, school_level, grade, course_name, textbook, academy_programs(program_name), academy_curriculum_standards(standard_id)").eq("tenant_id", tenantId),
    db.from("academy_programs").select("id, program_name, school_level, grade_from, grade_to").eq("tenant_id", tenantId).eq("is_active", true),
  ]);
  const err = [topics, targets, curricula, programs].find((r) => r.error)?.error;
  if (err) throw err;

  const tg: Target[] = (targets.data ?? []).flatMap((t) => {
    const sc = t.schools as unknown as { id: string; name: string; school_type: string } | null;
    return sc ? [{ school: { id: sc.id, name: sc.name, type: sc.school_type as Level }, grade: t.target_grade }] : [];
  });
  // 대상 학교의 최근 3주~앞으로 46일 일정만 읽는다(시험 직후·직전 주제용)
  let events: SchoolEvent[] = [];
  if (tg.length) {
    const ev = await db
      .from("school_events")
      .select("id, school_id, title, event_type, grade, semester, start_date, end_date")
      .in("school_id", tg.map((t) => t.school.id))
      .gte("end_date", addDays(today, -21))
      .lte("start_date", addDays(today, 46));
    if (ev.error) throw ev.error;
    events = (ev.data ?? []).map((e) => ({
      id: e.id,
      schoolId: e.school_id,
      title: e.title,
      type: e.event_type as EventType,
      grade: e.grade,
      semester: e.semester,
      start: e.start_date,
      end: e.end_date ?? e.start_date,
    }));
  }

  // 대상 학교의 시험지 분석(학원 전용 + 공개, RLS 가 거른다). 자료마다 가장 최근에 끝난 분석 하나.
  let exams: ExamInfo[] = [];
  if (tg.length) {
    const ex = await db
      .from("exam_materials")
      .select("school_id, grade, academic_year, semester, exam_type, exam_analysis_runs(status, created_at, exam_analysis_results(id, total_question_count, written_question_ratio, grammar_ratio, evidence_status))")
      .in("school_id", tg.map((t) => t.school.id));
    if (ex.error) throw ex.error;
    type Run = { status: string; created_at: string; exam_analysis_results: { id: string; total_question_count: number | null; written_question_ratio: number | null; grammar_ratio: number | null; evidence_status: string }[] };
    exams = (ex.data ?? []).flatMap((m) => {
      const run = (m.exam_analysis_runs as Run[]).filter((r) => r.status === "done").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const res = run?.exam_analysis_results[0];
      const school = tg.find((t) => t.school.id === m.school_id)?.school.name ?? "";
      return res?.total_question_count
        ? [{ resultId: res.id, schoolId: m.school_id, grade: m.grade, year: m.academic_year, label: examLabel(m, school), verified: res.evidence_status === "VERIFIED", total: res.total_question_count, written: Number(res.written_question_ratio), grammar: Number(res.grammar_ratio) }]
        : [];
    });
  }

  type TopicRow = Omit<Topic, "standards"> & { content_topic_standards: { achievement_standards: { id: string; standard_code: string; original_text: string } | null }[] };
  const ts: Topic[] = ((topics.data ?? []) as unknown as TopicRow[]).map(({ content_topic_standards, ...t }) => ({
    ...t,
    standards: content_topic_standards.flatMap((l) =>
      l.achievement_standards ? [{ id: l.achievement_standards.id, code: l.achievement_standards.standard_code, text: l.achievement_standards.original_text }] : [],
    ),
  }));
  const cs: Curriculum[] = (curricula.data ?? []).map((c) => ({
    id: c.id,
    level: c.school_level as Level,
    grade: c.grade,
    course: c.course_name,
    textbook: c.textbook,
    programName: (c.academy_programs as unknown as { program_name: string } | null)?.program_name ?? null,
    standardIds: (c.academy_curriculum_standards as { standard_id: string }[]).map((x) => x.standard_id),
  }));
  const ps: Program[] = (programs.data ?? []).map((p) => ({ id: p.id, name: p.program_name, level: p.school_level as Level | null, gradeFrom: p.grade_from, gradeTo: p.grade_to }));
  const picked = tenant.grades.map((g) => LEVEL_OF_GRADE[g]).filter(Boolean);
  const levels = SchoolLevel.options.filter((l) => !picked.length || picked.includes(l));

  const items = recommend(ts, { today, academyName: displayName(tenant), levels, targets: tg, events, curricula: cs, programs: ps, exams }, f);
  return { today, tenant, items, targets: tg, hasAcademyData: { targets: tg.length > 0, curricula: cs.length > 0, programs: ps.length > 0 } };
}

/** 추천 카드 키(topicId:schoolId:grade:level)로 같은 추천을 서버에서 다시 계산해 찾는다(클라이언트가 보낸 근거는 믿지 않는다). */
export async function findRecommendation(s: TenantSession & { tenantId: string }, key: string, asOf?: string) {
  const [, schoolId, grade, level] = key.split(":");
  const f = RecommendFilters.safeParse({
    level,
    grade: grade === "-" ? undefined : grade,
    schoolId: schoolId === "-" ? undefined : schoolId,
  });
  if (!f.success) return null;
  const r = await loadRecommendations(s, f.data, asOf);
  const item = r.items.find((x) => x.key === key);
  return item ? { item, tenant: r.tenant as TenantProfile, today: r.today } : null;
}
