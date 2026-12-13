import "server-only";
import { CONSULT_BUCKET } from "./consultRun";
import { EXAM_BUCKET } from "./examStore";
import { supabaseAdmin } from "./supabase/server";

/** 학원과 딸린 데이터(글·설정·학생 명단·상담 기록·사용 기록·업로드 파일과 상담 녹음)를 지운다. 테이블 행은 tenants 삭제의 cascade 로 지워진다. 결제 기록은 법정 보존을 위해 학원 연결만 끊고 남는다. */
export async function deleteTenantData(tenantId: string) {
  const db = supabaseAdmin();
  for (const bucket of [EXAM_BUCKET, CONSULT_BUCKET]) {
    const { data: files } = await db.storage.from(bucket).list(tenantId, { limit: 1000 });
    if (files?.length) {
      const { error } = await db.storage.from(bucket).remove(files.map((f) => `${tenantId}/${f.name}`));
      if (error) console.error("[delete:storage]", bucket, error.message);
    }
  }
  const { error } = await db.from("tenants").delete().eq("id", tenantId);
  if (error) throw error;
}
