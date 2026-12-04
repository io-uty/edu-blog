import { IS_MOCK, MODEL, pingApi } from "@/lib/llm";
import { allow, tooMany } from "@/lib/rateLimit";
import { getSession, SUPABASE_ENABLED } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// ?check=1 이면 실제로 API를 호출해 키 유효성까지 확인한다(비용이 들므로 로그인 사용자만, 횟수 제한).
export async function GET(req: Request) {
  const base = { mock: IS_MOCK, model: IS_MOCK ? null : MODEL, illustration: !!process.env.OPENAI_API_KEY };
  if (new URL(req.url).searchParams.get("check") === "1") {
    if (SUPABASE_ENABLED) {
      const s = await getSession();
      if (!s) return Response.json(base);
      if (!(await allow(`status-check:${s.user.id}`, 30, 3600))) return tooMany();
    }
    const r = await pingApi();
    return Response.json({ ...base, ...r });
  }
  return Response.json(base);
}
