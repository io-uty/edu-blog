import { z } from "zod";
import { CurriculumInput, ProgramInput, SCHOOL_DISTRICTS, TargetInput } from "@/lib/academy";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";

const NO_DB = () => Response.json({ error: "학원 커리큘럼은 로그인(DB 연결) 상태에서만 저장할 수 있습니다." }, { status: 400 });

async function ctx(): Promise<{ s: TenantSession & { tenantId: string } } | { res: Response }> {
  if (!SUPABASE_ENABLED) return { res: NO_DB() };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  return { s: s as TenantSession & { tenantId: string } };
}

/** 학원 커리큘럼·프로그램·대상 학교와, 고를 수 있는 학교 목록(SCHOOL_DISTRICTS) */
export async function GET() {
  const c = await ctx();
  if ("res" in c) return c.res;
  const { db, tenantId } = c.s;
  const [schools, targets, programs, curricula] = await Promise.all([
    db.from("schools").select("id, name, school_type, region_sigungu, region_dong").in("region_sigungu", SCHOOL_DISTRICTS).eq("is_active", true).order("school_type").order("name"),
    db.from("academy_school_targets").select("id, school_id, target_grade, priority").eq("tenant_id", tenantId).order("priority"),
    db.from("academy_programs").select("id, program_name, category, school_level, grade_from, grade_to, description, strengths").eq("tenant_id", tenantId).order("created_at"),
    db
      .from("academy_curricula")
      .select("id, school_level, grade, course_name, program_id, textbook, publisher, learning_stage, lesson_goal, teaching_method, description, academy_curriculum_standards(achievement_standards(id, standard_code))")
      .eq("tenant_id", tenantId)
      .order("school_level")
      .order("grade"),
  ]);
  const err = [schools, targets, programs, curricula].find((r) => r.error)?.error;
  if (err) {
    console.error("[academy:get]", err.message);
    return Response.json({ error: "학원 커리큘럼을 불러오지 못했습니다." }, { status: 500 });
  }
  type Link = { achievement_standards: { id: string; standard_code: string } | null };
  return Response.json({
    schools: schools.data,
    targets: targets.data,
    programs: programs.data,
    curricula: (curricula.data ?? []).map(({ academy_curriculum_standards, ...r }) => ({
      ...r,
      standards: ((academy_curriculum_standards ?? []) as unknown as Link[])
        .map((l) => l.achievement_standards)
        .filter((x): x is NonNullable<typeof x> => !!x)
        .map((x) => ({ id: x.id, code: x.standard_code })),
    })),
  });
}

const Body = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("program"), data: ProgramInput }),
  z.object({ kind: z.literal("curriculum"), data: CurriculumInput }),
  z.object({ kind: z.literal("target"), data: TargetInput }),
]);
const TABLE = { program: "academy_programs", curriculum: "academy_curricula", target: "academy_school_targets" } as const;

export async function POST(req: Request) {
  const c = await ctx();
  if ("res" in c) return c.res;
  const { db, tenantId, role } = c.s;
  if (role === "editor") return Response.json({ error: "학원 커리큘럼은 관리자만 수정할 수 있습니다." }, { status: 403 });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "입력값을 확인해 주세요." }, { status: 400 });

  if (p.data.kind === "curriculum") {
    const { standard_ids, ...row } = p.data.data;
    const { data, error } = await db.from(TABLE.curriculum).insert({ ...row, tenant_id: tenantId }).select("id").single();
    if (error) return fail(error);
    if (standard_ids.length) {
      const link = await db.from("academy_curriculum_standards").insert(standard_ids.map((standard_id) => ({ academy_curriculum_id: data.id, standard_id })));
      if (link.error) {
        await db.from(TABLE.curriculum).delete().eq("id", data.id); // 연결 실패 시 반쪽짜리 행을 남기지 않는다
        return fail(link.error);
      }
    }
    return Response.json({ ok: true, id: data.id });
  }
  const { data, error } = await db.from(TABLE[p.data.kind]).insert({ ...p.data.data, tenant_id: tenantId }).select("id").single();
  if (error) return fail(error);
  return Response.json({ ok: true, id: data.id });
}

export async function DELETE(req: Request) {
  const c = await ctx();
  if ("res" in c) return c.res;
  const { db, tenantId, role } = c.s;
  if (role === "editor") return Response.json({ error: "학원 커리큘럼은 관리자만 수정할 수 있습니다." }, { status: 403 });
  const u = new URL(req.url);
  const kind = z.enum(["program", "curriculum", "target"]).safeParse(u.searchParams.get("kind"));
  const id = z.string().uuid().safeParse(u.searchParams.get("id"));
  if (!kind.success || !id.success) return Response.json({ error: "삭제할 항목을 확인해 주세요." }, { status: 400 });
  const { error } = await db.from(TABLE[kind.data]).delete().eq("id", id.data).eq("tenant_id", tenantId);
  if (error) return fail(error);
  return Response.json({ ok: true });
}

function fail(e: { code?: string; message: string }) {
  if (e.code === "23505") return Response.json({ error: "이미 등록된 항목입니다." }, { status: 409 });
  if (e.code === "23503") return Response.json({ error: "연결할 학교·프로그램·성취기준을 찾지 못했습니다." }, { status: 400 });
  if (e.code === "42501") return Response.json({ error: "이 학원의 관리자만 수정할 수 있습니다." }, { status: 403 });
  console.error("[academy:write]", e.message);
  return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
}
