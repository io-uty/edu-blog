import { describe, expect, it } from "vitest";
import { subscriptionMail, trialReminderKind } from "@/lib/mailTemplates";

// 구독 안내 메일: 보낼 때 고르기, 확정 여부·재시도 여부에 따른 문구, HTML 이스케이프
const base = { academy: "해법<영어>", plan: "BASIC", amount: 29000, date: "2026-12-20T00:00:00Z", link: "https://x.test/#/billing" };

describe("체험 종료 안내 시점(하루 한 번 크론)", () => {
  const now = new Date("2026-12-13T00:00:00Z");
  const at = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString();
  it("48~72시간 남으면 3일 전, 24시간 안이면 당일, 나머지는 보내지 않음", () => {
    expect(trialReminderKind(at(72), now)).toBe("trial_d3");
    expect(trialReminderKind(at(49), now)).toBe("trial_d3");
    expect(trialReminderKind(at(48), now)).toBeNull();
    expect(trialReminderKind(at(30), now)).toBeNull();
    expect(trialReminderKind(at(24), now)).toBe("trial_d0");
    expect(trialReminderKind(at(1), now)).toBe("trial_d0");
    expect(trialReminderKind(at(0), now)).toBeNull();
    expect(trialReminderKind(at(-5), now)).toBeNull();
  });
});

describe("메일 문구", () => {
  it("확정 안 한 체험은 결제되지 않는다고 알리고, 확정한 체험은 결제 금액·날짜를 알린다", () => {
    const no = subscriptionMail("trial_d0", { ...base, confirmed: false });
    expect(no.text).toContain("확정하지 않으면 결제되지 않고");
    expect(no.subject).toContain("2026년 12월 20일");
    const yes = subscriptionMail("trial_d3", { ...base, confirmed: true });
    expect(yes.text).toContain("29,000원이 등록한 카드로 결제");
  });
  it("결제 실패: 재시도 일정이 있으면 날짜, 없으면 구독 종료", () => {
    expect(subscriptionMail("payment_failed", { ...base, retryAt: "2026-12-16T00:00:00Z", reason: "한도 초과" }).text).toMatch(/2026년 12월 16일에 다시 결제를 시도.*/);
    expect(subscriptionMail("payment_failed", { ...base, retryAt: null }).text).toContain("구독이 종료됐습니다");
  });
  it("학원 이름 같은 입력값은 HTML 로 해석되지 않는다", () => {
    const m = subscriptionMail("paid", base);
    expect(m.html).toContain("해법&lt;영어&gt;");
    expect(m.html).not.toContain("<영어>");
    expect(m.text).toContain("해법<영어>");
  });
  it("해지: 남은 기간이 없으면 바로 해지 문구", () => {
    expect(subscriptionMail("canceled", { ...base, date: null }).text).toContain("구독이 해지됐습니다");
    expect(subscriptionMail("canceled", base).text).toContain("2026년 12월 20일까지 쓸 수 있고");
  });
});
