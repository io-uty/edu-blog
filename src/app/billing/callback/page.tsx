"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import Logo from "@/components/Logo";

type State = { s: "working" } | { s: "done"; msg: string } | { s: "error"; msg: string };

const DONE: Record<string, string> = {
  trial: "무료 체험이 시작되었습니다. 바로 첫 글을 만들어 보세요.",
  subscribe: "결제가 완료되어 구독이 시작되었습니다.",
  change_card: "결제 카드를 바꿨습니다.",
};

// 토스 카드 등록(빌링 인증) 결과가 돌아오는 곳: authKey·customerKey 를 서버에 보내 빌링키를 발급·저장한다.
export default function BillingCallback() {
  const [st, setSt] = useState<State>({ s: "working" });
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const p = new URLSearchParams(window.location.search);
    const intentId = p.get("intent") ?? "";
    if (p.get("fail")) {
      // 토스가 돌려준 메시지는 그대로 보여 주지 않는다(사용자가 취소한 경우가 대부분)
      setSt({ s: "error", msg: p.get("code") === "PAY_PROCESS_CANCELED" ? "카드 등록을 취소했습니다." : "카드를 등록하지 못했습니다. 다시 시도해 주세요." });
      return;
    }
    const authKey = p.get("authKey") ?? "";
    const customerKey = p.get("customerKey") ?? "";
    if (!intentId || !authKey || !customerKey) return setSt({ s: "error", msg: "카드 등록 정보를 확인할 수 없습니다." });
    (async () => {
      const r = await fetch("/api/billing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "complete", intentId, authKey, customerKey }) }).catch(() => null);
      const j = await r?.json().catch(() => ({}));
      if (r?.status === 401) return (window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      if (r?.ok && j?.ok) {
        const msg = j.already ? "이미 처리된 요청입니다." : j.kind === "change_card" && j.charged === false && j.message ? `카드는 바꿨지만 결제하지 못했습니다: ${j.message}` : (DONE[j.kind] ?? "완료되었습니다.");
        setSt({ s: "done", msg });
        setTimeout(() => (window.location.href = j.kind === "trial" ? "/#/compose" : "/#/billing"), 2200);
      } else setSt({ s: "error", msg: j?.error || "처리하지 못했습니다." });
    })();
  }, []);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg2 px-4">
      <div className="w-full max-w-[420px] rounded-3xl border border-line bg-white p-8 text-center shadow-sm">
        <div className="flex justify-center">
          <Logo />
        </div>
        {st.s === "working" && (
          <p className="mt-6 flex items-center justify-center gap-2 text-sub">
            <Loader2 size={16} className="animate-spin" /> 카드 등록을 확인하는 중…
          </p>
        )}
        {st.s === "done" && (
          <>
            <CheckCircle2 className="mx-auto mt-6 text-ok" size={36} />
            <p className="mt-3 text-[15px]">{st.msg}</p>
          </>
        )}
        {st.s === "error" && (
          <>
            <p className="mt-6 text-[15px] text-err">{st.msg}</p>
            <Link className="btn btn-primary mt-5 h-11 w-full" href="/#/billing">
              구독·결제로 돌아가기
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
