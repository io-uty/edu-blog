import { z } from "zod";
import { requireFeature } from "@/lib/entitlements";
import { deliverTuitionNotice, SMS_READY } from "@/lib/sms";
import { formatPhone } from "@/lib/students";
import { tenantCtx } from "@/lib/tenantRoute";
import { DEFAULT_TEMPLATE, kstToday, noticeBlock, noticeBody, smsBytes, smsType } from "@/lib/tuitionNotice";

export const maxDuration = 120;

const Body = z.object({ student_ids: z.array(z.string().uuid()).min(1).max(100), preview: z.boolean().default(false) });

/** 선택한 학생에게 이번 달 안내 문자. preview=true 면 보내지 않고 실제 들어갈 문자만 돌려준다 */
export async function POST(req: Request) {
  const c = await tenantCtx(true);
  if ("res" in c) return c.res;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "보낼 학생을 골라 주세요. (한 번에 100명까지)" }, { status: 400 });
  if (!p.data.preview) {
    const gate = await requireFeature(c.s, "student_crm");
    if (gate) return gate;
    if (!SMS_READY) return Response.json({ error: "문자 발송 준비 중입니다. 준비가 끝나면 이 화면에서 바로 보낼 수 있어요." }, { status: 503 });
  }
  const { db, tenantId, user } = c.s;
  const { period } = kstToday();
  const ids = p.data.student_ids;
  const [set, tenant, students, paid, sent] = await Promise.all([
    db.from("tenant_sms_settings").select("template, bank_text").eq("tenant_id", tenantId).maybeSingle(),
    db.from("tenants").select("name").eq("id", tenantId).single(),
    db.from("students").select("id, name, parent_name, parent_phone, tuition_amount, billing_day, sms_enabled, status").eq("tenant_id", tenantId).in("id", ids),
    db.from("tuition_payments").select("student_id").eq("tenant_id", tenantId).eq("period", period).in("student_id", ids),
    db.from("sms_messages").select("student_id").eq("tenant_id", tenantId).eq("period", period).in("status", ["sent", "queued"]).in("student_id", ids),
  ]);
  if (students.error) {
    console.error("[sms:send]", students.error.message);
    return Response.json({ error: "학생 명단을 불러오지 못했습니다." }, { status: 500 });
  }
  const paidIds = new Set((paid.data ?? []).map((x) => x.student_id));
  const sentIds = new Set((sent.data ?? []).map((x) => x.student_id));
  const items = students.data.map((s) => {
    const body = noticeBody(set.data?.template ?? DEFAULT_TEMPLATE, set.data?.bank_text ?? null, tenant.data?.name ?? "", s, period);
    const skip = noticeBlock(s) ?? (paidIds.has(s.id) ? "이번 달 납부 완료" : sentIds.has(s.id) ? "이번 달 이미 보냈습니다" : null);
    return { student_id: s.id, name: s.name, phone: formatPhone(s.parent_phone), body, bytes: smsBytes(body), type: smsType(body), skip, to: s.parent_phone };
  });
  if (p.data.preview) return Response.json({ period, items: items.map((i) => ({ ...i, to: undefined })) });

  const results = [];
  for (const i of items) {
    const r = i.skip ? { status: "skipped" as const, error: i.skip } : await deliverTuitionNotice({ tenantId, userId: user.id, period }, { id: i.student_id, parent_phone: i.to! }, i.body);
    results.push({ student_id: i.student_id, name: i.name, ...r });
  }
  return Response.json({ period, results });
}
