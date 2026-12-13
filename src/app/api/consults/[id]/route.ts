import { CONSULT_NOT_FOUND, consultCtx, ownConsult, CONSULT_BUCKET } from "@/lib/consultRun";
import { ConfirmBody } from "@/lib/consults";
import { supabaseAdmin } from "@/lib/supabase/server";

type Params = { params: Promise<{ id: string }> };

/** 원장이 확인·수정한 학생별 정리를 저장하고 상담을 확정한다(다시 저장하면 이 상담의 정리를 바꾼다). */
export async function PUT(req: Request, { params }: Params) {
  const c = await consultCtx(true);
  if ("res" in c) return c.res;
  const { s } = c;
  const consult = await ownConsult(s, (await params).id);
  if (!consult) return CONSULT_NOT_FOUND();
  const p = ConfirmBody.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "입력값을 확인해 주세요." }, { status: 400 });

  // 학생은 반드시 이 학원 명단에 있어야 한다(FK 는 다른 학원 학생도 통과시킨다)
  const ids = [...new Set(p.data.notes.map((n) => n.student_id))];
  const { data: own } = await s.db.from("students").select("id").eq("tenant_id", s.tenantId).in("id", ids);
  if ((own?.length ?? 0) !== ids.length) return Response.json({ error: "학생을 다시 골라 주세요." }, { status: 400 });

  const { data: old } = await s.db.from("consult_notes").select("id").eq("consult_id", consult.id);
  // 새 정리를 먼저 넣고 예전 것을 지운다(중간에 실패해도 기록이 사라지지 않게)
  const ins = await s.db.from("consult_notes").insert(p.data.notes.map((n) => ({ ...n, consult_id: consult.id, tenant_id: s.tenantId })));
  if (ins.error) {
    console.error("[consults:confirm]", ins.error.message);
    return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
  if (old?.length) await s.db.from("consult_notes").delete().in("id", old.map((o) => o.id));
  await s.db.from("consults").update({ status: "confirmed" }).eq("id", consult.id);
  return Response.json({ ok: true });
}

/** 상담 삭제(학생별 정리와 녹음 원본까지) */
export async function DELETE(_: Request, { params }: Params) {
  const c = await consultCtx(true);
  if ("res" in c) return c.res;
  const { s } = c;
  const consult = await ownConsult(s, (await params).id);
  if (!consult) return CONSULT_NOT_FOUND();
  if (consult.audio_path) {
    const rm = await supabaseAdmin().storage.from(CONSULT_BUCKET).remove([consult.audio_path]);
    if (rm.error) console.error("[consults:delete:audio]", rm.error.message);
  }
  const { error } = await s.db.from("consults").delete().eq("id", consult.id);
  if (error) {
    console.error("[consults:delete]", error.message);
    return Response.json({ error: "삭제하지 못했습니다." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
