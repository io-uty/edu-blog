// 콘텐츠 주제 추천(규칙 기반, LLM 호출 없음). Score = 0.30S + 0.25C + 0.20T + 0.15P + 0.10M (각 0~100)
// S 학교·시험 관련성 / C 학원 커리큘럼 적합성 / T 시즌 / P 학부모 관심(학년) / M 마케팅 목적.
// 추천 이유는 DB 값으로만 조립한다. 근거가 부족하면 점수 상한을 둔다(UNVERIFIED 40, PARTIAL 70).

export type Level = "elementary" | "middle" | "high";
export type EventType = "midterm" | "final" | "listening_test" | "mock_exam" | "csat" | "semester_start" | "vacation_start" | "vacation_end";

export interface Topic {
  id: string;
  title: string;
  school_level: Level | "both";
  grade_from: number;
  grade_to: number;
  content_type: string;
  parent_concerns: string[];
  marketing_goal: string;
  recommended_structure: string[];
  recommended_months: number[];
  timing: "before_exam" | "after_exam" | "vacation" | "new_semester" | "any" | null;
  requires_school_data: boolean;
  event_types: EventType[];
  standards: { id: string; code: string; text: string }[];
}
export interface School { id: string; name: string; type: Level }
export interface Target { school: School; grade: number | null }
export interface SchoolEvent { id?: string; schoolId: string; title: string; type: EventType; grade: number | null; semester: number | null; start: string; end: string }
export interface Curriculum { id: string; level: Level; grade: number; course?: string | null; textbook: string | null; programName: string | null; standardIds: string[] }
export interface Program { id: string; name: string; level: Level | null; gradeFrom: number | null; gradeTo: number | null }
/** 학원이 올린 시험지의 분석 결과(학원 전용 자료). verified=false 면 이유에만 '확인 전'으로 보이고 글 근거로는 쓰지 않는다. */
export interface ExamInfo {
  resultId: string;
  schoolId: string;
  grade: number;
  year: number;
  label: string;
  verified: boolean;
  total: number;
  written: number;
  grammar: number;
}
export interface Filters { level?: Level; grade?: number; schoolId?: string; type?: string; goal?: string }
export interface Ctx {
  today: string; // YYYY-MM-DD (한국 날짜)
  academyName: string;
  levels: Level[]; // 학원 정보에서 고른 학교급
  targets: Target[];
  events: SchoolEvent[];
  curricula: Curriculum[];
  programs: Program[];
  exams?: ExamInfo[];
}

export type Evidence = "VERIFIED" | "PARTIAL" | "UNVERIFIED";
export interface Recommendation {
  key: string;
  topicId: string;
  title: string;
  contentType: string;
  appContentType: string;
  level: Level | "both";
  grades: number[];
  school: School | null;
  exam: (SchoolEvent & { schoolName: string; daysLeft: number }) | null;
  examAnalysis: ExamInfo | null;
  curricula: Curriculum[];
  programs: Program[];
  standards: Topic["standards"];
  structure: string[];
  parentConcerns: string[];
  marketingGoal: string;
  reasons: string[];
  needsInput: string[];
  publishOn: string;
  score: number;
  parts: { S: number; C: number; T: number; P: number; M: number };
  evidence: Evidence;
}

export const CONTENT_TYPE_LABEL: Record<string, string> = {
  education_info: "교육 정보형",
  school_exam: "학교 시험 분석형",
  learning_strategy: "학습 전략형",
  curriculum_intro: "커리큘럼 소개형",
  parent_guide: "학부모 안내형",
  recruitment: "모집·시즌 안내형",
};
export const MARKETING_GOALS = ["신규 상담 유도", "재원생 신뢰", "시험 대비반 모집", "방학 특강 모집", "신학기 모집", "전문성 인지"];

/** 기존 글 생성 화면의 콘텐츠 유형(영어학원)으로 바꾼다 */
export function appContentType(t: Pick<Topic, "content_type" | "title">): string {
  if (t.content_type === "school_exam") return "내신 대비";
  if (t.content_type === "curriculum_intro" || t.content_type === "recruitment") return "학원 소식";
  if (/문법|서술형/.test(t.title)) return "영어 문법";
  if (/독해|본문|읽기/.test(t.title)) return "영어 독해";
  return "학습 습관/학부모 가이드";
}

const DAY = 864e5;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * DAY).toISOString().slice(0, 10);
const md = (d: string) => `${Number(d.slice(5, 7))}월 ${Number(d.slice(8, 10))}일`;
export const shortSchool = (n: string) => n.replace(/^서울/, "").replace(/초등학교$/, "초").replace(/중학교$/, "중").replace(/고등학교$/, "고");
const EXAM_NAME: Partial<Record<EventType, string>> = { midterm: "중간고사", final: "기말고사", listening_test: "영어듣기평가", csat: "대학수학능력시험" };
// 학력평가·모의평가는 회차·주관이 행사명에 있어 NEIS 행사명을 그대로 쓴다
const examName = (e: SchoolEvent) => (e.type === "mock_exam" ? e.title : e.type === "csat" ? EXAM_NAME.csat! : `${e.semester ? `${e.semester}학기 ` : ""}${EXAM_NAME[e.type] ?? e.title}`);
const inRange = (g: number, from: number | null, to: number | null) => (from == null || g >= from) && (to == null || g <= to);

