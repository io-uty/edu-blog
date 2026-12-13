import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { getSettings } from "./appSettings";
import { notifySubscription } from "./mail";
import { paymentConfig, type PayMode } from "./payments";
import { supabaseAdmin } from "./supabase/server";

// 토스페이먼츠 자동결제(빌링). 흐름
//   1) 서버가 결제 요청(billing_intents: 요금제·동의 내용)을 만든다
//   2) 브라우저가 토스 결제창에서 카드를 등록한다(카드번호·CVC 는 토스에만 입력, 우리 서버로 오지 않음)
//   3) 돌아온 authKey 로 서버가 빌링키를 발급받아 암호화해 저장한다
//   4) 결제는 서버가 빌링키로 승인 요청하고, 응답 금액·주문번호가 맞을 때만 구독을 활성화한다
// 테스트/실결제 분리: 키 접두사(test_/live_)로 모드를 정하고, 결제 수단·구독·결제 기록에 모드를 저장한다.
// 다른 모드의 구독은 결제하지 않는다. live 키는 운영 빌드(NODE_ENV=production)에서만 쓴다.

const API = process.env.NODE_ENV !== "production" && process.env.TOSS_API_BASE ? process.env.TOSS_API_BASE : "https://api.tosspayments.com";

/** 빌링키 암호화 키(32바이트). 없으면 카드 등록을 열지 않는다(평문 저장 금지). */
function encKey(): Buffer | null {
  const raw = (process.env.BILLING_KEY_SECRET ?? "").trim();
  if (raw.length < 32) return null;
  return createHash("sha256").update(raw).digest();
}

export function billingConfig(): { mode: PayMode; clientKey: string } | null {
  const cfg = paymentConfig();
  if (!cfg || !encKey()) return null;
  return { mode: cfg.mode, clientKey: cfg.clientKey };
}

export function encrypt(plain: string): string {
  const key = encKey();
  if (!key) throw new Error("BILLING_KEY_SECRET 이 없습니다.");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), enc.toString("base64")].join(".");
}

export function decrypt(packed: string): string {
  const key = encKey();
  if (!key) throw new Error("BILLING_KEY_SECRET 이 없습니다.");
  const [v, iv, tag, data] = packed.split(".");
  if (v !== "v1") throw new Error("알 수 없는 암호화 형식");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}

const auth = () => "Basic " + Buffer.from(`${(process.env.TOSS_SECRET_KEY ?? "").trim()}:`).toString("base64");

async function toss(path: string, init: { method?: string; body?: unknown; idempotencyKey?: string } = {}) {
  try {
    const res = await fetch(API + path, {
      method: init.method ?? (init.body ? "POST" : "GET"),
      headers: {
        Authorization: auth(),
        "Content-Type": "application/json",
        ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}),
      },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: { code: "NETWORK" } as Record<string, unknown> };
  }
}

/** 고객 키: 계정마다 무작위 값 하나(이메일·아이디 같은 추측 가능한 값을 쓰지 않는다) */
export async function customerKeyFor(userId: string): Promise<string> {
  const admin = supabaseAdmin();
  await admin.from("billing_customers").upsert({ user_id: userId }, { onConflict: "user_id", ignoreDuplicates: true });
  const { data, error } = await admin.from("billing_customers").select("customer_key").eq("user_id", userId).single();
  if (error) throw error;
  return data.customer_key;
}

export async function issueBillingKey(authKey: string, customerKey: string) {
  const r = await toss("/v1/billing/authorizations/issue", { body: { authKey, customerKey } });
  if (!r.ok || typeof r.body.billingKey !== "string" || r.body.customerKey !== customerKey) {
    console.error("[billing:issue]", r.status, r.body.code);
    return null;
  }
  const card = (r.body.card ?? {}) as { cardType?: string; number?: string };
  return {
    billingKey: r.body.billingKey,
    cardCompany: (r.body.cardCompany as string) ?? null,
    cardNumberMasked: (r.body.cardNumber as string) ?? card.number ?? null,
    cardType: card.cardType ?? null,
  };
}

const FRIENDLY: Record<string, string> = {
  REJECT_CARD_COMPANY: "카드사에서 결제를 거절했습니다. 다른 카드를 등록해 주세요.",
  NOT_ENOUGH_BALANCE: "카드 잔액(한도)이 부족합니다.",
  EXCEED_MAX_DAILY_PAYMENT_COUNT: "카드 일일 결제 횟수를 넘었습니다.",
  INVALID_CARD_EXPIRATION: "카드 유효기간이 지났습니다. 카드를 다시 등록해 주세요.",
  INVALID_STOPPED_CARD: "정지된 카드입니다. 다른 카드를 등록해 주세요.",
  NOT_REGISTERED_BUSINESS: "결제 설정 문제로 결제하지 못했습니다. 고객센터로 문의해 주세요.",
  UNAUTHORIZED_KEY: "결제 설정 문제로 결제하지 못했습니다. 고객센터로 문의해 주세요.",
};

