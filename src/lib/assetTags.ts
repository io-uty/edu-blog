// 이미지 에셋 분류어. 본문 생성의 image_tags, 에셋 인덱싱(비전 분석), 매칭이 같은 어휘를 쓴다. 의존성 없음(스크립트에서도 import).
export const IMAGE_TAGS = [
  "education", "classroom", "student", "teacher", "book", "study", "lifestyle", "background", "illustration",
  "elementary", "middle_school", "english", "grammar", "vocabulary", "reading", "writing", "speaking", "listening", "exam", "academy", "parent", "calendar", "vacation",
] as const;
export type ImageTag = (typeof IMAGE_TAGS)[number];
export const SUBJECT_TAGS: readonly ImageTag[] = ["elementary", "middle_school", "english", "grammar", "vocabulary", "reading", "writing", "speaking", "listening", "exam", "academy"];
export const ASSET_CATEGORIES = ["education", "classroom", "student", "teacher", "book", "study", "lifestyle", "background", "illustration"] as const;
export const ASSET_MOODS = ["professional", "friendly", "warm", "energetic", "calm"] as const;
export const ASSET_USAGES = ["thumbnail", "section_image", "background", "banner", "card"] as const;
