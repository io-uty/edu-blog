import "server-only";
import { getSettings } from "./appSettings";
import { FEATURES, PLAN_REQUIRED, SUBSCRIPTION_REQUIRED, type Entitlement, type Feature, type SubStatus } from "./plans";
import { supabaseAdmin, SUPABASE_ENABLED, type TenantSession } from "./supabase/server";

type Row = {
  subscription_id: string | null;
  plan_id: string | null;
  plan_name: string | null;
  status: string;
  effective_status: string;
  has_access: boolean;
  entitlements: string[] | null;
  content_limit: number | null;
  image_limit: number | null;
  period_start: string | null;
  period_end: string | null;
  price: number | null;
  cancel_at_period_end: boolean;
  next_plan_id: string | null;
  mode: "test" | "live" | null;
  legacy: boolean;
};

/** 계정의 현재 구독·권한·이번 기간 사용량. 모든 판단은 DB 함수(current_entitlement) 한 곳에서 한다. */
export async function getEntitlement(tenantId: string): Promise<Entitlement> {
  const admin = supabaseAdmin();
  const { data, error } = await admin.rpc("current_entitlement", { p_tenant: tenantId });
  if (error) throw error;
  const r = (Array.isArray(data) ? data[0] : data) as Row;
  const { data: ids } = await admin.rpc("account_tenants", { p_tenant: tenantId });
  const tenants = (ids as string[] | null)?.length ? (ids as string[]) : [tenantId];
  let q = admin.from("usage_ledger").select("usage_type, quantity").in("tenant_id", tenants);
  if (r.period_start) q = q.gte("created_at", r.period_start);
  const { data: rows } = r.has_access || r.period_start ? await q : { data: [] };
  const sum = (t: string) => (rows ?? []).filter((x) => x.usage_type === t).reduce((a, x) => a + x.quantity, 0);
  return {
    subscriptionId: r.subscription_id,
    planId: r.plan_id,
    planName: r.plan_name,
    status: r.effective_status as SubStatus,
    hasAccess: r.has_access,
    features: (r.entitlements ?? []).filter((f): f is Feature => f in FEATURES),
    periodStart: r.period_start,
    periodEnd: r.period_end,
    price: r.price,
    cancelAtPeriodEnd: r.cancel_at_period_end,
    nextPlanId: r.next_plan_id,
    mode: r.mode,
    legacy: r.legacy,
    usage: { content: { used: sum("content"), limit: r.content_limit }, image: { used: sum("image"), limit: r.image_limit } },
  };
}

const deny = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) => Response.json({ code, error, ...extra }, { status });

/**
 * 유료 기능 실행 전 서버 검증: 점검 모드 → 구독 상태 → 요금제 기능.
 * 화면에서 버튼을 숨기는 것과 별개로, 모든 비용·유료 API 는 이 검사를 통과해야 한다.
 * 반환값이 Response 면 그대로 돌려준다.
 */
export async function requireFeature(s: TenantSession | null, feature: Feature): Promise<Response | null> {
  if (!SUPABASE_ENABLED) {
    // 로컬 개발(DB 없음)에서만 통과. 운영에서 DB 설정이 빠지면 유료 기능을 모두 닫는다.
    return process.env.NODE_ENV === "production" ? deny(503, "NOT_CONFIGURED", "서비스 설정을 확인하는 중입니다.") : null;
  }
  if (!s) return deny(401, "UNAUTHORIZED", "로그인이 필요합니다.");
  if (!s.tenantId) return deny(403, "NO_TENANT", "학원 정보를 먼저 등록해 주세요.");
  const settings = await getSettings();
  if (settings.maintenance.on && !s.isPlatformAdmin)
    return deny(503, "MAINTENANCE", settings.maintenance.message || "서비스 점검 중입니다. 잠시 뒤 다시 이용해 주세요.");
  let e: Entitlement;
  try {
    e = await getEntitlement(s.tenantId);
  } catch (err) {
    console.error("[entitlement]", err);
    return deny(500, "ENTITLEMENT_ERROR", "이용 권한을 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
  }
  if (!e.hasAccess) {
    const msg: Partial<Record<SubStatus, string>> = {
      pending: "무료 체험이 끝났습니다. 구독을 확정하면 바로 이어서 쓸 수 있어요.",
      past_due: "결제가 완료되지 않아 기능이 잠겼습니다. 결제 수단을 확인해 주세요.",
      expired: "이용 기간이 끝났습니다. 구독하면 다시 쓸 수 있어요.",
      none: "요금제를 선택하고 7일 무료 체험을 시작해 주세요.",
    };
    return deny(402, SUBSCRIPTION_REQUIRED, msg[e.status] ?? "구독이 필요합니다.", { status: e.status });
  }
  if (!e.features.includes(feature))
    return deny(402, PLAN_REQUIRED, `'${FEATURES[feature]}'은(는) 지금 요금제에 포함되지 않습니다. PLUS 로 업그레이드하면 쓸 수 있어요.`, { feature });
  return null;
}
