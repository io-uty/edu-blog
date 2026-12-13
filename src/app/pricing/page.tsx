import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { getSettings } from "@/lib/appSettings";
import LegalFooter from "@/components/LegalFooter";
import Logo from "@/components/Logo";
import { FEATURES, won, type Feature } from "@/lib/plans";
import { SUPABASE_ENABLED, supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "요금제 - 뚝딱", description: "학원 블로그 마케팅을 대신 준비해 주는 뚝딱 요금제" };

export default async function PricingPage() {
  const s = await getSettings();
  const plans = SUPABASE_ENABLED
    ? ((await supabaseAdmin().from("plans").select("id, name, price, content_limit, image_limit, sms_limit, entitlements, active").eq("kind", "subscription").order("sort")).data ?? [])
    : [];
  const basicKeys: string[] = plans.find((p) => p.id === "basic")?.entitlements ?? [];
  const lim = (n: number | null) => (n === null ? "무제한" : n.toLocaleString());
  return (
    <div className="min-h-dvh bg-bg2 px-4 py-10">
      <main className="mx-auto w-full max-w-[880px]">
        <Logo />
        <h1 className="mt-6 text-[28px] font-bold leading-tight">학원 블로그, 주제만 정하면 발행까지</h1>
        <p className="mt-2 text-[16px] text-sub">
          학원 정보는 한 번만 등록하면 모든 글에 반영됩니다.
          {s.trial.enabled && ` 요금제를 고르고 ${s.trial.days}일 동안 무료로 써 보세요. 체험이 끝나도 자동으로 결제되지 않습니다.`}
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {plans.map((p) => (
            <section key={p.id} className="flex flex-col rounded-3xl border border-line bg-white p-6">
              <h2 className="text-[20px] font-bold">{p.name}</h2>
              <p className="mt-1 text-[26px] font-extrabold">
                {won(p.price)}
                {p.price != null && <span className="text-[15px] font-medium text-sub"> / 월</span>}
              </p>
              {p.price != null && (
                <p className="text-[13px] text-sub">
                  매월 글 {lim(p.content_limit)}편 · AI 이미지 {lim(p.image_limit)}장 · 안내 문자 {lim(p.sms_limit)}건
                </p>
              )}
              <ul className="mt-4 flex-1 space-y-2 text-[15px]">
                {(p.id === "plus" ? ["BASIC의 모든 기능", ...(p.entitlements as string[]).filter((f) => !basicKeys.includes(f)).map((f) => FEATURES[f as Feature])] : (p.entitlements as string[]).map((f) => FEATURES[f as Feature])).map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <Check size={16} className="mt-1 shrink-0 text-ok" /> {t}
                  </li>
                ))}
              </ul>
              <Link className="btn btn-primary mt-5 h-11 w-full" href="/signup">
                {p.active && p.price != null ? (s.trial.enabled ? "무료 체험 시작" : "시작하기") : "출시 알림 받기 · 가입하기"}
              </Link>
            </section>
          ))}
        </div>
        <p className="mt-6 text-[13px] text-sub">
          결제·해지·환불 기준은 <Link className="underline" href="/billing-policy">구독·결제·환불 안내</Link>에서 확인할 수 있습니다.
        </p>
      </main>
      <LegalFooter s={s} />
    </div>
  );
}
