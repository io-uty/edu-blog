// 결제 안내 문자: 날짜(KST)·문구 치환·바이트 계산. 서버(크론·API)와 화면(미리보기)이 같이 쓴다.

export const PLACEHOLDERS = ["학생이름", "학부모이름", "금액", "월", "학원이름", "계좌"] as const;
type Vars = Record<(typeof PLACEHOLDERS)[number], string>;

export const DEFAULT_TEMPLATE = "[{학원이름}] {학부모이름} 학부모님, {학생이름} 학생의 {월}월 학원비 {금액}원 안내드립니다.\n{계좌}";

/** 한국 시간 기준 오늘: 연·월·일, 이달 말일, 기간 키('2026-12') */
export function kstToday(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3600_000);
  const y = k.getUTCFullYear();
  const m = k.getUTCMonth() + 1;
  return { y, m, d: k.getUTCDate(), last: new Date(Date.UTC(y, m, 0)).getUTCDate(), period: `${y}-${String(m).padStart(2, "0")}` };
}

/** 이달 안내일: 말일보다 큰 날(예: 2월의 31일)은 말일로 당긴다 */
export const dueDay = (billingDay: number, last: number) => Math.min(billingDay, last);

export function isDueToday(billingDay: number, now = new Date()) {
  const t = kstToday(now);
  return dueDay(billingDay, t.last) === t.d;
}

/** {치환자}를 값으로 바꾼다. 모르는 {…}는 그대로 둔다. 빈 값 때문에 생긴 겹친 띄어쓰기는 하나로 */
export function fillTemplate(tpl: string, vars: Partial<Vars>): string {
  return tpl
    .replace(/\{([^{}]+)\}/g, (all, k: string) => (k in vars ? (vars[k as keyof Vars] ?? "") : all))
    .replace(/ {2,}/g, " ")
    .trim();
}

/** 문자 길이(EUC-KR 기준): 영문·숫자·기호(ASCII) 1바이트, 한글 등 나머지 2바이트 */
export function smsBytes(text: string): number {
  let n = 0;
  for (const ch of text) n += ch.charCodeAt(0) < 0x80 ? 1 : 2;
  return n;
}
export const smsType = (text: string): "SMS" | "LMS" => (smsBytes(text) > 90 ? "LMS" : "SMS");
export const LMS_MAX_BYTES = 2000;

export interface NoticeStudent {
  name: string;
  parent_name: string | null;
  parent_phone: string | null;
  tuition_amount: number | null;
  billing_day: number | null;
  sms_enabled: boolean;
  status: string;
}

/** 보낼 수 없는 이유(보낼 수 있으면 null) */
export function noticeBlock(s: NoticeStudent): string | null {
  if (s.status !== "active") return "재원생이 아닙니다";
  if (!s.sms_enabled) return "문자 받기가 꺼져 있습니다";
  if (!s.parent_phone) return "학부모 전화번호가 없습니다";
  if (!s.tuition_amount) return "원비가 없습니다";
  return null;
}

export function noticeBody(tpl: string, bankText: string | null, academy: string, s: NoticeStudent, period: string): string {
  return fillTemplate(tpl, {
    학생이름: s.name,
    학부모이름: s.parent_name ?? "",
    금액: (s.tuition_amount ?? 0).toLocaleString("ko-KR"),
    월: String(Number(period.slice(5))),
    학원이름: academy,
    계좌: bankText ?? "",
  });
}

/** 문자 크론 대상 학원: 구독이 살아 있고 요금제에 학생 관리(student_crm)가 있는 곳만. 권한을 확인하지 못한 학원은 보내지 않는다. */
export async function crmTenants(ids: string[], ent: (id: string) => Promise<{ hasAccess: boolean; features: string[] }>): Promise<Set<string>> {
  const ok = new Set<string>();
  await Promise.all(
    ids.map(async (id) => {
      const e = await ent(id).catch(() => null);
      if (e?.hasAccess && e.features.includes("student_crm")) ok.add(id);
    }),
  );
  return ok;
}
