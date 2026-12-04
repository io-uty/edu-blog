import { z } from "zod";
import { recordConsent } from "@/lib/consent";
import { getSession, UNAUTHORIZED } from "@/lib/supabase/server";

/** 필수 동의 기록(구글 가입 등 가입 화면을 거치지 않은 계정). 약관 버전과 시각을 남긴다. */
export async function POST(req: Request) {
  const s = await getSession();
  if (!s) return UNAUTHORIZED();
  const p = z.object({ terms: z.literal(true), privacy: z.literal(true), age14: z.literal(true) }).safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: "필수 항목에 모두 동의해 주세요." }, { status: 400 });
  return (await recordConsent(s.user.id)) ? Response.json({ ok: true }) : Response.json({ error: "저장하지 못했습니다." }, { status: 500 });
}
