import { z } from "zod";
import { getSettings, missingForSale } from "@/lib/appSettings";
import { billingConfig, chargeSubscription, customerKeyFor, encrypt, issueBillingKey } from "@/lib/billing";
import { getEntitlement } from "@/lib/entitlements";
import { allow, HOUR, tooMany } from "@/lib/rateLimit";
import { getSession, supabaseAdmin, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";
import { notifySubscription } from "@/lib/mail";
import { logEvent } from "@/lib/usage";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bad = (error: string, status = 400, code?: string) => Response.json({ error, code }, { status });
const nowIso = () => new Date().toISOString();

/** 화면에 보여 줄 구독·결제 정보. 권한·금액은 모두 서버(DB) 값이다. */
export async function GET() {
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  if (!s.tenantId) return Response.json({ entitlement: null, plans: [], payment: { available: false, test: false } });
  const admin = supabaseAdmin();
  const [ent, plans, settings, card, payments, trialUsed] = await Promise.all([
    getEntitlement(s.tenantId),
    admin.from("plans").select("id, name, price, content_limit, image_limit, entitlements, active").eq("kind", "subscription").order("sort"),
    getSettings(),
    admin.from("billing_methods").select("card_company, card_number_masked, mode, created_at").eq("user_id", s.user.id).is("revoked_at", null).order("created_at", { ascending: false }),
    admin
      .from("payments")
      .select("order_id, amount, status, mode, kind, plan_id, created_at, verified_at, failure_message, raw")
      .in("tenant_id", (await admin.rpc("account_tenants", { p_tenant: s.tenantId })).data ?? [s.tenantId])
      .order("created_at", { ascending: false })
      .limit(20),
    admin.from("account_flags").select("trial_used_at").eq("user_id", s.user.id).maybeSingle(),
  ]);
  let sub: { convert_confirmed_at: string | null; trial_ends_at: string | null; billing_method_id: string | null } | null = null;
  if (ent.subscriptionId) sub = (await admin.from("subscriptions").select("convert_confirmed_at, trial_ends_at, billing_method_id").eq("id", ent.subscriptionId).single()).data;
  const cfg = billingConfig();
  const myCard = (card.data ?? []).find((c) => c.mode === cfg?.mode) ?? null;
  return Response.json({
    entitlement: ent,
    convertConfirmedAt: sub?.convert_confirmed_at ?? null,
    trialEndsAt: sub?.trial_ends_at ?? null,
    plans: (plans.data ?? []).filter((p) => p.active || p.id === ent.planId),
    trial: { ...settings.trial, eligible: settings.trial.enabled && !trialUsed.data?.trial_used_at && !ent.subscriptionId },
    launchDate: settings.launch_date,
    card: myCard ? { company: myCard.card_company, number: myCard.card_number_masked } : null,
    payments: (payments.data ?? []).map((p) => ({
      orderId: p.order_id,
      amount: p.amount,
      status: p.status,
      mode: p.mode,
      kind: p.kind,
      planId: p.plan_id,
      at: p.verified_at ?? p.created_at,
      failure: p.failure_message,
      receiptUrl: (p.raw as { receiptUrl?: string } | null)?.receiptUrl ?? null,
    })),
    payment: { available: !!cfg && (cfg.mode !== "live" || missingForSale(settings).length === 0), test: cfg?.mode === "test" },
    canManage: s.role === "owner",
  });
}

const Agree = z.object({ terms: z.boolean().default(false), recurring: z.boolean().default(false) }).default({ terms: false, recurring: false });
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("intent"), kind: z.enum(["trial", "subscribe", "change_card"]), planId: z.string().max(40).optional(), agree: Agree }),
  z.object({ action: z.literal("complete"), intentId: z.string().uuid(), authKey: z.string().min(1).max(300), customerKey: z.string().min(2).max(60) }),
  z.object({ action: z.literal("confirm"), planId: z.string().max(40), agree: Agree }),
  z.object({ action: z.literal("change_plan"), planId: z.string().max(40), agree: Agree }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("resume") }),
]);

