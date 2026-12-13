import { describe, expect, it } from "vitest";
import { missingForSale } from "@/lib/appSettings";

// 판매 전 필수 표기: 하나라도 비면 실결제를 열지 않는다
const full = {
  business: { company: "뚝딱", ceo: "홍길동", reg_no: "123-45-67890", mail_order_no: "2026-서울-0001", address: "서울", privacy_officer: "홍길동" },
  support: { email: "help@example.com", phone: "", hours: "", url: "" },
  legal: { version: "1", effective_date: "2026-12-18", terms: "약관", privacy: "", billing: "결제", refund: "환불" },
};

describe("판매 전 필수 설정", () => {
  it("모두 있으면 빠진 것 없음", () => expect(missingForSale(full)).toEqual([]));
  it("공백만 있거나 빠진 항목을 알려 준다", () => {
    const s = { ...full, business: { ...full.business, mail_order_no: "  " }, support: { ...full.support, email: "" }, legal: { ...full.legal, refund: "" } };
    expect(missingForSale(s)).toEqual(["통신판매업 신고번호", "고객센터 연락처", "환불 기준"]);
  });
});
