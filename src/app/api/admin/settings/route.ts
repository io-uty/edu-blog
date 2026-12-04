import { z } from "zod";
import { audit, requireAdmin, requireAdminWrite } from "@/lib/adminAuth";
import { clearSettingsCache, getSettings } from "@/lib/appSettings";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  return Response.json({ settings: await getSettings(true) });
}

const str = (n: number) => z.string().trim().max(n);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SCHEMAS = {
  launch_date: date,
  trial: z.object({ enabled: z.boolean(), days: z.number().int().min(1).max(90) }),
  maintenance: z.object({ on: z.boolean(), message: str(300) }),
  notice: z.object({ on: z.boolean(), text: str(300), level: z.enum(["info", "warn"]) }),
  event: z.object({ on: z.boolean(), title: str(80), description: str(500), starts_at: date.nullable(), ends_at: date.nullable() }),
  business: z.object({ company: str(80), ceo: str(40), reg_no: str(20), mail_order_no: str(40), address: str(200), privacy_officer: str(80) }),
  support: z.object({ email: z.union([z.literal(""), z.email()]), phone: str(30), hours: str(80), url: z.union([z.literal(""), z.url().max(300)]) }),
  legal: z.object({ version: str(20), effective_date: z.union([z.literal(""), date]), terms: str(50_000), privacy: str(50_000), billing: str(20_000), refund: str(20_000) }),
  billing_policy: z.object({ past_due_access: z.enum(["none", "full"]), retry_days: z.array(z.number().int().min(1).max(30)).max(5), plan_change: z.literal("next_period") }),
} as const;

/** 운영자: 서비스 설정 한 항목 저장(코드 수정 없이 반영, 15초 안에 모든 서버에 적용) */
export async function PUT(req: Request) {
  const a = await requireAdminWrite(req);
  if (!a.ok) return a.res;
  const body = (await req.json().catch(() => null)) as { key?: string; value?: unknown } | null;
  const schema = body?.key ? SCHEMAS[body.key as keyof typeof SCHEMAS] : undefined;
  const v = schema?.safeParse(body?.value);
  if (!schema || !v?.success) return Response.json({ error: "입력값을 확인해 주세요." }, { status: 400 });
  const db = supabaseAdmin();
  const { data: before } = await db.from("app_settings").select("value").eq("key", body!.key!).maybeSingle();
  const { error } = await db.from("app_settings").upsert({ key: body!.key!, value: v.data, updated_at: new Date().toISOString(), updated_by: a.user.email ?? a.user.id });
  if (error) return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  clearSettingsCache();
  // 약관 본문은 길어서 기록에는 길이만 남긴다
  const brief = (x: unknown) => (body!.key === "legal" && x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, s]) => [k, typeof s === "string" && s.length > 80 ? `(${s.length}자)` : s])) : x);
  await audit(a.user, "update_setting", body!.key!, { before: brief(before?.value), after: brief(v.data) });
  return Response.json({ ok: true });
}
