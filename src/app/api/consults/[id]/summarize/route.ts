import { requireFeature } from "@/lib/entitlements";
import { CONSULT_NOT_FOUND, consultCtx, ownConsult, roster, summarizeConsult } from "@/lib/consultRun";
import { toUserMessage, withLlmCalls } from "@/lib/llm";
import { allow, HOUR, tooMany } from "@/lib/rateLimit";
import { saveLlmCalls } from "@/lib/usage";

export const runtime = "nodejs";
export const maxDuration = 120;

/** 상담 글자·메모를 학생별 초안으로 정리한다. 저장하지 않는다(원장이 확인 화면에서 고친 뒤 PUT 으로 저장). */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await consultCtx(true);
  if ("res" in c) return c.res;
  const { s } = c;
  const consult = await ownConsult(s, (await params).id);
  if (!consult) return CONSULT_NOT_FOUND();
  const text = consult.transcript ?? consult.raw_memo;
  if (!text) return Response.json({ error: "정리할 내용이 없습니다. 녹음을 먼저 글자로 바꿔 주세요." }, { status: 409 });
  const gate = await requireFeature(s, "consult_notes");
  if (gate) return gate;
  if (!(await allow(`consult-sum:${s.user.id}`, 40, HOUR))) return tooMany("정리 요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.");

  const run = await withLlmCalls(async () => summarizeConsult(text, await roster(s), consult.consulted_at));
  await saveLlmCalls(run.calls, { tenantId: s.tenantId, userId: s.user.id });
  if (!run.result) {
    console.error("[consults:summary]", run.error);
    return Response.json({ error: toUserMessage(run.error) }, { status: 502 });
  }
  return Response.json({ notes: run.result, text, consulted_at: consult.consulted_at, channel: consult.channel });
}
