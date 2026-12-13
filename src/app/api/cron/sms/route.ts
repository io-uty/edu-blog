import { cronAuthorized } from "@/lib/cronAuth";
import { getEntitlement } from "@/lib/entitlements";
import { recordCronRun } from "@/lib/launchCheck";
import { deliverTuitionNotice, SMS_READY } from "@/lib/sms";
import { supabaseAdmin } from "@/lib/supabase/server";
import { crmTenants, kstToday, noticeBlock, noticeBody } from "@/lib/tuitionNotice";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_PER_RUN = 300;

/**
 * 학원비 안내 문자(Vercel Cron 매일 00:00 UTC = 09:00 KST, CRON_SECRET 필요).
 * 오늘이 안내일인 재원생 중 문자 받기를 켠 학생에게 보낸다. 말일에는 말일보다 큰 안내일(예: 31일)도 보낸다.
 * 문자 설정을 저장하고, 구독이 살아 있으며 요금제에 학생 관리가 있는 학원만 보낸다. 같은 학생·같은 달 중복, 이미 납부한 달은 deliverTuitionNotice 가 건너뛴다.
 */
export async function GET(req: Request) {
  if (!cronAuthorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!SMS_READY) {
    console.warn("[cron:sms] 문자 키가 없어 보내지 않았습니다(SMS_API_KEY·SMS_API_SECRET·SMS_SENDER).");
    await recordCronRun("sms", { skipped: "SMS_NOT_CONFIGURED" });
    return Response.json({ skipped: "SMS_NOT_CONFIGURED" });
  }
  const admin = supabaseAdmin();
  const { d, last, period } = kstToday();
  let q = admin
    .from("students")
    .select("id, tenant_id, name, parent_name, parent_phone, tuition_amount, billing_day, sms_enabled, status")
    .eq("status", "active")
    .eq("sms_enabled", true)
    .not("parent_phone", "is", null);
  q = d === last ? q.gte("billing_day", d) : q.eq("billing_day", d);
  const { data: due, error } = await q.order("tenant_id").limit(MAX_PER_RUN);
  if (error) {
    console.error("[cron:sms]", error.message);
    return Response.json({ error: "students" }, { status: 500 });
  }
  if (due.length === MAX_PER_RUN) console.warn("[cron:sms] 한 번에 보낼 수 있는 수를 채웠습니다. 남은 학생은 오늘 보내지 못합니다:", MAX_PER_RUN);

  const tenantIds = [...new Set(due.map((s) => s.tenant_id as string))];
  const [settings, tenants, allowed] = await Promise.all([
    admin.from("tenant_sms_settings").select("tenant_id, template, bank_text").in("tenant_id", tenantIds),
    admin.from("tenants").select("id, name").in("id", tenantIds),
    crmTenants(tenantIds, getEntitlement),
  ]);
  const setOf = new Map((settings.data ?? []).map((x) => [x.tenant_id as string, x]));
  const nameOf = new Map((tenants.data ?? []).map((x) => [x.id as string, x.name as string]));

  const out = { due: due.length, sent: 0, failed: 0, skipped: 0, limit: 0, no_settings: 0, no_plan: 0 };
  for (const s of due) {
    if (!allowed.has(s.tenant_id)) {
      out.no_plan++;
      continue;
    }
    const set = setOf.get(s.tenant_id);
    if (!set) {
      out.no_settings++;
      continue;
    }
    if (noticeBlock(s)) {
      out.skipped++;
      continue;
    }
    const body = noticeBody(set.template, set.bank_text, nameOf.get(s.tenant_id) ?? "", s, period);
    const r = await deliverTuitionNotice({ tenantId: s.tenant_id, userId: null, period }, { id: s.id, parent_phone: s.parent_phone }, body);
    out[r.status]++;
  }
  console.log("[cron:sms]", JSON.stringify(out));
  await recordCronRun("sms", out);
  return Response.json(out);
}
