import "server-only";
import { EXAM_BUCKET } from "./examStore";
import { supabaseAdmin } from "./supabase/server";

/** 학원과 딸린 데이터(글·설정·사용 기록·업로드 파일)를 지운다. 결제 기록은 법정 보존을 위해 학원 연결만 끊고 남는다. */
export async function deleteTenantData(tenantId: string) {
  const db = supabaseAdmin();
  const { data: files } = await db.storage.from(EXAM_BUCKET).list(tenantId, { limit: 1000 });
  if (files?.length) {
    const { error } = await db.storage.from(EXAM_BUCKET).remove(files.map((f) => `${tenantId}/${f.name}`));
    if (error) console.error("[delete:storage]", error.message);
  }
  const { error } = await db.from("tenants").delete().eq("id", tenantId);
  if (error) throw error;
}
