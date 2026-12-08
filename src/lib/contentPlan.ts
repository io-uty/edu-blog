import "server-only";
// 추천 주제 → DB 근거 모으기 → 기획안(LLM 1회) → 사용자 확인·수정 → 본문(LLM 1회, 별도 윤문 호출 없음)
// 프롬프트에는 이 주제와 관련된 DB 값만 넣는다(교육과정 전체·무관한 학년·다른 학교는 넣지 않음).
import { z } from "zod";
import { IMAGE_TAGS } from "./assetTags";
import { examFacts, type ExamResultRow } from "./examAnalysis";
import { LEVEL_LABEL } from "./academy";
import { JSON_ONLY } from "./prompt/common";
import { CONTENT_TYPE_RULE } from "./prompts";
import type { Level, Recommendation } from "./recommend";
import { AnalysisSchema, DraftSchema, PlanSchema, type Analysis } from "./schemas";
import type { TenantSession } from "./supabase/server";

const CURRICULUM_SOURCE = "교육부 고시 제2022-33호 [별책 14] 영어과 교육과정(국가교육위원회 고시 제2024-3호 일부개정 포함)";
const NEIS_SOURCE = "NEIS 학사일정(교육정보 개방 포털)";
const SCHOOL_NAME: Record<Level, string> = { elementary: "초등학교", middle: "중학교", high: "고등학교" };

export interface Fact { fact: string; source: string; ref: string }
export interface Evidence {
  facts: Fact[]; // A 유형(공식 확인): 성취기준 원문·학사일정·교육과정 수치
  academy: string[]; // 학원이 입력한 정보(그대로만 사용)
  ids: { kind: "standard" | "school_event" | "exam_result" | "academy_curriculum" | "academy_program"; id: string }[];
}

