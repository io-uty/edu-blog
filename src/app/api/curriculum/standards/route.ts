import { GRADES, SchoolLevel } from "@/lib/academy";
import { getSession, SUPABASE_ENABLED, UNAUTHORIZED } from "@/lib/supabase/server";

/** 학교급·학년에 해당하는 국가 교육과정(사용 중인 버전) 성취기준 공식 원문 */
export async function GET(req: Request) {
  if (!SUPABASE_ENABLED) return Response.json({ error: "교육과정 DB가 연결되지 않았습니다." }, { status: 400 });
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  const u = new URL(req.url);
  const level = SchoolLevel.safeParse(u.searchParams.get("level"));
  const grade = Number(u.searchParams.get("grade"));
  if (!level.success || !GRADES[level.data].includes(grade)) return Response.json({ error: "학교급과 학년을 확인해 주세요." }, { status: 400 });

  // 고등은 한 학년에 과목이 여러 개(고1 공통·기본, 고2·3 선택과목) → 과목 목록을 주고, 고른 과목(없으면 첫 과목)의 성취기준을 준다
  const { data: rows, error } = await s.db
    .from("curriculum_subjects")
    .select(
      "course_name, source_url, source_title, curriculum_versions!inner(name, notice_no, status), curriculum_subject_grades(grade, effective_from), curriculum_units(domain, sort, achievement_standards(id, standard_code, original_text, sort))",
    )
    .eq("subject_name", "영어")
    .eq("school_level", level.data)
    .lte("grade_from", grade)
    .gte("grade_to", grade)
    .eq("curriculum_versions.status", "active")
    .order("course_name", { nullsFirst: true });
  if (error) {
    console.error("[curriculum:standards]", error.message);
    return Response.json({ error: "성취기준을 불러오지 못했습니다." }, { status: 500 });
  }
  const courses = (rows ?? []).map((r) => r.course_name).filter((c): c is string => !!c);
  const data = rows?.find((r) => r.course_name === u.searchParams.get("course")) ?? rows?.[0];
  if (!data) return Response.json({ standards: [], source: null, courses });
  type Unit = { domain: string; sort: number; achievement_standards: { id: string; standard_code: string; original_text: string; sort: number }[] };
  const units = (data.curriculum_units as Unit[]).sort((a, b) => a.sort - b.sort);
  const version = data.curriculum_versions as unknown as { name: string; notice_no: string };
  return Response.json({
    courses,
    course: data.course_name,
    standards: units.flatMap((un) =>
      un.achievement_standards.sort((a, b) => a.sort - b.sort).map((x) => ({ id: x.id, code: x.standard_code, text: x.original_text, domain: un.domain })),
    ),
    source: {
      title: `${version.name} ${data.source_title ?? ""}`.trim(),
      notice: version.notice_no,
      url: data.source_url,
      effectiveFrom: (data.curriculum_subject_grades as { grade: number; effective_from: string }[]).find((g) => g.grade === grade)?.effective_from ?? null,
    },
  });
}