type Plan = { id: string; name: string; price: number | null; content_limit: number | null; image_limit: number | null; entitlements: string[]; active: boolean; kind: string };
async function sellablePlan(id: string): Promise<Plan | null> {
  const { data } = await supabaseAdmin().from("plans").select("id, name, price, content_limit, image_limit, entitlements, active, kind").eq("id", id).maybeSingle<Plan>();
  return data && data.kind === "subscription" && data.active && data.price != null && data.price > 0 ? data : null;
}

/** 동의 기록: 무엇에·얼마에·언제 동의했는지(약관 버전 포함). 개인정보는 넣지 않는다. */
async function consentRecord(kind: string, plan: Plan | null, agree: { terms: boolean; recurring: boolean }) {
  const st = await getSettings();
  return { kind, plan: plan?.id ?? null, price: plan?.price ?? null, terms: agree.terms, recurring: agree.recurring, terms_version: st.legal.version || null, agreed_at: nowIso() };
}

/** 구독·결제 작업. 계정 소유자만(학원 편집자·관리자는 결제를 바꿀 수 없다). */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  if (!s.tenantId) return bad("학원 정보를 먼저 등록해 주세요.", 403);
  if (s.role !== "owner") return bad("구독과 결제는 학원 소유자 계정만 관리할 수 있습니다.", 403);
  if (!(await allow(`billing:${s.user.id}`, 30, HOUR))) return tooMany();
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return bad("요청을 확인해 주세요.");
  const b = p.data;
  const ss = s as TenantSession & { tenantId: string };
  try {
    switch (b.action) {
      case "intent":
        return await intent(ss, b, req);
      case "complete":
        return await complete(ss, b);
      case "confirm":
        return await confirm(ss, b);
      case "change_plan":
        return await changePlan(ss, b);
      case "cancel":
        return await cancel(ss);
      case "resume":
        return await resume(ss);
    }
  } catch (e) {
    console.error("[billing]", b.action, e);
    return bad("처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", 500);
  }
}

type S = TenantSession & { tenantId: string };

async function intent(s: S, b: { kind: "trial" | "subscribe" | "change_card"; planId?: string; agree: { terms: boolean; recurring: boolean } }, req: Request) {
  const cfg = billingConfig();
  if (!cfg) return bad("결제 준비 중입니다. 잠시 뒤 다시 시도해 주세요.", 503, "PAYMENT_UNAVAILABLE");
  if (cfg.mode === "live" && b.kind !== "change_card") {
    // 실결제는 사업자 정보·약관이 게시된 뒤에만 받는다(테스트 결제는 막지 않음)
    const missing = missingForSale(await getSettings());
    if (missing.length) {
      console.error("[billing] 판매 전 필수 설정이 비어 있음:", missing.join(", "));
      return bad("결제 준비 중입니다. 잠시 뒤 다시 시도해 주세요.", 503, "PAYMENT_UNAVAILABLE");
    }
  }
  let plan: Plan | null = null;
  if (b.kind !== "change_card") {
    plan = await sellablePlan(b.planId ?? "");
    if (!plan) return bad("지금 신청할 수 없는 요금제입니다(가격 준비 중).", 400, "PLAN_UNAVAILABLE");
    if (!b.agree.terms) return bad("이용약관과 구독·결제 안내에 동의해 주세요.");
    if (b.kind === "subscribe" && !b.agree.recurring) return bad("매월 자동결제에 동의해 주세요.");
  }
  if (b.kind === "trial") {
    const st = await getSettings();
    const [flags, ent] = await Promise.all([supabaseAdmin().from("account_flags").select("trial_used_at").eq("user_id", s.user.id).maybeSingle(), getEntitlement(s.tenantId)]);
    if (!st.trial.enabled) return bad("지금은 무료 체험을 신청할 수 없습니다.");
    if (flags.data?.trial_used_at || ent.subscriptionId) return bad("무료 체험은 계정당 한 번만 신청할 수 있습니다.", 409, "TRIAL_USED");
  }
  const { data, error } = await supabaseAdmin()
    .from("billing_intents")
    .insert({ user_id: s.user.id, tenant_id: s.tenantId, plan_id: plan?.id ?? null, kind: b.kind, mode: cfg.mode, consent: await consentRecord(b.kind, plan, b.agree) })
    .select("id")
    .single();
  if (error) throw error;
  const origin = new URL(req.url).origin;
  return Response.json({
    intentId: data.id,
    clientKey: cfg.clientKey,
    customerKey: await customerKeyFor(s.user.id),
    customerEmail: s.user.email ?? null,
    test: cfg.mode === "test",
    successUrl: `${origin}/billing/callback?intent=${data.id}`,
    failUrl: `${origin}/billing/callback?intent=${data.id}&fail=1`,
  });
}