export type ChargeResult =
  | { ok: true; paymentKey: string; raw: Record<string, unknown> }
  | { ok: false; unknown: boolean; code: string; message: string };

/** 빌링키 결제. 같은 주문번호는 토스가 한 번만 승인한다(Idempotency-Key). */
async function charge(billingKey: string, o: { customerKey: string; amount: number; orderId: string; orderName: string; email?: string | null }): Promise<ChargeResult> {
  const r = await toss(`/v1/billing/${encodeURIComponent(billingKey)}`, {
    body: { customerKey: o.customerKey, amount: o.amount, orderId: o.orderId, orderName: o.orderName, customerEmail: o.email ?? undefined },
    idempotencyKey: o.orderId,
  });
  if (!r.ok) {
    const code = String(r.body.code ?? r.status);
    const unknown = r.status === 0 || r.status >= 500 || code === "PROVIDER_ERROR" || code === "IDEMPOTENT_REQUEST_PROCESSING";
    console.error("[billing:charge]", r.status, code);
    return { ok: false, unknown, code, message: unknown ? "결제 결과를 확인하는 중입니다. 잠시 뒤 다시 확인해 주세요." : (FRIENDLY[code] ?? "결제하지 못했습니다. 카드를 확인해 주세요.") };
  }
  return verified(r.body, o.orderId, o.amount);
}

function verified(b: Record<string, unknown>, orderId: string, amount: number): ChargeResult {
  if (b.status !== "DONE" || b.orderId !== orderId || Number(b.totalAmount) !== amount || typeof b.paymentKey !== "string") {
    console.error("[billing] 응답 불일치", b.status, b.orderId, b.totalAmount);
    return { ok: false, unknown: false, code: "MISMATCH", message: "결제 내용이 주문과 달라 반영하지 않았습니다." };
  }
  const receipt = (b.receipt ?? {}) as { url?: string };
  // 저장은 필요한 최소 정보만(카드번호 등 저장 안 함)
  return { ok: true, paymentKey: b.paymentKey, raw: { method: b.method ?? null, approvedAt: b.approvedAt ?? null, receiptUrl: receipt.url ?? null, totalAmount: b.totalAmount } };
}

/** 토스에서 결제 상태를 직접 조회(웹훅·결과 불명 결제 확인용). 우리가 받은 값은 믿지 않는다. */
export async function fetchPayment(by: { paymentKey?: string; orderId?: string }) {
  const r = await toss(by.paymentKey ? `/v1/payments/${encodeURIComponent(by.paymentKey)}` : `/v1/payments/orders/${encodeURIComponent(by.orderId!)}`);
  return r.ok ? r.body : null;
}

const day = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");

type SubRow = {
  id: string;
  tenant_id: string;
  plan_id: string;
  status: string;
  price: number | null;
  mode: PayMode | null;
  expires_at: string | null;
  retry_count: number;
  billing_method_id: string | null;
  next_plan: { plan_id: string; price: number } | null;
};

/**
 * 구독 결제 1회: 주문 기록 → 토스 승인 → 구독 반영(DB 함수, 같은 주문은 한 번만).
 * auto=true(정기 갱신·체험 후 확정분): 실패하면 미납으로 바꾸고 재시도 일정을 잡는다.
 * auto=false(사용자가 지금 결제): 실패해도 구독 상태는 그대로 두고 오류만 돌려준다.
 */
