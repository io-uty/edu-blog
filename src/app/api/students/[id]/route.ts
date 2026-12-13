import { z } from "zod";
import { firstIssue, STUDENT_COLUMNS, StudentPatch } from "@/lib/students";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";

type Params = { params: Promise<{ id: string }> };
const NOT_FOUND = () => Response.json({ error: "학생을 찾지 못했습니다." }, { status: 404 });

async function ctx(params: Params["params"]) {
  if (!SUPABASE_ENABLED) return { res: Response.json({ error: "DB가 연결되지 않았습니다." }, { status: 400 }) };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  if (s.role === "editor") return { res: Response.json({ error: "학원 관리자만 할 수 있습니다." }, { status: 403 }) };
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return { res: NOT_FOUND() };
  return { s: s as TenantSession & { tenantId: string }, id: id.data };
}

/** 학생 정보 수정: 보낸 칸만 바꾼다 */
export async function PATCH(req: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const p = StudentPatch.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: firstIssue(p.error) }, { status: 400 });
  const { data, error } = await c.s.db
    .from("students")
    .update({ ...p.data, updated_at: new Date().toISOString() })
    .eq("id", c.id)
    .eq("tenant_id", c.s.tenantId)
    .select(STUDENT_COLUMNS)
    .maybeSingle();
  if (error) {
    console.error("[students:update]", error.message);
    if (error.code === "23503") return Response.json({ error: "학교를 다시 골라 주세요." }, { status: 400 });
    return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
  if (!data) return NOT_FOUND();
  return Response.json({ ok: true, student: data });
}

/** 학생 삭제 */
export async function DELETE(_: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const { data, error } = await c.s.db.from("students").delete().eq("id", c.id).eq("tenant_id", c.s.tenantId).select("id");
  if (error) {
    console.error("[students:delete]", error.message);
    return Response.json({ error: "삭제하지 못했습니다." }, { status: 500 });
  }
  if (!data?.length) return NOT_FOUND();
  return Response.json({ ok: true });
}
