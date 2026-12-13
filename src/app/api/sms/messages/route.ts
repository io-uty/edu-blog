import { tenantCtx } from "@/lib/tenantRoute";
import { kstToday } from "@/lib/tuitionNotice";

/** 한 달(기본: 이번 달)의 발송 기록과 납부 표시 */
export async function GET(req: Request) {
  const c = await tenantCtx();
  if ("res" in c) return c.res;
  const q = new URL(req.url).searchParams.get("period");
  const period = q && /^\d{4}-(0[1-9]|1[0-2])$/.test(q) ? q : kstToday().period;
  const { db, tenantId } = c.s;
  const [msgs, paid] = await Promise.all([
    db.from("sms_messages").select("id, student_id, phone, body, status, error, sent_at, created_at").eq("tenant_id", tenantId).eq("period", period).order("created_at", { ascending: false }).limit(2000),
    db.from("tuition_payments").select("student_id, paid_at").eq("tenant_id", tenantId).eq("period", period),
  ]);
  if (msgs.error || paid.error) {
    console.error("[sms:messages]", (msgs.error ?? paid.error)?.message);
    return Response.json({ error: "발송 기록을 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json({ period, messages: msgs.data, paid: paid.data });
}
