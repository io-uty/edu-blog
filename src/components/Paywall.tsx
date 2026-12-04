"use client";

import { useEffect, useRef } from "react";
import { Sparkles } from "lucide-react";
import type { UsageInfo } from "@/lib/billingTypes";

/** 글을 더 만들 수 없을 때(구독 전·체험 종료·미납·한도 소진) 작성 화면 대신 보여주는 안내. 결제는 구독·결제 화면에서. */
export default function Paywall({ usage, onGo, onSeen }: { usage: UsageInfo | null; onGo: () => void; onSeen: () => void }) {
  const seen = useRef(false);
  useEffect(() => {
    if (!seen.current) {
      seen.current = true;
      onSeen();
    }
  }, [onSeen]);
  const status = usage?.status ?? "none";
  const quota = !!usage?.plan; // 이용 중인데 한도를 다 씀
  const [title, body, cta] = quota
    ? ["이번 기간 생성 한도를 모두 썼어요", "다음 결제일에 한도가 다시 채워집니다. PLUS 로 바꾸면 더 많이 만들 수 있어요.", "요금제 보기"]
    : status === "pending"
      ? ["무료 체험이 끝났어요", "구독을 확정하면 바로 이어서 만들 수 있어요. 지금까지 만든 글은 그대로 보고 편집·발행할 수 있습니다.", "구독 확정하기"]
      : status === "past_due"
        ? ["결제가 완료되지 않았어요", "카드를 확인하거나 다른 카드로 바꾸면 바로 다시 쓸 수 있어요.", "결제 수단 확인"]
        : status === "expired"
          ? ["이용 기간이 끝났어요", "다시 구독하면 이어서 만들 수 있어요. 만든 글은 그대로 남아 있습니다.", "다시 구독하기"]
          : ["요금제를 고르고 무료 체험을 시작하세요", "카드를 등록하면 7일 동안 선택한 요금제의 모든 기능을 무료로 쓸 수 있어요. 체험이 끝나도 자동으로 결제되지 않습니다.", "무료 체험 시작"];
  return (
    <div className="flex flex-1 items-start justify-center overflow-y-auto px-5 py-10">
      <div className="w-full max-w-[560px] rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-8">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-brand">
          <Sparkles size={24} />
        </div>
        <h2 className="mt-4 text-[22px] font-bold leading-snug">{title}</h2>
        <p className="mt-2 text-[15px] leading-7 text-sub">{body}</p>
        <button className="btn btn-primary mt-6 h-11 w-full" onClick={onGo}>
          {cta}
        </button>
      </div>
    </div>
  );
}