/** 카드 등록 결과 반영: 빌링키 발급 → 저장 → (체험 시작 | 결제 | 카드 교체) */
async function complete(s: S, b: { intentId: string; authKey: string; customerKey: string }) {
  const admin = supabaseAdmin();
  const { data: it } = await admin.from("billing_intents").select("*").eq("id", b.intentId).maybeSingle();
  if (!it || it.user_id !== s.user.id || it.tenant_id !== s.tenantId) return bad("요청을 찾지 못했습니다. 처음부터 다시 진행해 주세요.", 404);
  if (it.status !== "open") return it.status === "done" ? Response.json({ ok: true, already: true }) : bad("이미 끝난 요청입니다. 처음부터 다시 진행해 주세요.", 409);
  if (Date.now() - new Date(it.created_at).getTime() > 30 * 60_000) return bad("요청 시간이 지났습니다. 처음부터 다시 진행해 주세요.", 410);
  const cfg = billingConfig();
  if (!cfg || cfg.mode !== it.mode) return bad("결제 설정이 바뀌었습니다. 처음부터 다시 진행해 주세요.", 409);
  if (b.customerKey !== (await customerKeyFor(s.user.id))) return bad("요청을 확인하지 못했습니다.", 400);

  // 같은 요청이 두 번 와도 한 번만 처리
  const { data: claimed } = await admin.from("billing_intents").update({ status: "failed", used_at: nowIso() }).eq("id", it.id).eq("status", "open").select("id");
  if (!claimed?.length) return Response.json({ ok: true, already: true });

  const issued = await issueBillingKey(b.authKey, b.customerKey);
  if (!issued) return bad("카드를 등록하지 못했습니다. 다시 시도해 주세요.", 502);

  // 이전 카드(같은 모드)는 해지 처리하고 새 카드를 쓴다
  await admin.from("billing_methods").update({ revoked_at: nowIso() }).eq("user_id", s.user.id).eq("mode", it.mode).is("revoked_at", null);
  const { data: m, error } = await admin
    .from("billing_methods")
    .insert({ user_id: s.user.id, mode: it.mode, billing_key_enc: encrypt(issued.billingKey), card_company: issued.cardCompany, card_number_masked: issued.cardNumberMasked, card_type: issued.cardType })
    .select("id")
    .single();
  if (error) throw error;

  const ent = await getEntitlement(s.tenantId);
  const done = () => admin.from("billing_intents").update({ status: "done" }).eq("id", it.id);

  if (it.kind === "trial") {
    const { error: e } = await admin.rpc("start_trial", { p_user: s.user.id, p_tenant: s.tenantId, p_plan: it.plan_id, p_method: m.id, p_mode: it.mode, p_consent: it.consent });
    if (e) {
      const msg = /trial_used/.test(e.message) ? "무료 체험은 계정당 한 번만 신청할 수 있습니다." : /plan_not_available/.test(e.message) ? "지금 신청할 수 없는 요금제입니다." : "체험을 시작하지 못했습니다.";
      console.error("[billing:trial]", e.message);
      return bad(`${msg} 등록한 카드는 저장되어 있습니다.`, 409);
    }
    await done();
    await logEvent(s.tenantId, s.user.id, "checkout_started", { plan: it.plan_id, kind: "trial" }, it.id);
    return Response.json({ ok: true, kind: "trial" });
  }

  // 현재 구독의 결제 카드를 새 카드로
  if (ent.subscriptionId) await admin.from("subscriptions").update({ billing_method_id: m.id, updated_at: nowIso() }).eq("id", ent.subscriptionId);

  if (it.kind === "change_card") {
    await done();
    // 미납 중이면 새 카드로 바로 다시 결제한다(사용자가 직접 한 작업)
    if (ent.subscriptionId && ent.status === "past_due") {
      const r = await chargeSubscription(ent.subscriptionId, false);
      return Response.json({ ok: true, kind: "change_card", charged: r.ok, message: r.ok ? undefined : r.message });
    }
    return Response.json({ ok: true, kind: "change_card" });
  }

  // subscribe: 카드 등록과 함께 지금 결제
  const plan = await sellablePlan(it.plan_id);
  if (!plan) return bad("지금 신청할 수 없는 요금제입니다. 등록한 카드는 저장되어 있습니다.", 409);
  const subId = await prepareSubscription(s, ent, plan, it.mode, m.id, it.consent);
  const r = await chargeSubscription(subId, false);
  await done();
  if (!r.ok) return Response.json({ ok: false, pending: r.pending, error: r.message }, { status: r.pending ? 202 : 402 });
  await logEvent(s.tenantId, s.user.id, "payment_completed", { plan: plan.id, mode: it.mode }, it.id);
  return Response.json({ ok: true, kind: "subscribe" });
}

