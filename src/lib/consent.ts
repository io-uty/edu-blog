import "server-only";
import { getSettings } from "./appSettings";
import { supabaseAdmin } from "./supabase/server";

/** 필수 동의 기록: 약관 버전과 시각 */
export async function recordConsent(userId: string) {
  const version = (await getSettings()).legal.version || "unversioned";
  const { error } = await supabaseAdmin().from("user_consents").upsert({ user_id: userId, policy_version: version, agreed_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) console.error("[consent]", error.message);
  return !error;
}

export async function hasConsent(userId: string) {
  const { data } = await supabaseAdmin().from("user_consents").select("user_id").eq("user_id", userId).maybeSingle();
  return !!data;
}
