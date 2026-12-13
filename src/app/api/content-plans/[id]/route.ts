import { z } from "zod";
import { PlanOutSchema } from "@/lib/contentPlan";
import { requireFeature } from "@/lib/entitlements";
import { kstToday } from "@/lib/recommendData";
import { withinYear } from "@/lib/season";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, UNAUTHORIZED } from "@/lib/supabase/server";

type Params = { params: Promise<{ id: string }> };
const Id = z.string().uuid();

async function ctx(params: Params["params"]) {
  if (!SUPABASE_ENABLED) return { res: Response.json({ error: "DB가 연결되지 않았습니다." }, { status: 400 }) };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  const id = Id.safeParse((await params).id);
  if (!id.success) return { res: Response.json({ error: "기획안을 찾지 못했습니다." }, { status: 404 }) };
  return { s, id: id.data };
}

export async function GET(_: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const { data, error } = await c.s.db.from("content_plans").select("id, status, content_outline, evidence_status, planning_reason, project_id, created_at, recommended_title, planned_date").eq("id", c.id).maybeSingle();
  if (error || !data) return Response.json({ error: "기획안을 찾지 못했습니다." }, { status: 404 });
  return Response.json(data);
}

/** 사용자가 고친 기획안 저장(+ 승인). 근거 스냅숏은 바꾸지 않는다. { plannedDate } 만 보내면 발행 예정일만 바꾼다(월간 계획). */
export async function PATCH(req: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const body = await req.json().catch(() => null);
  if (body && typeof body === "object" && "plannedDate" in body && !("out" in body)) {
    const gate = await requireFeature(c.s, "monthly_calendar");
    if (gate) return gate;
    const d = (body as { plannedDate: unknown }).plannedDate;
    if (d !== null && (typeof d !== "string" || !withinYear(d, kstToday()))) return Response.json({ error: "날짜는 오늘부터 1년 안에서 골라 주세요." }, { status: 400 });
    const { data, error } = await c.s.db.from("content_plans").update({ planned_date: d, updated_at: new Date().toISOString() }).eq("id", c.id).select("id").maybeSingle();
    if (error || !data) return Response.json({ error: "예정일을 바꾸지 못했습니다." }, { status: error ? 500 : 404 });
    return Response.json({ ok: true, plannedDate: d });
  }
  const p = z.object({ out: PlanOutSchema, approve: z.boolean().optional() }).safeParse(body);
  if (!p.success) return Response.json({ error: "기획안 형식을 확인해 주세요(소주제 3~5개)." }, { status: 400 });
  const { data: cur, error: e1 } = await c.s.db.from("content_plans").select("status, content_outline").eq("id", c.id).maybeSingle();
  if (e1 || !cur) return Response.json({ error: "기획안을 찾지 못했습니다." }, { status: 404 });
  if (cur.status === "used") return Response.json({ error: "이미 글을 만든 기획안입니다." }, { status: 409 });
  const out = p.data.out;
  const { error } = await c.s.db
    .from("content_plans")
    .update({
      content_outline: { ...(cur.content_outline as object), out },
      recommended_title: out.plan.recommended_title,
      recommended_keywords: [out.analysis.main_keyword, ...out.analysis.sub_keywords],
      target_audience: out.analysis.target_reader,
      status: p.data.approve ? "approved" : cur.status,
      updated_at: new Date().toISOString(),
    })
    .eq("id", c.id);
  if (error) {
    console.error("[plan:patch]", error.message);
    return Response.json({ error: "기획안을 저장하지 못했습니다." }, { status: 500 });
  }
  return Response.json({ ok: true, status: p.data.approve ? "approved" : cur.status });
}
