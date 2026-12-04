"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import ConsentChecks, { allAgreed, type Agree } from "./ConsentChecks";

/** 가입 화면을 거치지 않은 계정(구글 로그인 등)에게 필수 동의를 한 번 받는다 */
export default function ConsentGate({ onDone }: { onDone: () => void }) {
  const [agree, setAgree] = useState<Agree>({ terms: false, privacy: false, age14: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="flex flex-1 items-start justify-center overflow-y-auto px-5 py-10">
      <div className="w-full max-w-[460px] rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-8">
        <h2 className="text-[20px] font-bold">시작하기 전에 확인해 주세요</h2>
        <p className="mt-2 text-[14px] text-sub">뚝딱을 이용하려면 아래 필수 항목에 동의해 주세요.</p>
        <div className="mt-4">
          <ConsentChecks value={agree} onChange={setAgree} />
        </div>
        {err && <p className="mt-3 text-[14px] text-err">{err}</p>}
        <button
          className="btn btn-primary mt-5 h-11 w-full"
          disabled={!allAgreed(agree) || busy}
          onClick={async () => {
            setBusy(true);
            const r = await fetch("/api/consent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(agree) }).catch(() => null);
            setBusy(false);
            if (r?.ok) onDone();
            else setErr("저장하지 못했습니다. 다시 시도해 주세요.");
          }}
        >
          {busy && <Loader2 size={15} className="animate-spin" />} 동의하고 시작하기
        </button>
      </div>
    </div>
  );
}
