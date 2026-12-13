import { z } from "zod";
import { firstIssue, STUDENT_COLUMNS as COLUMNS, StudentInput } from "@/lib/students";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";

async function ctx() {
  if (!SUPABASE_ENABLED) return { res: Response.json({ error: "학생 명단은 로그인(DB 연결) 상태에서만 쓸 수 있습니다." }, { status: 400 }) };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  return { s: s as TenantSession & { tenantId: string } };
}

/** 이 학원의 학생 명단 */
export async function GET() {
  const c = await ctx();
  if ("res" in c) return c.res;
  const { data, error } = await c.s.db.from("students").select(COLUMNS).eq("tenant_id", c.s.tenantId).order("name");
  if (error) {
    console.error("[students:list]", error.message);
    return Response.json({ error: "학생 명단을 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json({ students: data });
}

/** 학생 추가: 한 명이든 붙여 넣은 여러 명이든 { students: [...] } 로 받는다 */
export async function POST(req: Request) {
  const c = await ctx();
  if ("res" in c) return c.res;
  const { s } = c;
  if (s.role === "editor") return Response.json({ error: "학생 명단은 학원 관리자만 바꿀 수 있습니다." }, { status: 403 });
  const body = z.object({ students: z.array(z.unknown()).min(1).max(500) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "추가할 학생을 확인해 주세요. (한 번에 500명까지)" }, { status: 400 });
  const rows: StudentInput[] = [];
  for (const [i, raw] of body.data.students.entries()) {
    const r = StudentInput.safeParse(raw);
    if (!r.success) return Response.json({ error: body.data.students.length > 1 ? `${i + 1}번째 학생: ${firstIssue(r.error)}` : firstIssue(r.error) }, { status: 400 });
    rows.push(r.data);
  }
  const { data, error } = await s.db
    .from("students")
    .insert(rows.map((r) => ({ ...r, tenant_id: s.tenantId })))
    .select(COLUMNS);
  if (error) {
    console.error("[students:insert]", error.message);
    if (error.code === "42501") return Response.json({ error: "학원 관리자만 등록할 수 있습니다." }, { status: 403 });
    if (error.code === "23503") return Response.json({ error: "학교를 다시 골라 주세요." }, { status: 400 });
    return Response.json({ error: "학생을 등록하지 못했습니다." }, { status: 500 });
  }
  return Response.json({ ok: true, students: data });
}