/** 추천 카드 + 주제에 필요한 교육과정 요소(어휘 수·권장 언어 형식·적용 시기·평가 지침)만 골라 근거를 만든다 */
export async function collectEvidence(db: TenantSession["db"], r: Recommendation): Promise<Evidence> {
  const facts: Fact[] = r.standards.map((s) => ({ fact: `${s.code} ${s.text}`, source: `${CURRICULUM_SOURCE} 성취기준 원문`, ref: s.code }));
  const ids: Evidence["ids"] = r.standards.map((s) => ({ kind: "standard" as const, id: s.id }));
  if (r.exam) {
    const when = r.exam.start === r.exam.end ? r.exam.start : `${r.exam.start}~${r.exam.end}`;
    facts.push({ fact: `${r.exam.schoolName}${r.grades.length === 1 ? ` ${r.grades[0]}학년` : ""} ${r.exam.title}: ${when}`, source: NEIS_SOURCE, ref: "NEIS" });
    if (r.exam.id) ids.push({ kind: "school_event", id: r.exam.id });
  }

  // 학원이 확인한 시험지 분석만 사실 근거로(비율·시험지에서 직접 센 반복 유형). 추정·확인 전 분석은 넣지 않는다.
  if (r.examAnalysis?.verified) {
    const { data: res } = await db
      .from("exam_analysis_results")
      .select("total_question_count, multiple_choice_ratio, written_question_ratio, grammar_ratio, vocabulary_ratio, reading_ratio, recurring_patterns, evidence_status")
      .eq("id", r.examAnalysis.resultId)
      .maybeSingle();
    if (res) {
      for (const fact of examFacts(res as ExamResultRow, r.examAnalysis.label)) facts.push({ fact, source: "학원이 제공하고 확인한 학교 시험지 분석", ref: "시험분석" });
      ids.push({ kind: "exam_result", id: r.examAnalysis.resultId });
    }
  }

  const level: Level = r.level === "both" ? "middle" : r.level;
  const want = `${r.title} ${r.structure.join(" ")}`;
  const { data: subs, error } = await db
    .from("curriculum_subjects")
    .select("id, school_level, course_name, grade_from, grade_to, curriculum_versions!inner(status), curriculum_subject_grades(grade, effective_from)")
    .eq("subject_name", "영어")
    .eq("curriculum_versions.status", "active");
  if (error) throw error;
  let mine = (subs ?? []).filter((s) => s.school_level === level && r.grades.some((g) => g >= s.grade_from && g <= s.grade_to));
  if (level === "high") {
    // 고등은 한 학년에 과목이 여러 개 → 주제 성취기준이 속한 과목과 학원 커리큘럼 과목만 쓴다(전 과목 자료를 섞지 않는다)
    const { data: own, error: e2 } = r.standards.length
      ? await db.from("achievement_standards").select("curriculum_units!inner(subject_id)").in("id", r.standards.map((x) => x.id))
      : { data: [], error: null };
    if (e2) throw e2;
    const subjectIds = new Set((own ?? []).map((x) => (x.curriculum_units as unknown as { subject_id: string }).subject_id));
    const courses = new Set(r.curricula.map((c) => c.course).filter(Boolean));
    mine = mine.filter((s) => subjectIds.has(s.id) || courses.has(s.course_name));
  }
  const subIds = mine.map((s) => s.id);
  if (subIds.length) {
    const [els, guides] = await Promise.all([
      db.from("learning_elements").select("element_type, element_name, description").in("subject_id", subIds).in("element_type", ["content", "language_form"]),
      /수행평가|평가|말하기|쓰기/.test(want)
        ? db.from("evaluation_guides").select("content").in("subject_id", subIds).eq("kind", "evaluation").ilike("content", "%표현 영역%").limit(2)
        : Promise.resolve({ data: [] as { content: string }[], error: null }),
    ]);
    if (els.error || guides.error) throw els.error ?? guides.error;
    for (const e of els.data ?? []) {
      if (e.element_type === "content" && /어휘|단어|중등 영어가 달라|초등과 중등/.test(want))
        facts.push({ fact: `${e.element_name}: ${e.description}`, source: `${CURRICULUM_SOURCE} [별표 3]`, ref: "별표3" });
    }
    if (/문법|언어 형식|서술형/.test(want)) {
      // 범주마다 첫 예문 하나씩, 최대 6개(표 전체를 넣지 않는다. 실측: 12개면 본문 입력이 크게 는다)
      const seen = new Set<string>();
      for (const e of els.data ?? []) {
        if (e.element_type !== "language_form" || seen.has(e.description ?? "") || seen.size >= 6) continue;
        seen.add(e.description ?? "");
        facts.push({ fact: `${(e.description ?? "").replace("[별표 4] ", "")}: ${e.element_name}`, source: `${CURRICULUM_SOURCE} [별표 4] ${SCHOOL_NAME[level]} 학습 시작 권장 언어 형식`, ref: "별표4" });
      }
    }
    for (const g of guides.data ?? []) facts.push({ fact: g.content, source: `${CURRICULUM_SOURCE} 평가 방법`, ref: "평가" });
    if (/교육과정|2027/.test(want))
      for (const s of mine)
        for (const g of s.curriculum_subject_grades as { grade: number; effective_from: string }[])
          facts.push({ fact: `${SCHOOL_NAME[level]} ${g.grade}학년${s.course_name ? ` ${s.course_name}` : ""} 2022 개정 교육과정 적용: ${g.effective_from}부터`, source: "국가교육위원회 고시 제2024-3호 부칙", ref: "부칙" });
  }

  const academy: string[] = [];
  for (const c of r.curricula) {
    academy.push(`${c.grade}학년${c.course ? ` ${c.course}` : ""} 커리큘럼${c.textbook ? ` / 교재: ${c.textbook}` : ""}${c.programName ? ` / 프로그램: ${c.programName}` : ""}`);
    ids.push({ kind: "academy_curriculum", id: c.id });
  }
  for (const p of r.programs) {
    academy.push(`학원 프로그램: ${p.name}`);
    ids.push({ kind: "academy_program", id: p.id });
  }
  return { facts, academy, ids };
}

/** 학원 커리큘럼 상세(교재·목표·수업 방식)는 학원이 입력한 값 그대로 붙인다 */
export async function academyDetails(db: TenantSession["db"], r: Recommendation): Promise<string[]> {
  const ids = r.curricula.map((c) => c.id);
  const pids = r.programs.map((p) => p.id);
  const [cs, ps] = await Promise.all([
    ids.length ? db.from("academy_curricula").select("grade, textbook, publisher, learning_stage, lesson_goal, teaching_method").in("id", ids) : Promise.resolve({ data: [] }),
    pids.length ? db.from("academy_programs").select("program_name, category, description, strengths").in("id", pids) : Promise.resolve({ data: [] }),
  ]);
  const out: string[] = [];
  for (const c of (cs.data ?? []) as Record<string, string | number | null>[]) {
    const parts = [["교재", c.textbook], ["출판사", c.publisher], ["학습 단계", c.learning_stage], ["수업 목표", c.lesson_goal], ["수업 방식", c.teaching_method]].filter(([, v]) => v);
    if (parts.length) out.push(`${c.grade}학년 커리큘럼 — ${parts.map(([k, v]) => `${k}: ${v}`).join(" / ")}`);
  }
  for (const p of (ps.data ?? []) as { program_name: string; category: string | null; description: string | null; strengths: string[] }[]) {
    out.push(`프로그램 '${p.program_name}'${p.category ? `(${p.category})` : ""}${p.description ? ` — ${p.description}` : ""}${p.strengths.length ? ` / 강점: ${p.strengths.join(", ")}` : ""}`);
  }
  return out;
}

