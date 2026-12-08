// 업종·학원과 무관한 공통 작성 규칙. 학원별 값(이름·지역·태그 등)은 여기에 두지 않는다.

/** 모든 학원 글에서 쓰지 않는 표현(학원별 금지 표현은 학원 설정에서 추가) */
export const BANNED_PHRASES = [
  "알아보겠습니다",
  "알아볼게요",
  "도움이 되셨기를",
  "도움이 되셨으면",
  "지금부터 자세히",
  "살펴보겠습니다",
  "결론적으로 매우 중요",
  "합격률이 높아",
  "무조건 합격",
  "100% 합격",
  "반드시 합격",
  "합격 보장",
  "성적 보장",
  "점수 보장",
  "상위 노출",
  "이번 포스팅",
  "함께 알아",
  "정리해 보았습니다",
  "마무리하며",
  "결론적으로",
  "이 글에서는",
];

// 글 목적별 권장 분량(인사말·태그 제외, 공백 포함). 채워야 할 양이 아니라 기준: 다 전했으면 짧아도 된다.
export const LENGTH_TIERS = {
  notice: { min: 300, max: 600, paragraphs: "1~2", label: "간단한 공지·안내" },
  info: { min: 600, max: 1000, paragraphs: "1~2", label: "일반 교육 정보·홍보" },
  expert: { min: 1000, max: 1500, paragraphs: "1~3", label: "시험 분석·전문 교육 정보" },
} as const;
export type LengthTier = (typeof LENGTH_TIERS)[keyof typeof LENGTH_TIERS];
export const TOPIC_HASHTAG_COUNT = 3; // AI가 만드는 주제 태그 수(고정·지역 태그는 학원 설정에서 붙임)
export const SECTION_RANGE = { min: 3, max: 4 };
export const MAX_TABLES = 2;
