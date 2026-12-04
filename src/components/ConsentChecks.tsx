"use client";

/** 가입 필수 동의(이용약관·개인정보 처리방침·만 14세 이상). 값은 서버에 버전과 함께 기록된다. */
export type Agree = { terms: boolean; privacy: boolean; age14: boolean };
export const allAgreed = (a: Agree) => a.terms && a.privacy && a.age14;

export default function ConsentChecks({ value, onChange }: { value: Agree; onChange: (a: Agree) => void }) {
  const row = (k: keyof Agree, label: React.ReactNode) => (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.checked })} />
      <span>{label}</span>
    </label>
  );
  return (
    <fieldset className="space-y-1.5 rounded-xl bg-bg2 p-3 text-[13px] leading-5">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={allAgreed(value)} onChange={(e) => onChange({ terms: e.target.checked, privacy: e.target.checked, age14: e.target.checked })} /> 모두 동의
      </label>
      {row("terms", <>[필수] <a className="underline" href="/terms" target="_blank">이용약관</a> 동의</>)}
      {row("privacy", <>[필수] <a className="underline" href="/privacy" target="_blank">개인정보 수집·이용</a> 동의</>)}
      {row("age14", "[필수] 만 14세 이상입니다")}
    </fieldset>
  );
}
