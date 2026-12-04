import type { Metadata } from "next";
import { getSettings } from "@/lib/appSettings";
import LegalFooter from "@/components/LegalFooter";
import { LegalShell, LegalText } from "@/components/LegalDoc";
import { SUPABASE_ENABLED, supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "구독·결제·환불 안내 - 뚝딱" };

/** 서비스가 실제로 동작하는 방식(코드로 보장되는 사실)은 자동으로 표시하고, 환불 기준 등 정책 본문은 관리자가 입력한다 */
export default async function BillingPolicyPage() {
  const s = await getSettings();
  const plans = SUPABASE_ENABLED ? ((await supabaseAdmin().from("plans").select("name, price, active").eq("kind", "subscription").order("sort")).data ?? []) : [];
  return (
    <div className="min-h-dvh bg-bg2 px-4 py-8">
      <LegalShell title="구독·결제·무료 체험·환불 안내" version={s.legal.version} since={s.legal.effective_date}>
        <section>
          <h2 className="text-[18px] font-bold">요금제와 결제 방식</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] leading-7">
            {plans.map((p) => (
              <li key={p.name}>
                {p.name}: {p.price != null ? `월 ${p.price.toLocaleString()}원` : "가격 준비 중"}
              </li>
            ))}
            <li>구독은 한 달 단위로, 첫 결제일과 같은 날짜에 등록한 카드로 매월 자동결제됩니다.</li>
            <li>결제 금액과 다음 결제일은 &apos;구독·결제&apos; 화면에 항상 표시됩니다.</li>
            <li>요금제를 바꾸면 다음 결제일부터 적용되고, 그날 바뀐 금액으로 결제됩니다(무료 체험 중에는 바로 바뀝니다).</li>
            <li>카드번호·CVC 는 토스페이먼츠 결제창에만 입력되며 뚝딱은 저장하지 않습니다.</li>
          </ul>
        </section>
        <section>
          <h2 className="text-[18px] font-bold">무료 체험</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] leading-7">
            <li>
              {s.trial.enabled ? `요금제를 고르고 카드를 등록하면 ${s.trial.days}일 동안 선택한 요금제의 기능을 무료로 이용할 수 있습니다.` : "지금은 무료 체험을 신청할 수 없습니다."}
            </li>
            <li>무료 체험은 계정당 한 번입니다.</li>
            <li>
              <b>체험이 끝나도 자동으로 결제되지 않습니다.</b> 계속 이용하려면 이용자가 금액과 결제일을 확인한 뒤 직접 구독을 확정해야 하며, 확정한 때에만 결제됩니다.
            </li>
            <li>체험 기간 중 언제든 해지할 수 있고, 해지해도 체험 종료일까지 이용할 수 있습니다.</li>
          </ul>
        </section>
        <section>
          <h2 className="text-[18px] font-bold">해지</h2>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] leading-7">
            <li>&apos;구독·결제&apos; 화면에서 언제든 해지할 수 있으며, 해지하면 다음 결제일부터 결제되지 않습니다.</li>
            <li>해지해도 이미 결제한 기간이 끝날 때까지 이용할 수 있고, 그 전에는 해지를 취소할 수 있습니다.</li>
            <li>이용 기간이 끝나도 만든 글은 그대로 보고 편집할 수 있습니다(새 글 생성은 구독이 필요합니다).</li>
          </ul>
        </section>
        <section>
          <h2 className="text-[18px] font-bold">결제 실패</h2>
          <p className="mt-3 text-[15px] leading-7">
            정기결제가 실패하면 새 글 만들기가 잠기고, 카드를 바꾸거나 다시 결제하면 바로 풀립니다.
            {s.billing_policy.retry_days.length > 0 && ` 자동 재시도는 실패 후 ${s.billing_policy.retry_days.join("일, ")}일 뒤에 하며, 모두 실패하면 구독이 만료됩니다.`}
          </p>
        </section>
        <section>
          <h2 className="text-[18px] font-bold">구독·결제 약관</h2>
          <div className="mt-3">
            <LegalText text={s.legal.billing} />
          </div>
        </section>
        <section>
          <h2 className="text-[18px] font-bold">환불 기준</h2>
          <div className="mt-3">
            <LegalText text={s.legal.refund} />
          </div>
        </section>
      </LegalShell>
      <LegalFooter s={s} />
    </div>
  );
}
