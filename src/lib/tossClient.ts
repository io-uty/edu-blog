"use client";

// 토스페이먼츠 결제창 v2: https://docs.tosspayments.com/sdk/v2/js
// 카드번호·CVC 는 토스 결제창에만 입력된다(우리 화면·서버를 거치지 않음).
declare global {
  interface Window {
    TossPayments?: (clientKey: string) => {
      payment: (o: { customerKey: string }) => {
        requestPayment: (o: Record<string, unknown>) => Promise<void>;
        requestBillingAuth: (o: { method: "CARD"; successUrl: string; failUrl: string; customerEmail?: string }) => Promise<void>;
      };
    };
  }
}

export function loadSdk(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.TossPayments) return resolve();
    const s = document.createElement("script");
    s.src = "https://js.tosspayments.com/v2/standard";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("sdk"));
    document.head.appendChild(s);
  });
}

/** 카드 등록(빌링 인증) 결제창을 연다. 성공하면 successUrl 로 이동한다. */
export async function openCardRegistration(o: { clientKey: string; customerKey: string; successUrl: string; failUrl: string; customerEmail?: string | null }) {
  await loadSdk();
  const pay = window.TossPayments!(o.clientKey).payment({ customerKey: o.customerKey });
  await pay.requestBillingAuth({ method: "CARD", successUrl: o.successUrl, failUrl: o.failUrl, ...(o.customerEmail ? { customerEmail: o.customerEmail } : {}) });
}
