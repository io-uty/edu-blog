"use client";

import { ArrowRight } from "lucide-react";
import type { UsageInfo } from "@/lib/billingTypes";
import { daysLeft, STATUS_LABEL, type SubStatus } from "@/lib/plans";
import type { DocRecord } from "@/lib/store";
import { FollowUpsToday } from "./ConsultsView";
import type { Route } from "./Studio";
import { PageHeader } from "./ui";

const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("ko-KR", { month: "long", day: "numeric" }) : "-");
const short = (ts: number) => new Date(ts).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });

/** 학원 운영자의 첫 화면: 지금 상태·이번 달 현황·다음에 할 일 */
export default function HomeView({ docs, usage, cloud, tenantName, go }: { docs: DocRecord[]; usage: UsageInfo | null; cloud: boolean; tenantName: string; go: (r: Route) => void }) {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const published = docs.filter((d) => d.status === "published_confirmed");
  const drafts = docs.filter((d) => d.status !== "published_confirmed");
  const createdThisMonth = docs.filter((d) => d.createdAt >= monthStart).length;
  const publishedThisMonth = published.filter((d) => (d.publishedAt ?? 0) >= monthStart).length;
  const status = (usage?.status ?? "none") as SubStatus;
  const access = !!usage?.plan;
  const trialDays = status === "trialing" ? daysLeft(usage?.expiresAt) : null;
  const open = (d: DocRecord) => go(d.status === "published_confirmed" ? { name: "publish", id: d.id } : { name: "edit", id: d.id });

  const steps = [
    { done: true, label: "학원 정보 등록", action: () => go({ name: "settings" }) },
    ...(cloud ? [{ done: status !== "none", label: "요금제 선택 · 무료 체험 시작", action: () => go({ name: "billing" }) }] : []),
    { done: docs.length > 0, label: "첫 블로그 글 만들기", action: () => go({ name: "compose" }) },
    { done: published.length > 0, label: "네이버 블로그에 발행", action: () => (drafts[0] ? go({ name: "publish", id: drafts[0].id }) : go({ name: "compose" })) },
  ];
  const nextStep = steps.find((s) => !s.done);

  const latest = drafts[0];
  const today = now.toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "long" });
  const planLine = !cloud
    ? null
    : !access
      ? { text: `${usage?.plan?.name ?? "요금제를 아직 고르지 않았어요"} · ${STATUS_LABEL[status]}`, cta: status === "none" ? "무료 체험 시작" : "구독하고 계속 쓰기", warn: true }
      : trialDays !== null
        ? { text: `${usage!.plan!.name} 무료 체험 ${trialDays}일 남음 (${date(usage?.expiresAt)} 종료)`, cta: trialDays <= 3 ? "구독 확정하기" : null, warn: trialDays <= 3 }
        : { text: `${usage!.plan!.name} · 이번 기간 ${usage!.content.used}/${usage!.content.limit ?? "무제한"}편 사용${status === "active" && usage?.expiresAt ? ` · 다음 결제 ${date(usage.expiresAt)}` : ""}`, cta: null, warn: false };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="홈" />
      <div className="flex-1 overflow-auto">
        <div className="mx-auto w-full max-w-[760px] px-5 py-10 md:px-8">
          <p className="text-[14px] text-sub">{today}</p>
          <h2 className="mt-1 text-[26px] font-bold leading-snug tracking-[-0.01em]">{tenantName ? `${tenantName} 블로그` : "학원 블로그"}</h2>
          <p className="mt-2 text-[15px] text-sub">
            이번 달 {createdThisMonth}편을 썼고 {publishedThisMonth}편을 올렸어요.{drafts.length > 0 && ` 마무리할 글이 ${drafts.length}편 있어요.`}
          </p>

          {/* 다음 할 일 하나 */}
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button className="btn btn-primary h-12 px-6 text-[16px]" onClick={() => go({ name: "compose" })}>
              새 글 쓰기
            </button>
            {latest && (
              <button className="btn h-12 max-w-full px-5 text-[15px]" onClick={() => open(latest)}>
                <span className="text-sub">이어서 쓰기</span>
                <span className="max-w-[260px] truncate">{latest.draft.title || latest.topic}</span>
              </button>
            )}
          </div>

          {nextStep && (
            <p className="mt-5 text-[14px] text-sub">
              처음 설정 {steps.filter((x) => x.done).length}/{steps.length} 완료 · 다음은{" "}
              <button className="font-semibold text-brand-dark underline underline-offset-4" onClick={nextStep.action}>
                {nextStep.label}
              </button>
            </p>
          )}

          {cloud && <FollowUpsToday />}

          {planLine && (
            <div className={`mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 border-l-2 py-1 pl-4 text-[14px] ${planLine.warn ? "border-warn" : "border-line"}`}>
              <span className="flex-1">{planLine.text}</span>
              {planLine.cta ? (
                <button className="font-semibold text-brand-dark underline underline-offset-4" onClick={() => go({ name: "billing" })}>
                  {planLine.cta}
                </button>
              ) : (
                <button className="text-sub underline underline-offset-4 hover:text-ink" onClick={() => go({ name: "billing" })}>
                  구독·결제
                </button>
              )}
            </div>
          )}

          {/* 최근 글 */}
          <section className="mt-12">
            <div className="flex items-baseline justify-between border-b border-ink/80 pb-2">
              <h3 className="text-[16px] font-bold">최근 글</h3>
              {docs.length > 0 && (
                <button className="flex items-center gap-1 text-[14px] text-sub hover:text-ink" onClick={() => go({ name: "list" })}>
                  전체 {docs.length}편 <ArrowRight size={14} />
                </button>
              )}
            </div>
            {docs.length === 0 ? (
              <p className="py-8 text-[15px] text-sub">아직 쓴 글이 없어요. 주제만 정하면 학원 정보를 넣어 초안과 이미지까지 만들어 드려요.</p>
            ) : (
              <ul>
                {docs.slice(0, 7).map((d) => {
                  const done = d.status === "published_confirmed";
                  return (
                    <li key={d.id} className="border-b border-line">
                      <button className="group flex w-full items-center gap-4 py-3.5 text-left" onClick={() => open(d)}>
                        <span className="w-12 shrink-0 text-[13px] tabular-nums text-sub">{short(d.updatedAt)}</span>
                        <span className="min-w-0 flex-1 truncate text-[15px] group-hover:underline group-hover:underline-offset-4">{d.draft.title || d.topic}</span>
                        <span className={`shrink-0 text-[13px] ${done ? "text-ok" : "text-sub"}`}>{done ? "발행함" : "작성 중"}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <button className="mt-8 text-[14px] text-sub underline underline-offset-4 hover:text-ink" onClick={() => go({ name: "settings" })}>
            학원 정보·블로그 설정
          </button>
        </div>
      </div>
    </div>
  );
}
