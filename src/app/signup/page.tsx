"use client";

import ConsentChecks, { allAgreed, type Agree } from "@/components/ConsentChecks";
import { useState } from "react";
import { Loader2, MailCheck } from "lucide-react";
import GoogleButton from "@/components/GoogleButton";
import Logo from "@/components/Logo";
import { useLock } from "@/lib/useLock";

// 회원가입: 아이디·이메일·비밀번호 → 인증 메일의 링크를 눌러야 로그인된다. 구글로도 가입할 수 있다.
function Field({ label, id, hint, children }: { label: string; id: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-sub">{hint}</p>}
    </div>
  );
}

export default function SignupPage() {
  const [f, setF] = useState({ loginId: "", email: "", password: "", password2: "" });
  const [agree, setAgree] = useState<Agree>({ terms: false, privacy: false, age14: false });
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState(""); // 인증 메일을 보낸 주소
  const [run, busy] = useLock();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (f.password !== f.password2) return setError("비밀번호가 서로 다릅니다.");
    if (!allAgreed(agree)) return setError("필수 약관에 모두 동의해 주세요.");
    return run(async () => {
      setError("");
      const r = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginId: f.loginId, email: f.email, password: f.password, agree }),
      }).catch(() => null);
      const j = (await r?.json().catch(() => ({}))) as { error?: string; confirm?: boolean } | undefined;
      if (!r?.ok) return setError(r ? (j?.error ?? "가입하지 못했습니다.") : "서버에 연결하지 못했습니다.");
      if (!j?.confirm) return void (window.location.href = "/");
      setSentTo(f.email);
    });
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg2 px-4 py-8">
      <div className="w-full max-w-[400px] rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-8">
        <Logo />
        {sentTo ? (
          <div className="mt-6" role="status">
            <MailCheck size={28} className="text-brand" />
            <h1 className="mt-3 text-[20px] font-bold">인증 메일을 보냈어요</h1>
            <p className="mt-2 text-[14px] leading-6 text-sub">
              <b className="font-semibold text-ink">{sentTo}</b> 로 보낸 메일의 링크를 누르면 가입이 끝납니다. 메일이 안 보이면 스팸함도 확인해 주세요.
            </p>
            <a className="btn btn-primary mt-6 h-11 w-full justify-center" href="/login">
              로그인 화면으로
            </a>
          </div>
        ) : (
          <>
            <h1 className="mt-5 text-[20px] font-bold">회원가입</h1>
            <form className="mt-4 space-y-3" onSubmit={submit}>
              <Field label="아이디" id="loginId" hint="영문/숫자/_ 4~20자">
                <input
                  id="loginId"
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  pattern="[A-Za-z0-9_]{4,20}"
                  title="영문/숫자/_ 4~20자"
                  className="field"
                  value={f.loginId}
                  onChange={set("loginId")}
                  autoFocus
                />
              </Field>
              <Field label="이메일" id="email" hint="가입 확인 메일을 보내 드려요">
                <input id="email" type="email" required autoComplete="email" className="field" value={f.email} onChange={set("email")} />
              </Field>
              <Field label="비밀번호" id="pw" hint="8자 이상">
                <input id="pw" type="password" required minLength={8} autoComplete="new-password" className="field" value={f.password} onChange={set("password")} />
              </Field>
              <Field label="비밀번호 확인" id="pw2">
                <input id="pw2" type="password" required minLength={8} autoComplete="new-password" className="field" value={f.password2} onChange={set("password2")} />
              </Field>
              <ConsentChecks value={agree} onChange={setAgree} />
              <button className="btn btn-primary h-11 w-full" disabled={busy || !allAgreed(agree)}>
                {busy && <Loader2 size={15} className="animate-spin" />} 가입하기
              </button>
            </form>
            {error && <p role="status" className="mt-4 text-[14px] leading-6 text-err">{error}</p>}
            <GoogleButton />
            <p className="mt-6 text-center text-[14px] text-sub">
              이미 계정이 있나요?{" "}
              <a className="font-semibold text-ink underline underline-offset-2" href="/login">
                로그인
              </a>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