/** 주제의 시기(timing) 기준으로 이 행사가 지금 알릴 만한지, 며칠 남았는지 */
function window(timing: Topic["timing"], e: SchoolEvent, today: string): number | null {
  if (timing === "after_exam") {
    const since = days(e.end, today);
    return since >= 0 && since <= 21 ? -since : null;
  }
  const until = days(today, e.start);
  return until >= 0 && until <= 45 ? until : null;
}

function sScore(timing: Topic["timing"], daysLeft: number) {
  if (timing === "after_exam") return 90;
  if (timing === "before_exam") return daysLeft <= 14 ? 100 : daysLeft <= 30 ? 85 : 65;
  return 80;
}

function publishOn(timing: Topic["timing"], e: SchoolEvent | null, today: string) {
  if (!e || timing === "after_exam") return today;
  const lead = timing === "before_exam" ? 14 : 21; // 시험은 2주 전, 방학·개학은 3주 전
  const d = addDays(e.start, -lead);
  return d < today ? today : d;
}

export function recommend(topics: Topic[], ctx: Ctx, f: Filters = {}): Recommendation[] {
  const month = Number(ctx.today.slice(5, 7));
  const out: Recommendation[] = [];
  const taught = new Set<string>([
    ...ctx.targets.filter((t) => t.grade).map((t) => `${t.school.type}${t.grade}`),
    ...ctx.curricula.map((c) => `${c.level}${c.grade}`),
  ]);

  for (const topic of topics) {
    if (f.type && topic.content_type !== f.type) continue;
    if (f.goal && topic.marketing_goal !== f.goal) continue;
    const levels: Level[] = topic.school_level === "both" ? ctx.levels : [topic.school_level];
    const needsSchool = /\{학교\}|\{시험\}/.test(topic.title) || topic.requires_school_data;

    // 후보: (학교 행사 × 학년) 또는 학교 없는 일반 주제
    type Cand = { school: School | null; event: SchoolEvent | null; grade: number | null; level: Level; daysLeft: number };
    const cands: Cand[] = [];
    for (const level of levels) {
      if (f.level && f.level !== level) continue;
      if (topic.event_types.length) {
        for (const tg of ctx.targets) {
          if (tg.school.type !== level || (f.schoolId && tg.school.id !== f.schoolId)) continue;
          const best = new Map<string, Cand>();
          for (const e of ctx.events) {
            if (e.schoolId !== tg.school.id || !topic.event_types.includes(e.type)) continue;
            const grade = e.grade ?? tg.grade;
            if (tg.grade && e.grade && tg.grade !== e.grade) continue;
            if (grade && !inRange(grade, topic.grade_from, topic.grade_to)) continue;
            if (f.grade && grade && grade !== f.grade) continue;
            const left = window(topic.timing, e, ctx.today);
            if (left == null) continue;
            const k = `${grade}`;
            const prev = best.get(k);
            if (!prev || Math.abs(left) < Math.abs(prev.daysLeft)) best.set(k, { school: tg.school, event: e, grade, level, daysLeft: left });
          }
          cands.push(...best.values());
        }
      }
      if (!needsSchool && !cands.some((c) => c.level === level) && !f.schoolId) {
        const grade = f.grade && inRange(f.grade, topic.grade_from, topic.grade_to) ? f.grade : null;
        if (f.grade && !grade) continue;
        cands.push({ school: null, event: null, grade, level, daysLeft: 0 });
      }
    }

    for (const c of cands) {
      const grades = c.grade ? [c.grade] : range(topic.grade_from, topic.grade_to);
      const curricula = ctx.curricula.filter((x) => x.level === c.level && grades.includes(x.grade));
      const programs = ctx.programs.filter((p) => (!p.level || p.level === c.level) && grades.some((g) => inRange(g, p.gradeFrom, p.gradeTo)));
      const overlap = topic.standards.filter((s) => curricula.some((x) => x.standardIds.includes(s.id)));
      const needsInput: string[] = [];
      if (/\{학원\}/.test(topic.title) && topic.content_type === "curriculum_intro" && !curricula.length) needsInput.push("학년별 커리큘럼");
      if (topic.content_type === "recruitment" && !programs.length) needsInput.push("학원 프로그램");

      // 제목의 자리표시자를 DB 값으로 채운다(학년을 모르면 '{학년}학년 '을 뺀다)
      let title = topic.title
        .replace("{학원}", ctx.academyName)
        .replace("{학교}", c.school ? shortSchool(c.school.name) : "")
        .replace("{시험}", c.event ? examName(c.event) : "");
      title = c.grade ? title.replace("{학년}", String(c.grade)) : title.replace(/\{학년\}학년\s*/, "");
      title = title.replace(/\s+/g, " ").trim();

      const reasons: string[] = [];
      if (c.event && c.school) {
        const when = c.event.start === c.event.end ? md(c.event.start) : `${md(c.event.start)}~${md(c.event.end)}`;
        const rel = c.daysLeft >= 0 ? `${c.daysLeft}일 남음` : `${-c.daysLeft}일 지남`;
        reasons.push(`${c.school.name}${c.grade ? ` ${c.grade}학년` : ""} ${examName(c.event)}: ${when} (${rel}, NEIS 학사일정)`);
      }
      if (overlap.length) reasons.push(`학원 커리큘럼에 연결한 성취기준과 겹침: ${overlap.map((s) => s.code).join(" ")}`);
      else if (curricula.length) reasons.push(`학원 ${curricula.map((x) => `${x.grade}학년${x.course ? ` ${x.course}` : ""}`).join("·")} 커리큘럼이 등록되어 있음`);
      if (programs.length) reasons.push(`연결할 수 있는 학원 프로그램: ${programs.map((p) => p.name).join(", ")}`);
      if (topic.recommended_months.includes(month)) reasons.push(`${month}월은 이 주제의 권장 시기`);
      // 같은 학교·학년의 시험지 분석(학원 제공): 최근 학년도, 확인된 것 우선
      const examAnalysis =
        c.school && (topic.content_type === "school_exam" || topic.content_type === "recruitment")
          ? ((ctx.exams ?? [])
              .filter((x) => x.schoolId === c.school!.id && grades.includes(x.grade))
              .sort((a, b) => Number(b.verified) - Number(a.verified) || b.year - a.year)[0] ?? null)
          : null;
      if (examAnalysis)
        reasons.push(`${examAnalysis.label} 시험지 분석(학원 제공, ${examAnalysis.verified ? "확인 완료" : "확인 전 — 글에는 쓰지 않음"}): ${examAnalysis.total}문항, 서술형·단답형 ${examAnalysis.written}%, 문법 ${examAnalysis.grammar}%`);

      const S0 = c.event ? sScore(topic.timing, c.daysLeft) : topic.event_types.length && !c.event ? 0 : ctx.targets.some((t) => t.school.type === c.level) ? 30 : 0;
      // 확인된 시험지 분석이 있으면 학교 시험 근거가 더 탄탄하다
      const S = Math.min(100, S0 + (examAnalysis?.verified && S0 > 0 ? 15 : 0));
      const C = Math.min(100, (curricula.length ? 50 : 0) + (overlap.length ? 30 : 0) + (overlap.length >= 2 ? 20 : 0) + (programs.length ? 20 : 0));
      const next = (month % 12) + 1;
      const T = Math.max(
        !topic.recommended_months.length ? 60 : topic.recommended_months.includes(month) ? 100 : topic.recommended_months.includes(next) ? 50 : 10,
        c.event ? 90 : 0,
      );
      const P = grades.some((g) => taught.has(`${c.level}${g}`)) ? 100 : ctx.levels.includes(c.level) ? 60 : 20;
      const M = f.goal ? 100 : 50;

      const hasAcademy = curricula.length > 0 || programs.length > 0;
      const evidence: Evidence =
        needsInput.length || (topic.event_types.length && topic.requires_school_data && !c.event)
          ? "PARTIAL"
          : !topic.standards.length && !c.event && !hasAcademy
            ? "UNVERIFIED"
            : "VERIFIED";
      const raw = 0.3 * S + 0.25 * C + 0.2 * T + 0.15 * P + 0.1 * M;
      const score = Math.round(Math.min(raw, evidence === "UNVERIFIED" ? 40 : evidence === "PARTIAL" ? 70 : 100));

      out.push({
        key: `${topic.id}:${c.school?.id ?? "-"}:${c.grade ?? "-"}:${c.level}`,
        topicId: topic.id,
        title,
        contentType: CONTENT_TYPE_LABEL[topic.content_type] ?? topic.content_type,
        appContentType: appContentType(topic),
        level: topic.school_level === "both" ? c.level : topic.school_level,
        grades,
        school: c.school,
        exam: c.event && c.school ? { ...c.event, schoolName: c.school.name, daysLeft: c.daysLeft } : null,
        examAnalysis,
        curricula,
        programs,
        standards: topic.standards,
        structure: topic.recommended_structure,
        parentConcerns: topic.parent_concerns,
        marketingGoal: topic.marketing_goal,
        reasons,
        needsInput,
        publishOn: publishOn(topic.timing, c.event, ctx.today),
        score,
        parts: { S, C, T, P, M },
        evidence,
      });
    }
  }
  return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}

function range(a: number, b: number) {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}
