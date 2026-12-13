import { requireFeature } from "@/lib/entitlements";
import { CONSULT_NOT_FOUND, consultCtx, ownConsult, CONSULT_BUCKET, roster, STT_READY, transcribe } from "@/lib/consultRun";
import { allow, HOUR, tooMany } from "@/lib/rateLimit";
import { supabaseAdmin } from "@/lib/supabase/server";
import { saveLlmCalls } from "@/lib/usage";

export const runtime = "nodejs";
export const maxDuration = 300;

/** 올린 녹음을 글자로 바꾼다(이미 바꿨으면 다시 부르지 않음 = 비용 한 번). */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await consultCtx(true);
  if ("res" in c) return c.res;
  const { s } = c;
  const consult = await ownConsult(s, (await params).id);
  if (!consult) return CONSULT_NOT_FOUND();
  if (consult.transcript) return Response.json({ transcript: consult.transcript });
  if (!consult.audio_path) return Response.json({ error: "녹음 파일이 없습니다. 보관 기간이 지나 지워졌을 수 있습니다." }, { status: 409 });
  const gate = await requireFeature(s, "consult_notes");
  if (gate) return gate;
  if (!STT_READY) return Response.json({ error: "음성 인식이 설정되지 않았습니다. 「메모로 입력」을 이용해 주세요." }, { status: 501 });
  if (!(await allow(`consult-stt:${s.user.id}`, 20, HOUR))) return tooMany("음성 변환 요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.");

  const dl = await supabaseAdmin().storage.from(CONSULT_BUCKET).download(consult.audio_path);
  if (dl.error) return Response.json({ error: "녹음 파일을 찾지 못했습니다. 다시 올려 주세요." }, { status: 404 });

  try {
    const names = (await roster(s)).map((x) => x.name);
    const { text, call } = await transcribe(dl.data, consult.audio_path.split(".").pop()!, names);
    if (call) await saveLlmCalls([call], { tenantId: s.tenantId, userId: s.user.id });
    if (!text) return Response.json({ error: "녹음에서 말소리를 찾지 못했습니다." }, { status: 422 });
    const { error } = await s.db.from("consults").update({ transcript: text }).eq("id", consult.id);
    if (error) throw error;
    return Response.json({ transcript: text });
  } catch (e) {
    const status = Number((e as { status?: number }).status);
    console.error("[consults:stt]", status, e instanceof Error ? e.message : e);
    const msg =
      status === 401 ? "음성 인식 API 키가 올바르지 않습니다." : status === 429 ? "음성 인식 요청이 많아 잠시 제한되었습니다. 잠시 뒤 다시 시도해 주세요." : status === 413 || status === 400 ? "이 파일은 글자로 바꿀 수 없습니다. 25MB 이하의 m4a·mp3·webm 파일인지 확인해 주세요." : "녹음을 글자로 바꾸지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
    return Response.json({ error: msg }, { status: 502 });
  }
}
