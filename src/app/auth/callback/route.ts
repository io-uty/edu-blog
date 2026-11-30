import { NextResponse } from "next/server";
import { supabaseUser } from "@/lib/supabase/server";

/** 구글 로그인·가입 인증 메일 링크가 돌아오는 곳. code 를 세션으로 바꾼다. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const to = (path: string) => NextResponse.redirect(new URL(path, url.origin));
  if (url.searchParams.get("error")) return to("/login?error=oauth");
  if (!code) return to("/login");
  const { error } = await (await supabaseUser()).auth.exchangeCodeForSession(code);
  // 인증 메일을 다른 브라우저(휴대폰 메일 앱 등)에서 열면 세션은 못 만들지만 메일 인증은 이미 끝난 상태다
  if (!error) return to("/");
  return to(url.searchParams.get("from") === "email" ? "/login?confirmed=1" : "/login?error=oauth");
}