// ── 기획안 ──
export const PlanOutSchema = z.object({
  analysis: AnalysisSchema.omit({ verified_facts: true, facts_needed: true, can_write_without_sources: true }),
  plan: PlanSchema,
  content_purpose: z.string(),
  education_points: z.array(z.object({ point: z.string(), ref: z.string() })).min(1).max(5),
  exam_data_use: z.string(),
  academy_link: z.string(),
});
export type PlanOut = z.infer<typeof PlanOutSchema>;

// omitFacts: 본문 단계에서는 사실 목록이 이미 verified_facts 로 가므로 규칙만 붙인다
const evidenceBlock = (e: Evidence, omitFacts = false) =>
  [
    "[DB에서 확인된 자료 — 이것만 공식 사실(A 유형)로 쓸 수 있다]",
    ...(omitFacts ? [] : e.facts).map((f) => `- (${f.ref}) ${f.fact}  〔출처: ${f.source}〕`),
    e.academy.length ? "\n[학원이 입력한 정보 — 적힌 그대로만 쓰고 보충하지 않는다]" : "[학원이 입력한 커리큘럼·프로그램 정보: 없음 — 학원 수업 내용·교재·프로그램을 지어내지 않는다]",
    ...e.academy.map((a) => `- ${a}`),
    "\n[자료가 없는 것]",
    e.facts.some((f) => f.ref === "시험분석")
      ? "- 학교 시험: 출제 비율·반복 유형은 위 (시험분석) 사실만 쓴다(학원 제공 자료이므로 '이전 시험을 분석해 보면'처럼 쓰고 특정 문제를 옮겨 적지 않는다). 이번 시험 범위·문항은 추측하지 말고 학교 공지로 확인하도록 안내한다."
      : "- 학교별 시험 범위·출제 경향·문항 유형·배점: 등록된(확인된) 시험 자료가 없다. 추측해서 쓰지 말고, 범위는 '학교 공지·교과서 단원에서 확인하세요'로 안내한다.",
    "- 웹 검색은 하지 않는다. 위 목록에 없는 제도·일정·수치는 쓰지 않는다.",
  ].join("\n");

export function planPrompt(r: Recommendation, e: Evidence, memo?: string) {
  return `아래 추천 주제로 네이버 블로그 글의 기획안을 만드세요. 본문은 아직 쓰지 않습니다.

주제: ${r.title}
콘텐츠 유형: ${r.contentType}
대상: ${r.level === "both" ? "초·중·고" : LEVEL_LABEL[r.level]} ${r.grades.length === 1 ? `${r.grades[0]}학년` : `${r.grades[0]}~${r.grades[r.grades.length - 1]}학년`} 학생과 학부모
마케팅 목적: ${r.marketingGoal}
학부모 관심사(뚝딱 기획 데이터): ${r.parentConcerns.join(" / ")}
권장 구성(뚝딱 기획 데이터, 바꿔도 됨): ${r.structure.join(" → ")}
${memo ? `현장 메모(학원이 적은 사실 — 이 이상 지어내지 않는다): ${memo}\n` : ""}
${evidenceBlock(e)}

[기획 규칙]
- 교육과정 근거는 성취기준을 그대로 인용하지 말고, 학부모가 이해할 말로 풀되 의미를 바꾸지 않는다. 어느 소주제에 어떤 근거를 쓰는지 education_points.ref 에 (괄호 안 표시)로 적는다. 일반적인 학습 조언이면 ref 는 "일반".
- exam_data_use: 학사일정 근거가 있으면 어떻게 쓸지(일정·남은 기간만), 없으면 "학교 시험 자료 없음 — 일정·범위는 학교 공지로 확인 안내".
- academy_link: 학원 입력 정보가 있으면 마무리에서 어떻게 연결할지, 없으면 "학원 정보 미입력 — 마무리에서 상담 안내만".
- 제목: "[핵심 키워드 구]｜[독자의 고민을 푸는 구체적 내용]" 형식. 학교명·학년이 주제에 있으면 넣는다. 과장·낚시 금지.
- 소주제 3~4개, 서로 다른 정보. analysis.academy_angle 은 학원 입력 정보 범위 안에서만.
${CONTENT_TYPE_RULE}

JSON 형식:
{
  "analysis": { "core_topic": "", "target_reader": "", "reader_problem": "", "search_intent": "", "main_keyword": "", "sub_keywords": [""], "core_message": "", "academy_angle": "" },
  "plan": { "title_candidates": ["","",""], "recommended_title": "", "intro_message": "", "sections": [{ "heading": "", "key_point": "", "use_table": false, "use_example": true }], "closing_message": "", "keyword_plan": "", "content_types": [""] },
  "content_purpose": "이 글로 학원이 얻으려는 것(마케팅 목적과 연결)",
  "education_points": [{ "point": "글에서 전할 교육 정보", "ref": "근거 표시" }],
  "exam_data_use": "",
  "academy_link": ""
}
${JSON_ONLY}`;
}

