import { z } from "zod";
import { tenantCtx } from "@/lib/tenantRoute";
import { DEFAULT_TEMPLATE } from "@/lib/tuitionNotice";

/** 학원 문구 설정. 저장한 적이 없으면 기본 문구(saved=false: 자동 발송 대상 아님) */
export async function GET() {
  const c = await tenantCtx();
  if ("res" in c) return c.res;
  const { db, tenantId } = c.s;
  const [set, tenant] = await Promise.all([
    db.from("tenant_sms_settings").select("template, bank_text, updated_at").eq("tenant_id", tenantId).maybeSingle(),
    db.from("tenants").select("name").eq("id", tenantId).single(),
  ]);
  if (set.error) {
    console.error("[sms:settings]", set.error.message);
    return Response.json({ error: "문자 설정을 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json({
    template: set.data?.template ?? DEFAULT_TEMPLATE,
    bank_text: set.data?.bank_text ?? "",
    saved: !!set.data,
    academy: tenant.data?.name ?? "",
  });
}

const Body = z.object({
  template: z.string().trim().min(1, "문구를 적어 주세요.").max(600, "문구는 600자까지 적을 수 있습니다."),
  bank_text: z.string().trim().max(200, "계좌 안내는 200자까지 적을 수 있습니다.").nullish().transform((v) => v || null),
});

export async function PUT(req: Request) {
  const c = await tenantCtx(true);
  if ("res" in c) return c.res;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "입력값을 확인해 주세요." }, { status: 400 });
  const { error } = await c.s.db
    .from("tenant_sms_settings")
    .upsert({ tenant_id: c.s.tenantId, ...p.data, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
  if (error) {
    console.error("[sms:settings:save]", error.message);
    return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
