// 요금제 기능 키·상태 라벨(화면·서버 공용). 실제 권한 판정은 서버(DB current_entitlement)가 한다.

export const FEATURES = {
  ai_blog: "AI 블로그 글 생성",
  brand_curriculum: "학원별 교육과정·브랜드 정보 적용",
  templates: "템플릿 사용",
  editor: "콘텐츠 편집·미리보기",
  auto_publish: "자동 발행",
  publish_history: "발행 이력 관리",
  season_planning: "시즌별 마케팅 콘텐츠 기획",
  monthly_calendar: "월간 콘텐츠 발행 계획",
  topic_recommend: "키워드·주제 추천",
  batch_generate: "여러 콘텐츠 일괄 생성",
  analytics: "콘텐츠 성과 분석",
  ai_suggestions: "AI 기반 개선 제안",
  extra_images: "추가 이미지 생성",
  premium_templates: "고급 템플릿",
  student_crm: "학생 명단·학원비 안내 문자",
  consult_notes: "학부모 상담 기록 정리",
} as const;
export type Feature = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as Feature[];

export type SubStatus = "trialing" | "active" | "past_due" | "canceled" | "expired" | "pending" | "none";

export const STATUS_LABEL: Record<SubStatus, string> = {
  trialing: "무료 체험 중",
  active: "구독 중",
  past_due: "결제 실패·미납",
  canceled: "해지 예약(기간 끝까지 이용)",
  expired: "이용 기간 만료",
  pending: "구독 확정 대기",
  none: "구독 전",
};

/** 서버 /api/billing 응답의 현재 구독 */
export interface Entitlement {
  subscriptionId: string | null;
  planId: string | null;
  planName: string | null;
  status: SubStatus;
  hasAccess: boolean;
  features: Feature[];
  periodStart: string | null;
  periodEnd: string | null;
  price: number | null;
  cancelAtPeriodEnd: boolean;
  nextPlanId: string | null;
  mode: "test" | "live" | null;
  legacy: boolean;
  usage: { content: { used: number; limit: number | null }; image: { used: number; limit: number | null } };
}

export interface PublicPlan {
  id: string;
  name: string;
  price: number | null; // null = 가격 미정(판매 전)
  content_limit: number | null;
  image_limit: number | null;
  entitlements: Feature[];
  active: boolean;
}

/** 402 응답 코드 */
export const PLAN_REQUIRED = "PLAN_REQUIRED"; // 지금 요금제에 없는 기능
export const SUBSCRIPTION_REQUIRED = "SUBSCRIPTION_REQUIRED"; // 구독·체험이 없거나 끝남

export const won = (n: number | null | undefined) => (n == null ? "가격 미정" : `${n.toLocaleString()}원`);

export function daysLeft(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86_400_000));
}
