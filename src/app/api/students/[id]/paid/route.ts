import { z } from "zod";
import { tenantCtx } from "@/lib/tenantRoute";
import { kstToday } from "@/lib/tuitionNotice";

type Params = { params: Promise<{ id: string }> };
const NOT_FOUND = () => Response.json({ error: "학생을 찾지 못했습니다." }, { status: 404 });

async function ctx(params: Params["params"]) {
  const c = await tenantCtx(true);
  if ("res" in c) return c;
  const id = z.string().uuid().safeParse((await params).id);
  if (!id.success) return { res: NOT_FOUND() };
  const { data } = await c.s.db.from("students").select("id").eq("id", id.data).eq("tenant_id", c.s.tenantId).maybeSingle();
  if (!data) return { res: NOT_FOUND() };
  return { s: c.s, id: id.data, period: kstToday().period };
}

/** 이번 달 납부 완료 표시(이 달에는 안내 문자를 보내지 않는다) */
export async function POST(_: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const { error } = await c.s.db.from("tuition_payments").insert({ tenant_id: c.s.tenantId, student_id: c.id, period: c.period });
  if (error && error.code !== "23505") {
    console.error("[students:paid]", error.message);
    return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
  return Response.json({ ok: true, period: c.period });
}

/** 잘못 누른 납부 완료 되돌리기 */
export async function DELETE(_: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const { error } = await c.s.db.from("tuition_payments").delete().eq("student_id", c.id).eq("period", c.period);
  if (error) {
    console.error("[students:unpaid]", error.message);
    return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
  return Response.json({ ok: true, period: c.period });
}
