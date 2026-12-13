import "server-only";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { getSettings, missingForSale } from "./appSettings";
import { envChecks, type LaunchCheck } from "./launchCheckEnv";
import { supabaseAdmin } from "./supabase/server";

export type { LaunchCheck };

const CRONS = ["billing", "sms"];

/** 크론이 돈 시각을 남긴다(실패해도 크론을 막지 않음) */
export async function recordCronRun(name: string, result: unknown) {
  const { error } = await supabaseAdmin().from("cron_runs").upsert({ name, ran_at: new Date().toISOString(), result: result ?? {} });
  if (error) console.error("[cron_runs]", name, error.message);
}

/** 출시 전 확인 항목. 비밀값은 돌려주지 않는다 */
export async function launchChecks(): Promise<LaunchCheck[]> {
  const db = supabaseAdmin();
  const out: LaunchCheck[] = envChecks(process.env);

  const [settings, plans, crons, applied] = await Promise.all([
    getSettings(true),
    db.from("plans").select("id, name, price, active, content_limit, image_limit, sms_limit, entitlements").eq("kind", "subscription").order("sort"),
    db.from("cron_runs").select("name, ran_at"),
    db.from("_bbolog_migrations").select("name").order("name", { ascending: false }).limit(1),
  ]);

  for (const p of plans.data ?? []) {
    const gaps = [p.price == null || p.price <= 0 ? "가격" : "", !p.active ? "판매 꺼짐" : "", (p.entitlements as string[]).includes("student_crm") && !p.sms_limit ? "문자 한도 0" : ""].filter(Boolean);
    out.push({ group: "요금제", label: `${p.name}(${p.id})`, ok: gaps.length === 0, detail: gaps.length ? gaps.join(", ") : `월 ${p.price?.toLocaleString()}원` });
  }
  if (!plans.data?.length) out.push({ group: "요금제", label: "판매 요금제", ok: false, detail: plans.error ? "불러오지 못함" : "없음" });

  const missing = missingForSale(settings);
  out.push({ group: "서비스 설정", label: "사업자 정보·고객센터·약관", ok: missing.length === 0, detail: missing.length ? `비어 있음: ${missing.join(", ")}` : undefined });
  out.push({ group: "서비스 설정", label: "약관 버전·시행일", ok: !!settings.legal.version && !!settings.legal.effective_date });
  out.push({ group: "서비스 설정", label: "점검 모드 꺼짐", ok: !settings.maintenance.on });

  const ranAt = new Map((crons.data ?? []).map((c) => [c.name as string, c.ran_at as string]));
  for (const c of CRONS) {
    const at = ranAt.get(c);
    out.push({ group: "자동 작업", label: `/api/cron/${c}`, ok: !!at && Date.now() - new Date(at).getTime() < 26 * 3_600_000, detail: at ? `마지막 실행 ${new Date(at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })}` : "실행 기록 없음" });
  }

  let latest: string | null = null;
  try {
    latest = readdirSync(join(process.cwd(), "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort().at(-1) ?? null;
  } catch {
    /* 배포 파일에 없으면 아래에서 '확인 못 함' */
  }
  const db_ = applied.data?.[0]?.name ?? null;
  out.push({ group: "DB", label: "마이그레이션 최신 적용", ok: !!latest && db_ === latest, detail: applied.error ? "적용 기록을 읽지 못함" : `DB ${db_ ?? "없음"} · 코드 ${latest ?? "확인 못 함"}` });
  return out;
}
