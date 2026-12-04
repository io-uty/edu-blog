import { createHash } from "node:crypto";
import { fetchPayment } from "@/lib/billing";
import { securityEvent, supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * 토스페이먼츠 웹훅(PAYMENT_STATUS_CHANGED). 본문은 믿지 않는다:
 * paymentKey 로 토스 API 를 직접 조회해 확인된 상태만 반영한다(위조 요청은 조회에서 걸러짐). 같은 알림은 한 번만 처리.
 * 결제 승인 자체는 서버의 승인 요청 경로에서만 일어난다. 여기서는 취소·환불 같은 이후 변경을 기록한다.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  let body: { eventType?: string; data?: { paymentKey?: string; orderId?: string } };
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ ok: false }, { status: 400 });
  }
  const key = body.data?.paymentKey;
  if (!key || typeof key !== "string" || key.length > 200) return Response.json({ ok: true });
  const admin = supabaseAdmin();
  const id = "toss:" + createHash("sha256").update(raw).digest("hex");
  const { error: dup } = await admin.from("webhook_events").insert({ id, provider: "toss", event_type: body.eventType ?? null, payload: { paymentKey: key, orderId: body.data?.orderId ?? null } });
  if (dup?.code === "23505") return Response.json({ ok: true, duplicate: true });

  const p = await fetchPayment({ paymentKey: key });
  if (!p || typeof p.orderId !== "string") {
    await securityEvent("webhook_rejected", req, null, { reason: "payment_not_found" });
    return Response.json({ ok: true });
  }
  const { data: pay } = await admin.from("payments").select("order_id, amount, status").eq("order_id", p.orderId).maybeSingle();
  if (!pay) return Response.json({ ok: true });
  const status = String(p.status);
  const canceled = Number((p as { cancels?: { cancelAmount?: number }[] }).cancels?.reduce((a, c) => a + Number(c.cancelAmount ?? 0), 0) ?? 0);
  if (status === "CANCELED" || status === "PARTIAL_CANCELED") {
    await admin
      .from("payments")
      .update({ status: status === "CANCELED" ? "canceled" : "partial_canceled", canceled_amount: canceled, updated_at: new Date().toISOString() })
      .eq("order_id", pay.order_id);
  }
  return Response.json({ ok: true });
}
