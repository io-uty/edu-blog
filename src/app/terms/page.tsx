import type { Metadata } from "next";
import { getSettings } from "@/lib/appSettings";
import LegalFooter from "@/components/LegalFooter";
import { LegalShell, LegalText } from "@/components/LegalDoc";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "이용약관 - 뚝딱" };

export default async function TermsPage() {
  const s = await getSettings();
  return (
    <div className="min-h-dvh bg-bg2 px-4 py-8">
      <LegalShell title="서비스 이용약관" version={s.legal.version} since={s.legal.effective_date}>
        <LegalText text={s.legal.terms} />
      </LegalShell>
      <LegalFooter s={s} />
    </div>
  );
}
