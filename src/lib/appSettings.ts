import "server-only";
import { supabaseAdmin, SUPABASE_ENABLED } from "./supabase/server";

// 관리자 화면에서 바꾸는 서비스 설정(app_settings). 값이 비어 있으면 화면에 "준비 중"으로 보인다(임의 값 없음).
export interface AppSettings {
  launch_date: string;
  trial: { enabled: boolean; days: number };
  maintenance: { on: boolean; message: string };
  notice: { on: boolean; text: string; level: "info" | "warn" };
  event: { on: boolean; title: string; description: string; starts_at: string | null; ends_at: string | null };
  business: { company: string; ceo: string; reg_no: string; mail_order_no: string; address: string; privacy_officer: string };
  support: { email: string; phone: string; hours: string; url: string };
  legal: { version: string; effective_date: string; terms: string; privacy: string; billing: string; refund: string };
  billing_policy: { past_due_access: "none" | "full"; retry_days: number[]; plan_change: "next_period" };
}
export type SettingKey = keyof AppSettings;
export const SETTING_KEYS: SettingKey[] = ["launch_date", "trial", "maintenance", "notice", "event", "business", "support", "legal", "billing_policy"];

const DEFAULTS: AppSettings = {
  launch_date: "2026-12-18",
  trial: { enabled: true, days: 7 },
  maintenance: { on: false, message: "" },
  notice: { on: false, text: "", level: "info" },
  event: { on: false, title: "", description: "", starts_at: null, ends_at: null },
  business: { company: "", ceo: "", reg_no: "", mail_order_no: "", address: "", privacy_officer: "" },
  support: { email: "", phone: "", hours: "", url: "" },
  legal: { version: "", effective_date: "", terms: "", privacy: "", billing: "", refund: "" },
  billing_policy: { past_due_access: "none", retry_days: [1, 3], plan_change: "next_period" },
};

let cache: { at: number; v: AppSettings } | null = null;

/** 15초 캐시(점검 모드 전환이 바로 반영되도록 짧게) */
export async function getSettings(fresh = false): Promise<AppSettings> {
  if (!SUPABASE_ENABLED) return DEFAULTS;
  if (!fresh && cache && Date.now() - cache.at < 15_000) return cache.v;
  const { data, error } = await supabaseAdmin().from("app_settings").select("key, value");
  if (error) {
    console.error("[settings]", error.message);
    return cache?.v ?? DEFAULTS;
  }
  const v = structuredClone(DEFAULTS) as unknown as Record<string, unknown>;
  for (const r of data ?? []) {
    const d = v[r.key];
    v[r.key] = d && typeof d === "object" && !Array.isArray(d) ? { ...d, ...(r.value as object) } : r.value;
  }
  cache = { at: Date.now(), v: v as unknown as AppSettings };
  return cache.v;
}

export function clearSettingsCache() {
  cache = null;
}

/** 로그인 없이 보여도 되는 값만(약관·공지·사업자 정보 등) */
export function publicSettings(s: AppSettings) {
  return {
    launchDate: s.launch_date,
    trial: s.trial,
    maintenance: s.maintenance,
    notice: s.notice,
    event: s.event,
    business: s.business,
    support: s.support,
    legal: s.legal,
  };
}

/** 실제 판매(결제) 전에 꼭 채워야 하는 표기·약관: 전자상거래법 사업자 정보 표시와 동의받을 약관 본문. 빠진 항목 이름을 돌려준다 */
export function missingForSale(s: Pick<AppSettings, "business" | "support" | "legal">): string[] {
  const b = s.business;
  const need: [string, string][] = [
    [b.company, "상호"],
    [b.ceo, "대표자"],
    [b.reg_no, "사업자등록번호"],
    [b.mail_order_no, "통신판매업 신고번호"],
    [b.address, "주소"],
    [b.privacy_officer, "개인정보 보호책임자"],
    [s.support.email || s.support.phone, "고객센터 연락처"],
    [s.legal.terms, "이용약관"],
    [s.legal.billing, "구독·결제 약관"],
    [s.legal.refund, "환불 기준"],
  ];
  return need.filter(([v]) => !v?.trim()).map(([, name]) => name);
}
