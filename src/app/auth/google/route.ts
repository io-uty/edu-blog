import { NextResponse } from "next/server";
import { SUPABASE_ENABLED, supabaseUser } from "@/lib/supabase/server";

/** 구글 로그인 시작: Supabase 가 구글 로그인 화면 주소를 주면 그리로 보낸다(PKCE 검증값은 쿠키에 남는다). */
export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  if (!SUPABASE_ENABLED) return NextResponse.redirect(new URL("/login", origin));
  const { data, error } = await (await supabaseUser()).auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${origin}/auth/callback` } });
  if (error || !data.url) {
    console.error("[auth:google]", error?.message);
    return NextResponse.redirect(new URL("/login?error=oauth", origin));
  }
  return NextResponse.redirect(data.url);
}
