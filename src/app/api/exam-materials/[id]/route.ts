import { z } from "zod";
import { EXAM_BUCKET, ownMaterial } from "@/lib/examStore";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, supabaseAdmin, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";

type Params = { params: Promise<{ id: string }> };

async function ctx(params: Params["params"]) {
  if (!SUPABASE_ENABLED) return { res: Response.json({ error: "DB가 연결되지 않았습니다." }, { status: 400 }) };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  if (s.role === "editor") return { res: Response.json({ error: "학원 관리자만 할 수 있습니다." }, { status: 403 }) };
  const id = z.string().uuid().safeParse((await params).id);
  const st = s as TenantSession & { tenantId: string };
  const m = id.success ? await ownMaterial(st, id.data) : null;
  if (!m) return { res: Response.json({ error: "시험 자료를 찾지 못했습니다." }, { status: 404 }) };
  return { s: st, m };
}

/** 학원이 분석 결과를 시험지와 대조해 확인했다고 표시한다. 확인된 분석만 글의 근거로 쓴다. */
export async function PATCH(req: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const p = z.object({ verify: z.boolean() }).safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "요청을 확인해 주세요." }, { status: 400 });
  const admin = supabaseAdmin();
  const { data: run } = await admin
    .from("exam_analysis_runs")
    .select("id, exam_analysis_results(id)")
    .eq("exam_material_id", c.m.id)
    .eq("status", "done")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const resultId = (run?.exam_analysis_results as { id: string }[] | undefined)?.[0]?.id;
  if (!resultId) return Response.json({ error: "먼저 분석을 실행해 주세요." }, { status: 409 });
  const now = new Date().toISOString();
  const [r1, r2, r3] = await Promise.all([
    admin.from("exam_analysis_results").update(p.data.verify ? { evidence_status: "VERIFIED", verified_by: c.s.user.id, verified_at: now } : { evidence_status: "PARTIAL", verified_by: null, verified_at: null }).eq("id", resultId),
    admin.from("exam_questions").update({ analysis_status: p.data.verify ? "verified" : "ai_tagged" }).eq("exam_material_id", c.m.id),
    admin.from("exam_materials").update({ verified_at: p.data.verify ? now : null, verified_by: p.data.verify ? c.s.user.id : null }).eq("id", c.m.id),
  ]);
  const err = r1.error ?? r2.error ?? r3.error;
  if (err) {
    console.error("[exam:verify]", err.message);
    return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
  return Response.json({ ok: true, evidence_status: p.data.verify ? "VERIFIED" : "PARTIAL" });
}

/** 삭제 요청: 원본 파일과 문항·분석 결과를 함께 지운다 */
export async function DELETE(_: Request, { params }: Params) {
  const c = await ctx(params);
  if ("res" in c) return c.res;
  const { error } = await c.s.db.from("exam_materials").delete().eq("id", c.m.id);
  if (error) {
    console.error("[exam:delete]", error.message);
    return Response.json({ error: "삭제하지 못했습니다." }, { status: 500 });
  }
  if (c.m.storage_path) {
    const rm = await supabaseAdmin().storage.from(EXAM_BUCKET).remove([c.m.storage_path]);
    if (rm.error) console.error("[exam:delete-file]", rm.error.message);
  }
  return Response.json({ ok: true });
}
