import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ensureBucket, EXAM_BUCKET, MIME } from "@/lib/examStore";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, supabaseAdmin, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";

export const runtime = "nodejs";

async function ctx() {
  if (!SUPABASE_ENABLED) return { res: Response.json({ error: "시험 자료는 로그인(DB 연결) 상태에서만 등록할 수 있습니다." }, { status: 400 }) };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  return { s: s as TenantSession & { tenantId: string } };
}

/** 이 학원이 볼 수 있는 시험 자료(자기 학원 전용 + 공개)와 최신 분석 결과 */
export async function GET() {
  const c = await ctx();
  if ("res" in c) return c.res;
  const { data, error } = await c.s.db
    .from("exam_materials")
    .select(
      "id, tenant_id, school_id, academic_year, grade, semester, exam_type, textbook, publisher, exam_scope, visibility, rights_status, retention_until, created_at, schools(name), exam_analysis_runs(id, status, model_name, created_at, exam_analysis_results(id, total_question_count, multiple_choice_ratio, written_question_ratio, grammar_ratio, vocabulary_ratio, reading_ratio, difficulty_distribution, textbook_units, recurring_patterns, analysis_summary, evidence_status, verified_at))",
    )
    .order("created_at", { ascending: false });
  if (error) {
    console.error("[exam:list]", error.message);
    return Response.json({ error: "시험 자료를 불러오지 못했습니다." }, { status: 500 });
  }
  return Response.json({ materials: data });
}

const Meta = z.object({
  school_id: z.string().uuid(),
  academic_year: z.coerce.number().int().min(2020).max(2100),
  grade: z.coerce.number().int().min(1).max(6),
  semester: z.coerce.number().int().min(1).max(2),
  exam_type: z.enum(["midterm", "final", "performance", "other"]),
  textbook: z.string().trim().max(80).optional().transform((v) => v || null),
  publisher: z.string().trim().max(40).optional().transform((v) => v || null),
  exam_scope: z.string().trim().max(300).optional().transform((v) => v || null),
  consent: z.literal("true"), // 학원이 이 자료를 분석에 쓸 권한이 있음을 확인
});

const MAX_BYTES = 10 * 1024 * 1024;

/** 시험지 등록: 학원 전용(TENANT_PRIVATE)으로만 등록한다. 공개 전환은 운영자만.
 * 파일은 Vercel 요청 크기 한도(4.5MB)를 피하려고 브라우저가 서명 주소로 저장소에 바로 올린다(버킷이 10MB·형식을 다시 막는다). */
export async function POST(req: Request) {
  const c = await ctx();
  if ("res" in c) return c.res;
  const { s } = c;
  if (s.role === "editor") return Response.json({ error: "시험 자료는 학원 관리자만 등록할 수 있습니다." }, { status: 403 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const { ext: rawExt, size, ...fields } = body ?? {};
  const meta = Meta.safeParse(fields);
  if (!meta.success) return Response.json({ error: meta.error.issues.some((i) => i.path[0] === "consent") ? "자료 이용 권한을 확인해 주세요." : "학교·학년·학기·시험 종류를 확인해 주세요." }, { status: 400 });
  const ext = typeof rawExt === "string" ? rawExt.toLowerCase() : "";
  if (!MIME[ext]) return Response.json({ error: "PDF, PNG, JPG 파일만 올릴 수 있습니다." }, { status: 400 });
  if (typeof size !== "number" || size <= 0 || size > MAX_BYTES) return Response.json({ error: "10MB 이하 파일만 올릴 수 있습니다." }, { status: 400 });

  const m = { ...meta.data, consent: undefined }; // 동의 여부는 저장 컬럼이 아니다(rights_status 로 기록)
  delete m.consent;
  const path = `${s.tenantId}/${randomUUID()}.${ext}`;
  const retention = new Date();
  retention.setFullYear(retention.getFullYear() + 1);
  const { data, error } = await s.db
    .from("exam_materials")
    .insert({
      ...m,
      tenant_id: s.tenantId,
      source_type: "academy_upload",
      rights_status: "academy_provided",
      visibility: "TENANT_PRIVATE",
      retention_until: retention.toISOString().slice(0, 10),
      created_by: s.user.id,
      storage_path: path,
    })
    .select("id")
    .single();
  if (error) {
    console.error("[exam:insert]", error.message);
    return Response.json({ error: error.code === "42501" ? "학원 관리자만 등록할 수 있습니다." : "시험 자료를 등록하지 못했습니다." }, { status: error.code === "42501" ? 403 : 500 });
  }
  try {
    await ensureBucket();
    const up = await supabaseAdmin().storage.from(EXAM_BUCKET).createSignedUploadUrl(path);
    if (up.error) throw up.error;
    return Response.json({ ok: true, id: data.id, upload: { url: up.data.signedUrl, mime: MIME[ext] } });
  } catch (e) {
    console.error("[exam:upload-url]", e);
    await s.db.from("exam_materials").delete().eq("id", data.id); // 파일 없는 행을 남기지 않는다
    return Response.json({ error: "파일을 올릴 준비를 하지 못했습니다." }, { status: 500 });
  }
}
