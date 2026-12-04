import { z } from "zod";
import { SUPABASE_ENABLED, supabaseAdmin, supabaseUser } from "@/lib/supabase/server";
import { HOUR, allow, clientIp, tooMany } from "@/lib/rateLimit";
import { recordConsent } from "@/lib/consent";

const Body = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  loginId: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{4,20}$/),
  password: z.string().min(8).max(72),
  agree: z.object({ terms: z.literal(true), privacy: z.literal(true), age14: z.literal(true) }),
});
const bad = (error: string, status: number) => Response.json({ error }, { status });

/** 가입: 아이디·이메일·비밀번호. 인증 메일의 링크를 눌러야 로그인된다(Supabase "Confirm email"). 아이디 중복은 DB 제약이 최종 보증. */
export async function POST(req: Request) {
  if (!SUPABASE_ENABLED) return bad("서버 설정이 필요합니다.", 503);
  if (!(await allow(`signup:ip:${clientIp(req)}`, 5, HOUR))) return tooMany("가입 시도가 너무 많습니다. 1시간 뒤 다시 시도해 주세요.");
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success)
    return bad(p.error.issues.some((i) => i.path[0] === "agree") ? "필수 약관에 모두 동의해 주세요." : "입력한 내용을 확인해 주세요. 아이디는 영문 소문자·숫자·_ 4~20자, 비밀번호는 8자 이상입니다.", 400);
  const { email, loginId, password } = p.data;

  const admin = supabaseAdmin();
  // 인증 메일을 보내기 전에 아이디부터 확인한다(쓸 수 없는 가입에 메일이 나가지 않게)
  const { data: taken } = await admin.from("profiles").select("user_id").eq("login_id", loginId).maybeSingle();
  if (taken) return bad("이미 사용 중인 아이디입니다.", 409);

  const db = await supabaseUser();
  const { data: u, error } = await db.auth.signUp({ email, password, options: { emailRedirectTo: `${new URL(req.url).origin}/auth/callback?from=email` } });
  const dup = bad("이미 가입된 이메일입니다. 로그인하거나 구글로 계속해 주세요.", 409);
  if (error) {
    if (/registered|exists/i.test(error.message)) return dup;
    console.error("[auth:signup]", error.message);
    return bad("가입하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", 500);
  }
  // 이미 가입된 이메일이면 Supabase 는 identities 가 빈 사용자를 돌려준다(가입 여부 노출 방지 동작)
  if (!u.user?.identities?.length) return dup;

  const { error: pe } = await admin.from("profiles").insert({ user_id: u.user.id, email, login_id: loginId });
  if (pe) {
    await admin.auth.admin.deleteUser(u.user.id);
    if (pe.code === "23505") return bad("이미 사용 중인 아이디입니다.", 409);
    console.error("[auth:signup]", pe.code, pe.message);
    return bad("가입하지 못했습니다. 잠시 뒤 다시 시도해 주세요.", 500);
  }
  await recordConsent(u.user.id);
  // 메일 인증을 끈 프로젝트면 바로 로그인된 상태(session 있음)
  return Response.json({ ok: true, confirm: !u.session });
}
