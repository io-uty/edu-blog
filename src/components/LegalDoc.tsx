import Logo from "./Logo";

/** 관리자가 입력한 약관 본문을 그대로(줄바꿈 유지) 보여 준다. 비어 있으면 준비 중 안내. HTML 로 해석하지 않는다. */
export function LegalText({ text }: { text: string }) {
  if (!text.trim()) return <p className="rounded-2xl bg-bg2 p-4 text-[15px] text-sub">내용을 준비하고 있습니다. 정식 출시 전에 이곳에 게시됩니다.</p>;
  return <div className="whitespace-pre-wrap text-[15px] leading-7 text-ink">{text}</div>;
}

export function LegalShell({ title, version, since, children }: { title: string; version?: string; since?: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-[720px] rounded-3xl border border-line bg-white p-6 shadow-sm sm:p-10">
      <Logo />
      <h1 className="mt-6 text-[26px] font-bold">{title}</h1>
      {(version || since) && <p className="mt-2 text-[14px] text-sub">{[version && `버전 ${version}`, since && `시행일 ${since}`].filter(Boolean).join(" · ")}</p>}
      <div className="mt-6 space-y-6">{children}</div>
    </main>
  );
}
