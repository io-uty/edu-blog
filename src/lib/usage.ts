import "server-only";
import { supabaseAdmin } from "./supabase/server";
import type { LlmCall } from "./llm";
import { getEntitlement } from "./entitlements";

export type UsageType = "content" | "image" | "sms";

/** 한도 안에서 사용량을 차감한다(같은 키로 다시 부르면 다시 차감하지 않음). DB 함수가 학원 단위로 잠그고 계산한다. */
export async function consume(tenantId: string, userId: string | null, type: UsageType, key: string, projectId: string | null = null) {
  const { data, error } = await supabaseAdmin().rpc("consume_usage", {
    p_tenant: tenantId,
    p_user: userId,
    p_type: type,
    p_qty: 1,
    p_project: projectId,
    p_key: key,
  });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as { allowed: boolean; used: number; usage_limit: number | null };
  return row;
}

/** 생성이 실패하면 차감을 되돌린다(같은 요청은 한 번만 환불). */
export async function refund(tenantId: string, userId: string | null, type: UsageType, key: string) {
  const { error } = await supabaseAdmin()
    .from("usage_ledger")
    .insert({ tenant_id: tenantId, user_id: userId, usage_type: type, quantity: -1, idempotency_key: `refund:${key}` });
  if (error && error.code !== "23505") console.error("[usage:refund]", error.message);
}

export interface UsageSummary {
  plan: { id: string; name: string; isTrial: boolean } | null;
  status: string | null;
  expiresAt: string | null;
  content: { used: number; limit: number | null };
  image: { used: number; limit: number | null };
  features: string[]; // 이용 중인 요금제 기능(화면에서 PLUS 기능 표시용, 서버 검증은 requireFeature)
}

/** 이번 이용 기간의 사용량(권한 계산은 current_entitlement 한 곳). 이용할 수 없으면 plan=null */
export async function summary(tenantId: string): Promise<UsageSummary> {
  const e = await getEntitlement(tenantId);
  return {
    plan: e.hasAccess && e.planId ? { id: e.planId, name: e.planName ?? e.planId, isTrial: e.status === "trialing" } : null,
    status: e.status,
    expiresAt: e.periodEnd,
    content: e.hasAccess ? e.usage.content : { used: e.usage.content.used, limit: 0 },
    image: e.hasAccess ? e.usage.image : { used: e.usage.image.used, limit: 0 },
    features: e.hasAccess ? e.features : [],
  };
}

/** AI 호출 기록(실제 API 응답의 토큰 사용량). 실패해도 본 요청은 막지 않는다. */
export async function saveLlmCalls(
  calls: LlmCall[],
  ref: { tenantId: string | null; userId: string | null; projectId?: string | null; planId?: string | null },
) {
  if (!calls.length) return;
  const { error } = await supabaseAdmin()
    .from("ai_call_logs")
    .insert(
      calls.map((c) => ({
        tenant_id: ref.tenantId,
        user_id: ref.userId,
        project_id: ref.projectId ?? null,
        content_plan_id: ref.planId ?? null,
        request_type: c.requestType,
        model_name: c.model,
        input_tokens: c.inputTokens,
        output_tokens: c.outputTokens,
        cache_read_tokens: c.cacheReadTokens,
        cache_write_tokens: c.cacheWriteTokens,
        web_search_requests: c.webSearchRequests,
        estimated_cost_usd: Number(c.costUsd.toFixed(6)),
        latency_ms: c.latencyMs,
        status: c.ok ? "ok" : "error",
      })),
    );
  if (error) console.error("[ai_call_logs]", error.message);
}

/** 서버가 남기는 제품 이벤트(본문·개인정보는 넣지 않음) */
export async function logEvent(tenantId: string | null, userId: string | null, type: string, metadata: Record<string, string | number | boolean> = {}, dedupeKey?: string) {
  const { error } = await supabaseAdmin()
    .from("product_events")
    .insert({ tenant_id: tenantId, user_id: userId, event_type: type, metadata, dedupe_key: dedupeKey ?? null });
  if (error && error.code !== "23505") console.error("[event]", type, error.message);
}