export async function chargeSubscription(subId: string, auto: boolean): Promise<{ ok: true } | { ok: false; pending?: boolean; code: string; message: string }> {
  const admin = supabaseAdmin();
  const { data: sub } = await admin.from("subscriptions").select("id, tenant_id, plan_id, status, price, mode, expires_at, retry_count, billing_method_id, next_plan").eq("id", subId).single<SubRow>();
  if (!sub) return { ok: false, code: "NOT_FOUND", message: "구독을 찾지 못했습니다." };
  const cfg = billingConfig();
  if (!cfg) return { ok: false, code: "NOT_CONFIGURED", message: "결제 준비 중입니다." };
  if (sub.mode !== cfg.mode) return { ok: false, code: "MODE_MISMATCH", message: "테스트 결제로 만든 구독은 실결제로 이어서 결제할 수 없습니다." };

  const planId = sub.next_plan?.plan_id ?? sub.plan_id;
  const amount = sub.next_plan?.price ?? sub.price;
  if (!amount || amount <= 0) return { ok: false, code: "NO_PRICE", message: "결제 금액이 정해지지 않았습니다. 고객센터로 문의해 주세요." };
  const { data: method } = await admin.from("billing_methods").select("id, user_id, billing_key_enc").eq("id", sub.billing_method_id ?? "").is("revoked_at", null).eq("mode", sub.mode).maybeSingle();
  if (!method) return { ok: false, code: "NO_CARD", message: "등록된 카드가 없습니다. 카드를 등록해 주세요." };
  const { data: plan } = await admin.from("plans").select("name").eq("id", planId).single();

  const renewal = sub.status === "active" || sub.status === "past_due";
  const orderId = `sub_${sub.id.replace(/-/g, "")}_${day(renewal && sub.expires_at ? sub.expires_at : new Date().toISOString())}_${sub.retry_count}${auto ? "" : "m" + Date.now().toString(36)}`.slice(0, 64);
  const { error: insErr } = await admin.from("payments").insert({
    tenant_id: sub.tenant_id,
    plan_id: planId,
    provider: "toss",
    mode: sub.mode,
    order_id: orderId,
    amount,
    status: "pending",
    subscription_id: sub.id,
    kind: renewal ? "renewal" : "subscription",
    customer_ref: method.user_id,
  });
  if (insErr && insErr.code !== "23505") {
    console.error("[billing:order]", insErr.message);
    return { ok: false, code: "ORDER", message: "주문을 만들지 못했습니다." };
  }
  if (insErr) {
    // 같은 주문을 이미 처리한 적이 있다(작업 중복 실행): 저장된 결과를 따른다
    const { data: prev } = await admin.from("payments").select("status").eq("order_id", orderId).single();
    if (prev?.status === "paid") return { ok: true };
    if (prev?.status !== "pending") return { ok: false, code: "ALREADY_FAILED", message: "이미 실패한 결제입니다." };
  }

  const [{ customer_key }, email] = await Promise.all([
    admin.from("billing_customers").select("customer_key").eq("user_id", method.user_id).single().then((r) => r.data ?? { customer_key: "" }),
    admin.auth.admin.getUserById(method.user_id).then((r) => r.data.user?.email ?? null),
  ]);
  const r = await charge(decrypt(method.billing_key_enc), { customerKey: customer_key, amount, orderId, orderName: `뚝딱 ${plan?.name ?? planId} 구독`, email });

  if (r.ok) {
    const { error } = await admin.rpc("apply_subscription_payment", { p_order: orderId, p_payment_key: r.paymentKey, p_raw: r.raw });
    if (error) {
      // 결제는 됐다: 주문은 pending 으로 남아 다음 작업(reconcile)이 다시 반영한다
      console.error("[billing:apply]", error.message);
      return { ok: false, pending: true, code: "APPLY", message: "결제는 완료됐고 구독 반영이 지연되고 있습니다. 잠시 뒤 새로고침해 주세요." };
    }
    await notifySubscription(sub.id, "paid", orderId, { amount, receiptUrl: r.raw.receiptUrl as string | null });
    return { ok: true };
  }
  if (r.unknown) return { ok: false, pending: true, code: r.code, message: r.message };

  await admin.from("payments").update({ status: "failed", failure_code: r.code, failure_message: r.message, updated_at: new Date().toISOString() }).eq("order_id", orderId);
  if (auto) {
    const { retry_days } = (await getSettings()).billing_policy;
    const next = retry_days[sub.retry_count];
    const retryAt = next == null ? null : new Date(Date.now() + next * 86_400_000).toISOString();
    await admin
      .from("subscriptions")
      .update(
        next == null
          ? { status: "expired", next_attempt_at: null, updated_at: new Date().toISOString() } // 재시도 끝
          : { status: "past_due", retry_count: sub.retry_count + 1, next_attempt_at: retryAt, updated_at: new Date().toISOString() },
      )
      .eq("id", sub.id);
    await notifySubscription(sub.id, "payment_failed", orderId, { amount, retryAt, reason: r.message });
  }
  return { ok: false, code: r.code, message: r.message };
}

/** 결과를 모르는 채 남은 구독 결제(네트워크 오류 등)를 토스에 조회해 정리한다 */
export async function reconcilePending(): Promise<number> {
  const admin = supabaseAdmin();
  const { data } = await admin
    .from("payments")
    .select("order_id, amount, subscription_id")
    .eq("provider", "toss")
    .eq("status", "pending")
    .not("subscription_id", "is", null)
    .lt("created_at", new Date(Date.now() - 10 * 60_000).toISOString())
    .limit(50);
  let n = 0;
  for (const p of data ?? []) {
    const b = await fetchPayment({ orderId: p.order_id });
    if (!b) continue;
    if (b.status === "DONE") {
      const v = verified(b, p.order_id, p.amount);
      if (v.ok && !(await admin.rpc("apply_subscription_payment", { p_order: p.order_id, p_payment_key: v.paymentKey, p_raw: v.raw })).error) {
        n++;
        await notifySubscription(p.subscription_id!, "paid", p.order_id, { amount: p.amount, receiptUrl: v.raw.receiptUrl as string | null });
      }
    } else if (["ABORTED", "EXPIRED", "CANCELED"].includes(String(b.status))) {
      await admin.from("payments").update({ status: "failed", failure_code: String(b.status), updated_at: new Date().toISOString() }).eq("order_id", p.order_id).eq("status", "pending");
      n++;
    }
  }
  return n;
}
