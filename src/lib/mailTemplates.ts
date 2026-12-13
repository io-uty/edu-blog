// 구독 안내 메일 본문(정보성만, 광고 문구 없음). 서버 밖 의존 없는 순수 함수라 테스트에서 바로 쓴다.

export type SubMailKind = "trial_d3" | "trial_d0" | "paid" | "payment_failed" | "canceled" | "expired";

export interface SubMailData {
  academy: string;
  plan: string;
  amount: number | null; // 원
  date: string | null; // 체험 종료일·다음 결제일·이용 종료일(ISO)
  confirmed?: boolean; // 체험 중 구독 확정 여부
  retryAt?: string | null; // 결제 실패 후 다시 시도할 때(ISO). null 이면 재시도 끝
  reason?: string | null; // 결제 실패 사유
  receiptUrl?: string | null;
  link: string; // 구독·결제 화면
  support?: string | null; // 고객센터 연락처
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const kDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" }) : "";
const won = (n: number | null) => (n == null ? "" : `${n.toLocaleString("ko-KR")}원`);

/** 제목·본문 줄·버튼. 줄은 텍스트 메일과 HTML 메일에 똑같이 쓴다 */
function content(kind: SubMailKind, d: SubMailData): { subject: string; lines: string[]; button: string } {
  const end = kDate(d.date);
  switch (kind) {
    case "trial_d3":
    case "trial_d0": {
      // 크론이 하루 한 번 돌아 '오늘'이 실제로는 내일 새벽일 수 있다: 날짜로만 말한다
      return {
        subject: kind === "trial_d3" ? `[뚝딱] 무료 체험 종료 3일 전 안내(${end} 종료)` : `[뚝딱] 무료 체험이 ${end}에 끝나요`,
        lines: d.confirmed
          ? [`${d.academy}의 ${d.plan} 무료 체험이 ${end}에 끝납니다.`, `구독을 확정해 두셔서 ${end}에 ${won(d.amount)}이 등록한 카드로 결제되고, 이후 매월 같은 날 자동 결제됩니다.`, "원하지 않으면 체험이 끝나기 전에 구독·결제 화면에서 해지할 수 있어요."]
          : [`${d.academy}의 ${d.plan} 무료 체험이 ${end}에 끝납니다.`, "확정하지 않으면 결제되지 않고, 체험이 끝나면 새 글 만들기가 멈춥니다. 이미 만든 글은 계속 볼 수 있어요.", `계속 쓰시려면 구독을 확정해 주세요. 확정하면 ${won(d.amount)}이 결제되고 매월 자동 결제됩니다.`],
        button: d.confirmed ? "구독 확인하기" : "구독 확정하기",
      };
    }
    case "paid":
      return {
        subject: `[뚝딱] ${won(d.amount)} 결제가 완료됐어요`,
        lines: [`${d.academy}의 ${d.plan} 구독료 ${won(d.amount)}이 결제됐습니다.`, end ? `다음 결제일은 ${end}입니다.` : "", d.receiptUrl ? `영수증: ${d.receiptUrl}` : ""].filter(Boolean),
        button: "결제 내역 보기",
      };
    case "payment_failed":
      return {
        subject: "[뚝딱] 구독료 결제가 완료되지 않았어요",
        lines: [
          `${d.academy}의 ${d.plan} 구독료 ${won(d.amount)} 결제에 실패했습니다.${d.reason ? ` (사유: ${d.reason})` : ""}`,
          d.retryAt ? `${kDate(d.retryAt)}에 다시 결제를 시도합니다. 그동안 새 글 만들기가 멈출 수 있어요.` : "다시 시도할 수 있는 횟수가 끝나 구독이 종료됐습니다. 다시 구독하면 이어서 쓸 수 있어요.",
          "카드 한도·유효기간을 확인하거나 다른 카드로 바꿔 주세요.",
        ],
        button: "카드 바꾸기",
      };
    case "canceled":
      return {
        subject: "[뚝딱] 구독 해지가 접수됐어요",
        lines: [end ? `${d.academy}의 ${d.plan} 구독은 ${end}까지 쓸 수 있고, 그 뒤로는 결제되지 않습니다.` : `${d.academy}의 ${d.plan} 구독이 해지됐습니다. 더 이상 결제되지 않습니다.`, end ? "마음이 바뀌면 그 전에 구독·결제 화면에서 해지를 취소할 수 있어요." : ""].filter(Boolean),
        button: "구독 확인하기",
      };
    case "expired":
      return {
        subject: "[뚝딱] 구독 이용 기간이 끝났어요",
        lines: [`${d.academy}의 ${d.plan} 이용 기간이 ${end}에 끝났습니다.`, "새 글 만들기는 멈췄고, 이미 만든 글은 계속 볼 수 있어요. 다시 구독하면 바로 이어서 쓸 수 있습니다."],
        button: "다시 구독하기",
      };
  }
}

export function subscriptionMail(kind: SubMailKind, d: SubMailData): { subject: string; text: string; html: string } {
  const c = content(kind, d);
  const foot = `이 메일은 뚝딱 구독·결제 안내를 위해 보내는 정보성 메일입니다.${d.support ? ` 문의: ${d.support}` : ""}`;
  const text = [...c.lines, "", `${c.button}: ${d.link}`, "", foot].join("\n");
  const html = `<div style="font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;font-size:16px;line-height:1.7;color:#1a1a1a;max-width:560px">
${c.lines.map((l) => `<p style="margin:0 0 12px">${esc(l)}</p>`).join("\n")}
<p style="margin:24px 0"><a href="${esc(d.link)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:#1a1a1a;color:#fff;text-decoration:none;font-weight:600">${esc(c.button)}</a></p>
<p style="margin:24px 0 0;font-size:13px;color:#666">${esc(foot)}</p>
</div>`;
  return { subject: c.subject, text, html };
}

/** 크론 실행 시각 기준으로 체험 종료 안내를 보낼 대상인지: 3일 전(48~72시간 남음)·당일(24시간 안) */
export function trialReminderKind(trialEndsAt: string, now = new Date()): "trial_d3" | "trial_d0" | null {
  const h = (new Date(trialEndsAt).getTime() - now.getTime()) / 3_600_000;
  if (h > 48 && h <= 72) return "trial_d3";
  if (h > 0 && h <= 24) return "trial_d0";
  return null;
}