/** 지금 결제할 구독 행: 이용할 수 없는 기존 구독이 있으면 그 행을 새 요금제로 다시 쓰고, 없으면 새로 만든다(결제 전 상태 pending). */
async function prepareSubscription(s: S, ent: Awaited<ReturnType<typeof getEntitlement>>, plan: Plan, mode: string, methodId: string, consent: unknown): Promise<string> {
  const admin = supabaseAdmin();
  const snap = { plan_id: plan.id, price: plan.price, content_limit: plan.content_limit, image_limit: plan.image_limit, entitlements: plan.entitlements, mode, billing_method_id: methodId, consent, next_plan: null, updated_at: nowIso() };
  if (ent.subscriptionId && !ent.legacy && !ent.hasAccess) {
    await admin.from("subscriptions").update({ ...snap, status: "pending", retry_count: 0, next_attempt_at: null }).eq("id", ent.subscriptionId);
    return ent.subscriptionId;
  }
  const { data, error } = await admin.from("subscriptions").insert({ ...snap, tenant_id: s.tenantId, status: "pending", started_at: nowIso(), expires_at: nowIso() }).select("id").single();
  if (error) throw error;
  return data.id;
}

/**
 * 유료 전환 확정(사용자가 금액·결제일을 보고 직접 누른다).
 * - 체험 중: 체험 종료일에 결제하도록 예약(체험 남은 기간은 그대로). 요금제를 바꾸면 체험 권한도 그 요금제로.
 * - 체험 종료·만료·미납: 등록된 카드로 지금 결제.
 */
async function confirm(s: S, b: { planId: string; agree: { terms: boolean; recurring: boolean } }) {
  const plan = await sellablePlan(b.planId);
  if (!plan) return bad("지금 신청할 수 없는 요금제입니다(가격 준비 중).", 400, "PLAN_UNAVAILABLE");
  if (!b.agree.terms || !b.agree.recurring) return bad("구독·결제 안내와 매월 자동결제에 동의해 주세요.");
  const admin = supabaseAdmin();
  const ent = await getEntitlement(s.tenantId);
  if (!ent.legacy && ent.hasAccess && (ent.status === "active" || ent.status === "canceled")) return bad("이미 구독 중입니다. 요금제 변경·해지 취소를 이용해 주세요.", 409);
  const cfg = billingConfig();
  if (!cfg) return bad("결제 준비 중입니다.", 503, "PAYMENT_UNAVAILABLE");
  const { data: card } = await admin.from("billing_methods").select("id").eq("user_id", s.user.id).eq("mode", cfg.mode).is("revoked_at", null).maybeSingle();
  if (!card) return bad("등록된 카드가 없습니다. 카드를 등록해 주세요.", 409, "NEED_CARD");
  const consent = await consentRecord("convert", plan, b.agree);

  if (ent.status === "trialing" && ent.subscriptionId) {
    await admin
      .from("subscriptions")
      .update({ plan_id: plan.id, price: plan.price, content_limit: plan.content_limit, image_limit: plan.image_limit, entitlements: plan.entitlements, billing_method_id: card.id, consent, convert_confirmed_at: nowIso(), updated_at: nowIso() })
      .eq("id", ent.subscriptionId);
    return Response.json({ ok: true, scheduled: true, chargeAt: ent.periodEnd });
  }
  const subId = await prepareSubscription(s, ent, plan, cfg.mode, card.id, consent);
  const r = await chargeSubscription(subId, false);
  if (!r.ok) return Response.json({ ok: false, pending: r.pending, error: r.message }, { status: r.pending ? 202 : 402 });
  await logEvent(s.tenantId, s.user.id, "payment_completed", { plan: plan.id, mode: cfg.mode }, subId + ":" + Date.now());
  return Response.json({ ok: true });
}