/** 저장된 기획안 → 기존 본문 프롬프트가 쓰는 분석/기획 형식. DB 근거를 verified_facts 로 넘긴다(웹 검색 결과 자리). */
export function toAnalysis(o: PlanOut, e: Evidence): Analysis {
  return {
    ...o.analysis,
    verified_facts: e.facts.map((f) => ({ fact: f.fact, source: f.source })),
    facts_needed: [],
    can_write_without_sources: true,
  };
}

// ── 본문(한 번의 호출로 글 + 요약·키워드·이미지 태그·근거 표시) ──
export const DraftPlusSchema = DraftSchema.extend({
  summary: z.array(z.string()).min(2).max(4),
  content_purpose: z.string(),
  target_audience: z.string(),
  keywords: z.array(z.string()).min(1).max(8),
  image_tags: z.array(z.object({ section_index: z.number().int().min(-1), tags: z.array(z.enum(IMAGE_TAGS)).min(1).max(5) })).max(6),
  evidence_references: z.array(z.object({ ref: z.string(), section_index: z.number().int().min(-1) })).max(20),
});
export type DraftPlus = z.infer<typeof DraftPlusSchema>;

/** 모델이 표시 형식 "(별표4)"를 그대로 옮겨 쓰는 경우가 있어 근거 표시를 정규화하고, 준 근거에 없는 표시는 버린다 */
export function cleanRefs(refs: DraftPlus["evidence_references"], e: Evidence) {
  const allowed = new Set(e.facts.map((f) => f.ref));
  return refs.map((r) => ({ ...r, ref: r.ref.trim().replace(/^\((.*)\)$/, "$1") })).filter((r) => allowed.has(r.ref));
}

// 사실 근거는 분석의 verified_facts 로 이미 넘어가므로 여기서는 학원 정보와 '자료 없음' 규칙만 붙인다(같은 근거 중복 전송 방지)
export const DRAFT_EXTRA = (e: Evidence) => `
[근거 표시] verified_facts 의 각 사실은 다음 표시로 가리킨다: ${e.facts.map((f, i) => `${i + 1}=${f.ref}`).join(", ")}
${evidenceBlock(e, true).split("\n").slice(1).join("\n")}

[추가 출력 — 같은 JSON 에 함께]
- summary: 글의 핵심 요약 2~4문장(본문 문장 반복 금지).
- content_purpose, target_audience: 기획안과 같게 한 줄씩.
- keywords: 네이버 검색 키워드 3~8개.
- image_tags: 썸네일(section_index=-1)과 소주제(0부터)마다 어울리는 이미지 태그 1~5개. 허용 값: ${IMAGE_TAGS.join(", ")}.
- evidence_references: 본문에서 [DB에서 확인된 자료]를 쓴 곳마다 { "ref": 괄호 안 표시를 괄호 없이(예: "[9영02-10]", "NEIS", "별표4"), "section_index": 소주제 번호(도입 -1) }.
- 교육과정을 언급할 때는 "2022 개정 영어과 교육과정에서는 ~"처럼 출처 기관을 문장 안에서 밝힌다. 성취기준 코드를 본문에 그대로 노출하지 않는다.`;
