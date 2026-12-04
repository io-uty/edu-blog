import { z } from "zod";
import { audit, requireAdmin, requireAdminWrite } from "@/lib/adminAuth";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 운영자: 전체 콘텐츠(제목·상태만, 본문 제외)·템플릿·에셋·학원별 AI 이미지 사용량 */
export async function GET(req: Request) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  const db = supabaseAdmin();
  const [projects, templates, assets, images] = await Promise.all([
    db.from("projects").select("id, title, content_type, status, created_at, published_confirmed_at, is_mock, tenants(name, branch_name)").order("created_at", { ascending: false }).limit(300),
    db.from("card_templates").select("id, deck, slide_no, name, text_count, preview_url, is_active, is_premium, ai_image").order("deck").order("slide_no"),
    db.from("asset_images").select("id, filename, file_path, category, is_usable, license_status, tags").order("created_at", { ascending: false }).limit(1000),
    db.from("usage_ledger").select("tenant_id, quantity, created_at, tenants(name, branch_name)").eq("usage_type", "image").gte("created_at", new Date(Date.now() - 31 * 86_400_000).toISOString()),
  ]);
  const name = (t: unknown) => {
    const x = t as { name: string; branch_name: string | null } | null;
    return x ? [x.name, x.branch_name].filter(Boolean).join(" ") : "-";
  };
  const byTenant = new Map<string, { tenant: string; images: number }>();
  for (const r of images.data ?? []) {
    const k = r.tenant_id as string;
    byTenant.set(k, { tenant: name(r.tenants), images: (byTenant.get(k)?.images ?? 0) + r.quantity });
  }
  return Response.json({
    projects: (projects.data ?? []).map((p) => ({ ...p, tenant: name(p.tenants), tenants: undefined })),
    templates: templates.data ?? [],
    assets: assets.data ?? [],
    imageUsage30d: [...byTenant.values()].sort((x, y) => y.images - x.images),
  });
}

const Layer = z.object({ z: z.number(), type: z.enum(["image", "text"]) }).passthrough();
const Body = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("template"), id: z.string().max(80), name: z.string().trim().max(60).optional(), is_active: z.boolean().optional(), is_premium: z.boolean().optional(), ai_image: z.boolean().optional() }),
  // 새 템플릿 등록: 디자인 레이어(JSON). 이미지 주소는 우리 저장소(Supabase Storage) 공개 주소만.
  z.object({
    kind: z.literal("new_template"),
    id: z.string().regex(/^[a-z0-9_-]+\/\d{1,3}$/),
    name: z.string().trim().max(60).optional(),
    layers: z.array(Layer).min(1).max(40),
    preview_url: z.url().max(500).optional(),
    is_premium: z.boolean().default(false),
  }),
  z.object({ kind: z.literal("asset"), id: z.string().uuid(), is_usable: z.boolean() }),
]);

export async function POST(req: Request) {
  const a = await requireAdminWrite(req);
  if (!a.ok) return a.res;
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "입력값을 확인해 주세요." }, { status: 400 });
  const db = supabaseAdmin();
  const b = p.data;
  if (b.kind === "template") {
    const { id, kind: _k, ...patch } = b;
    void _k;
    const { error } = await db.from("card_templates").update(patch).eq("id", id);
    if (error) return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
    await audit(a.user, "update_template", id, patch);
  } else if (b.kind === "new_template") {
    const storage = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/`;
    const urls = [b.preview_url, ...b.layers.map((l) => (l as { url?: string }).url)].filter(Boolean) as string[];
    if (urls.some((u) => !u.startsWith(storage))) return Response.json({ error: "이미지 주소는 서비스 저장소(Storage) 주소만 쓸 수 있습니다." }, { status: 400 });
    const [deck, slide] = b.id.split("/");
    const { error } = await db.from("card_templates").insert({
      id: b.id,
      deck,
      slide_no: Number(slide),
      name: b.name ?? null,
      layers: b.layers,
      text_count: b.layers.filter((l) => l.type === "text").length,
      preview_url: b.preview_url ?? null,
      is_premium: b.is_premium,
      is_active: false, // 등록 후 확인하고 공개한다
    });
    if (error) return Response.json({ error: error.code === "23505" ? "이미 있는 템플릿 ID 입니다." : "등록하지 못했습니다." }, { status: 400 });
    await audit(a.user, "create_template", b.id, { layers: b.layers.length });
  } else {
    const { error } = await db.from("asset_images").update({ is_usable: b.is_usable }).eq("id", b.id);
    if (error) return Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
    await audit(a.user, "update_asset", b.id, { is_usable: b.is_usable });
  }
  return Response.json({ ok: true });
}
