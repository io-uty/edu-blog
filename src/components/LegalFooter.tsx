import Link from "next/link";
import type { AppSettings } from "@/lib/appSettings";

/** 사업자·고객센터 정보(관리자 설정값만, 비어 있으면 표시하지 않음)와 정책 링크 */
export default function LegalFooter({ s }: { s: Pick<AppSettings, "business" | "support"> }) {
  const b = s.business;
  const items = [
    b.company && `상호 ${b.company}`,
    b.ceo && `대표 ${b.ceo}`,
    b.reg_no && `사업자등록번호 ${b.reg_no}`,
    b.mail_order_no && `통신판매업 신고 ${b.mail_order_no}`,
    b.address && `주소 ${b.address}`,
    b.privacy_officer && `개인정보 보호책임자 ${b.privacy_officer}`,
  ].filter(Boolean);
  const sup = [s.support.email && `이메일 ${s.support.email}`, s.support.phone && `전화 ${s.support.phone}`, s.support.hours].filter(Boolean);
  return (
    <footer className="mx-auto mt-8 w-full max-w-[720px] space-y-2 px-2 text-[12px] leading-5 text-sub">
      <nav className="flex flex-wrap gap-x-4 gap-y-1 font-semibold text-ink">
        <Link href="/pricing">요금제</Link>
        <Link href="/terms">이용약관</Link>
        <Link href="/privacy">개인정보 처리방침</Link>
        <Link href="/billing-policy">구독·결제·환불 안내</Link>
        {s.support.url && <a href={s.support.url} target="_blank" rel="noreferrer">고객 문의</a>}
      </nav>
      {sup.length > 0 && <p>고객센터 · {sup.join(" · ")}</p>}
      {items.length > 0 && <p>{items.join(" | ")}</p>}
    </footer>
  );
}
