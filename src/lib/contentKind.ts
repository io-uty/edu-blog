// 글의 목적 유형(시험 분석·모집 홍보 등). 템플릿 라인 자동 선택에 쓴다.
// LLM 분석(plan.content_types, 기획 단계에서 함께 나옴 — 추가 호출 없음)과 본문 규칙 신호를 합친다.
// 제목 낱말만으로 정하지 않도록 규칙 신호는 소제목·문단·목록·표에서만 센다.
import { LENGTH_TIERS, type LengthTier } from "@/config/rules";
import type { Draft } from "./schemas";

export const CONTENT_KINDS = ["시험 분석", "학습 정보", "커리큘럼 소개", "학원 소개", "학부모 안내", "모집 홍보", "학습 사례", "교육 칼럼"] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];
export type KindScore = { kind: ContentKind; score: number };

const SIGNALS: Record<ContentKind, RegExp> = {
  "시험 분석": /시험 범위|출제|난이도|기출|문항|배점|서술형|등급컷|오답|변별/g,
  "학습 정보": /공부법|학습법|복습|암기|순서대로|습관|풀이|개념|단어장|독해/g,
  "커리큘럼 소개": /커리큘럼|교육 과정|수업 구성|단계별|레벨|주차|진도|반 편성|수업에서는/g,
  "학원 소개": /교육 철학|우리 학원|강사진|관리 시스템|학원의 특징|소개합니다/g,
  "학부모 안내": /학부모|가정에서|자녀|공지|안내드립니다|준비물|일정을|통신/g,
  "모집 홍보": /모집|신청|접수|선착순|개강|정원|수강생|등록 방법|문의/g,
  "학습 사례": /학생은|처음에는|달라졌|변화|그 결과|사례|후기/g,
  "교육 칼럼": /교육과정 개편|제도|정책|흐름|전망|생각해 볼|사회/g,
};

const KINDS = new Set<string>(CONTENT_KINDS);

const TIER_OF: Partial<Record<string, keyof typeof LENGTH_TIERS>> = { "학부모 안내": "notice", "시험 분석": "expert", "교육 칼럼": "expert" };
/** 글의 주 목적(기획 단계 content_types 첫 번째)에 맞는 권장 분량. 모르면 일반 교육 정보 기준 */
export const lengthTarget = (kinds?: string[] | null): LengthTier => LENGTH_TIERS[TIER_OF[kinds?.[0] ?? ""] ?? "info"];

// 글의 대상 학령. 템플릿 그림이 특정 나이대를 그린 라인(유아 등원 등)을 엉뚱한 글에 붙이지 않는 데 쓴다.
export const AGES = ["유아", "초등", "중등", "고등", "성인"] as const;
export type Age = (typeof AGES)[number];
const AGE_RE: Record<Age, RegExp> = {
  유아: /유치원|어린이집|유아|첫 등원|미취학/,
  초등: /초등|초[1-6](?!\d)|예비 ?초/,
  중등: /중학|중등|중[1-3](?!\d)|예비 ?중/,
  고등: /고등학|고등부|고[1-3](?!\d)|수능|모의고사|예비 ?고/,
  성인: /직장인|성인|대학생|편입|토익/,
};

/** 주제·제목·도입·소제목에 나온 대상 학령(여러 개일 수 있음, 없으면 빈 배열) */
export function audienceOf(d: Draft, topic = ""): Age[] {
  const text = [topic, d.title, ...d.introduction, ...d.sections.map((s) => s.heading)].join("\n");
  return AGES.filter((a) => AGE_RE[a].test(text));
}

/** 점수 높은 순. 첫 번째가 주 유형. llm: 기획 단계에서 LLM이 고른 유형(본문 기준). */
export function classifyContent(d: Draft, llm?: string[] | null): KindScore[] {
  const body = [
    ...d.introduction,
    ...d.sections.flatMap((s) => [s.heading, ...s.paragraphs, ...(s.bullets ?? []), ...(s.table ? [s.table.headers.join(" "), ...s.table.rows.flat()] : [])]),
    ...d.conclusion,
  ].join("\n");
  const score = new Map<ContentKind, number>();
  for (const k of CONTENT_KINDS) score.set(k, Math.min(3, (body.match(SIGNALS[k]) ?? []).length / 2));
  // 정보 구조: 표는 분석·비교, 날짜·시간이 든 목록은 안내·모집
  if (d.sections.some((s) => s.table)) score.set("시험 분석", score.get("시험 분석")! + 0.5);
  if (d.sections.some((s) => s.bullets?.some((b) => /\d+\s*(월|일|시|주)|요일/.test(b)))) {
    score.set("학부모 안내", score.get("학부모 안내")! + 1);
    score.set("모집 홍보", score.get("모집 홍보")! + 0.5);
  }
  // LLM 판단이 규칙보다 우선(첫 유형 +5, 다음 +2): 규칙 점수만으로 LLM 의 주 유형을 뒤집지 않게
  (llm ?? []).filter((k): k is ContentKind => KINDS.has(k)).slice(0, 3).forEach((k, i) => score.set(k, score.get(k)! + (i === 0 ? 5 : 2)));
  return [...score].map(([kind, s]) => ({ kind, score: s })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
}
