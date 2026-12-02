import "server-only";
import { supabaseAdmin, type TenantSession } from "./supabase/server";

// 시험지 원본은 비공개 버킷의 학원 폴더(tenant_id/)에 둔다. 원본과 분석 메타데이터는 분리한다(삭제하면 둘 다 지운다).
export const EXAM_BUCKET = "exam-materials";
export const EXAM_TYPES = { midterm: "중간고사", final: "기말고사", performance: "수행평가", other: "기타" } as const;
export const MIME: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

let bucketReady = false;
export async function ensureBucket() {
  if (bucketReady) return;
  const admin = supabaseAdmin();
  const { data } = await admin.storage.listBuckets();
  if (!data?.some((b) => b.name === EXAM_BUCKET)) {
    const { error } = await admin.storage.createBucket(EXAM_BUCKET, { public: false, fileSizeLimit: "10MB", allowedMimeTypes: Object.values(MIME) });
    if (error && !/already exists/i.test(error.message)) throw error;
  }
  bucketReady = true;
}

/** 자기 학원 자료인지(RLS 로 보이는지) 확인한 뒤 행을 돌려준다 */
export async function ownMaterial(s: TenantSession & { tenantId: string }, id: string) {
  const { data } = await s.db
    .from("exam_materials")
    .select("id, tenant_id, school_id, academic_year, grade, semester, exam_type, storage_path, visibility, schools(name, school_type)")
    .eq("id", id)
    .maybeSingle();
  if (!data || data.tenant_id !== s.tenantId) return null;
  return data as typeof data & { schools: { name: string; school_type: string } | null };
}

export const examLabel = (m: { academic_year: number; grade: number; semester: number | null; exam_type: string }, school: string) =>
  `${school} ${m.grade}학년 ${m.academic_year}학년도 ${m.semester ? `${m.semester}학기 ` : ""}${EXAM_TYPES[m.exam_type as keyof typeof EXAM_TYPES] ?? m.exam_type}`;