/** 요금제 변경: 체험 중이면 바로, 구독 중이면 다음 결제일부터(차액 정산·환불 정책이 정해지기 전까지 중간 정산 없음) */
async function changePlan(s: S, b: { planId: string; agree: { terms: boolean; recurring: boolean } }) {
  const ent = await getEntitlement(s.tenantId);
  if (!ent.subscriptionId || ent.legacy || !ent.hasAccess) return bad("변경할 구독이 없습니다.", 409);
  const admin = supabaseAdmin();
  if (b.planId === ent.planId) {
    await admin.from("subscriptions").update({ next_plan: null, updated_at: nowIso() }).eq("id", ent.subscriptionId);
    return Response.json({ ok: true, cleared: true });
  }
  const plan = await sellablePlan(b.planId);
  if (!plan) return bad("지금 신청할 수 없는 요금제입니다.", 400, "PLAN_UNAVAILABLE");
  if (!b.agree.terms) return bad("변경 내용을 확인하고 동의해 주세요.");
  if (ent.status === "trialing") {
    await admin.from("subscriptions").update({ plan_id: plan.id, price: plan.price, content_limit: plan.content_limit, image_limit: plan.image_limit, entitlements: plan.entitlements, updated_at: nowIso() }).eq("id", ent.subscriptionId);
    return Response.json({ ok: true, immediate: true });
  }
  const next = { plan_id: plan.id, price: plan.price, content_limit: plan.content_limit, image_limit: plan.image_limit, entitlements: plan.entitlements, requested_at: nowIso(), terms_version: (await getSettings()).legal.version || null };
  await admin.from("subscriptions").update({ next_plan: next, updated_at: nowIso() }).eq("id", ent.subscriptionId);
  return Response.json({ ok: true, effectiveAt: ent.periodEnd });
}

/** 해지: 이번 기간(체험이면 체험 종료일)까지 이용하고 다음 결제는 하지 않는다 */
async function cancel(s: S) {
  const ent = await getEntitlement(s.tenantId);
  if (!ent.subscriptionId || ent.legacy) return bad("해지할 구독이 없습니다.", 409);
  if (ent.status === "canceled") return Response.json({ ok: true, already: true });
  await supabaseAdmin()
    .from("subscriptions")
    .update({ status: ent.hasAccess ? "canceled" : "expired", cancel_at_period_end: true, canceled_at: nowIso(), convert_confirmed_at: null, next_plan: null, next_attempt_at: null, updated_at: nowIso() })
    .eq("id", ent.subscriptionId);
  await notifySubscription(ent.subscriptionId, "canceled", `canceled:${nowIso()}`, { date: ent.hasAccess ? ent.periodEnd : null });
  return Response.json({ ok: true, until: ent.hasAccess ? ent.periodEnd : null });
}

/** 해지 취소: 기간이 남아 있을 때만 */
async function resume(s: S) {
  const admin = supabaseAdmin();
  const ent = await getEntitlement(s.tenantId);
  if (!ent.subscriptionId || ent.status !== "canceled") return bad("되돌릴 해지 예약이 없습니다.", 409);
  const { data: sub } = await admin.from("subscriptions").select("trial_ends_at, expires_at").eq("id", ent.subscriptionId).single();
  const inTrial = !!sub?.trial_ends_at && sub.trial_ends_at === sub.expires_at;
  await admin.from("subscriptions").update({ status: inTrial ? "trialing" : "active", cancel_at_period_end: false, canceled_at: null, updated_at: nowIso() }).eq("id", ent.subscriptionId);
  return Response.json({ ok: true });
}
