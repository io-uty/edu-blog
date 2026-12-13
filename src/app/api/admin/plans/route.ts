import { z } from "zod";
import { audit, requireAdmin, requireAdminWrite } from "@/lib/adminAuth";
import { FEATURE_KEYS, type Feature } from "@/lib/plans";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** 운영자: 요금제 목록(판매 중지·legacy 포함) */
export async function GET(req: Request) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  const { data } = await supabaseAdmin().from("plans").select("id, name, price, content_limit, image_limit, sms_limit, entitlements, active, kind, sort, updated_at").order("kind", { ascending: false }).order("sort");
  return Response.json({ plans: data ?? [], features: FEATURE_KEYS });
}

const Limit = z.number().int().min(0).max(1_000_000).nullable(); // null = 무제한
const Body = z.object({
  id: z.enum(["basic", "plus"]),
  name: z.string().trim().min(1).max(40),
  price: z.number().int().min(0).max(10_000_000).nullable(),
  content_limit: Limit,
  image_limit: Limit,
  sms_limit: Limit,
  entitlements: z.array(z.enum(FEATURE_KEYS as [Feature, ...Feature[]])).max(FEATURE_KEYS.length),
  active: z.boolean(),
});

/**
 * 운영자: BASIC/PLUS 가격·기능·한도·판매 여부 변경.
 * 진행 중인 구독은 시작할 때 복사해 둔 값을 쓰므로 바뀌지 않는다(다음 신규 가입·요금제 변경부터 적용).
 */
export async function PUT(req: Request) {
  const a = await requireAdminWrite(req);
  if (!a.ok) return a.res;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "입력값을 확인해 주세요." }, { status: 400 });
  const v = p.data;
  if (v.active && (v.price == null || v.price <= 0)) return Response.json({ error: "가격을 정해야 판매(체험 신청)를 켤 수 있습니다." }, { status: 400 });
  if (v.active && !v.entitlements.includes("ai_blog")) return Response.json({ error: "판매 중인 요금제에는 'AI 블로그 글 생성'이 있어야 합니다." }, { status: 400 });
  const db = supabaseAdmin();
  const { data: before } = await db.from("plans").select("name, price, content_limit, image_limit, sms_limit, entitlements, active").eq("id", v.id).single();
  const { error } = await db.from("plans").update({ ...v, updated_at: new Date().toISOString() }).eq("id", v.id).eq("kind", "subscription");
  if (error) return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
  await audit(a.user, "update_plan", v.id, { before, after: v });
  return Response.json({ ok: true });
}
