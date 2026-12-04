import { describe, expect, it } from "vitest";
import { recommend, shortSchool, type Ctx, type Topic } from "@/lib/recommend";

const topic = (p: Partial<Topic>): Topic => ({
  id: p.title ?? "t",
  title: "t",
  school_level: "middle",
  grade_from: 1,
  grade_to: 3,
  content_type: "learning_strategy",
  parent_concerns: [],
  marketing_goal: "전문성 인지",
  recommended_structure: [],
  recommended_months: [],
  timing: "any",
  requires_school_data: false,
  event_types: [],
  standards: [],
  ...p,
});
const school = { id: "s1", name: "행당중학교", type: "middle" as const };
const ctx = (p: Partial<Ctx> = {}): Ctx => ({ today: "2026-12-02", academyName: "뚝딱영어", levels: ["middle"], targets: [], events: [], curricula: [], programs: [], ...p });
const final2 = { schoolId: "s1", title: "1, 2학년 2학기 기말고사", type: "final" as const, grade: 2, semester: 2, start: "2026-12-07", end: "2026-12-09" };

const examTopic = topic({
  title: "{학교} {학년}학년 영어 {시험} 대비, 지금부터 할 일",
  content_type: "school_exam",
  timing: "before_exam",
  requires_school_data: true,
  event_types: ["midterm", "final"],
  standards: [{ id: "a", code: "[9영02-10]", text: "..." }],
});

describe("콘텐츠 주제 추천", () => {
  it("대상 학교의 다가오는 시험으로 제목·이유·발행일을 DB 값에서 만든다", () => {
    const [r] = recommend([examTopic], ctx({ targets: [{ school, grade: null }], events: [final2] }));
    expect(r.title).toBe("행당중 2학년 영어 2학기 기말고사 대비, 지금부터 할 일");
    expect(r.reasons[0]).toBe("행당중학교 2학년 2학기 기말고사: 12월 7일~12월 9일 (5일 남음, NEIS 학사일정)");
    expect(r.parts.S).toBe(100);
    expect(r.publishOn).toBe("2026-12-02"); // 2주 전이 이미 지났으면 오늘
    expect(r.evidence).toBe("VERIFIED");
  });

  it("같은 학교·학년의 시험지 분석은 이유에 붙고, 확인 전이면 '글에는 쓰지 않음'으로 표시한다", () => {
    const exam = { resultId: "x", schoolId: "s1", grade: 2, year: 2026, label: "행당중학교 2학년 2026학년도 1학기 기말고사", verified: false, total: 20, written: 30, grammar: 40 };
    const [partial] = recommend([examTopic], ctx({ targets: [{ school, grade: null }], events: [{ ...final2, start: "2026-12-20", end: "2026-12-22" }], exams: [exam] }));
    expect(partial.examAnalysis?.resultId).toBe("x");
    expect(partial.reasons.join()).toContain("확인 전 — 글에는 쓰지 않음");
    const [verified] = recommend([examTopic], ctx({ targets: [{ school, grade: null }], events: [{ ...final2, start: "2026-12-20", end: "2026-12-22" }], exams: [{ ...exam, verified: true }] }));
    expect(verified.parts.S).toBeGreaterThan(partial.parts.S);
    expect(verified.reasons.join()).toContain("확인 완료");
  });

  it("고등학교 학력평가는 NEIS 행사명 그대로, 중학교 대상에는 섞이지 않는다", () => {
    const high = { id: "h1", name: "성수고등학교", type: "high" as const };
    const mock = topic({ title: "{학교} {학년}학년 {시험}, 영어 시험 전에 점검할 것", school_level: "high", content_type: "school_exam", timing: "before_exam", requires_school_data: true, event_types: ["mock_exam"] });
    const ev = { schoolId: "h1", title: "전국연합학력평가", type: "mock_exam" as const, grade: 1, semester: 2, start: "2026-12-10", end: "2026-12-10" };
    const [r] = recommend([mock], ctx({ levels: ["middle", "high"], targets: [{ school: high, grade: null }, { school, grade: null }], events: [ev] }));
    expect(r.title).toBe("성수고 1학년 전국연합학력평가, 영어 시험 전에 점검할 것");
    expect(r.level).toBe("high");
    expect(recommend([mock], ctx({ levels: ["middle", "high"], targets: [{ school, grade: null }], events: [{ ...ev, schoolId: "s1" }] }))).toEqual([]);
  });

  it("학교 시험 데이터가 없으면 학교 시험 주제를 추천하지 않는다(지어내지 않음)", () => {
    expect(recommend([examTopic], ctx({ targets: [{ school, grade: null }] }))).toEqual([]);
    expect(recommend([examTopic], ctx())).toEqual([]);
  });

  it("45일보다 먼 시험이나 지난 시험은 '시험 전' 주제에 쓰지 않는다", () => {
    const far = { ...final2, start: "2027-03-30", end: "2027-03-31" };
    const past = { ...final2, start: "2026-11-02", end: "2026-11-04" };
    expect(recommend([examTopic], ctx({ targets: [{ school, grade: null }], events: [far, past] }))).toEqual([]);
  });

  it("학원 커리큘럼의 성취기준과 겹치면 C 점수와 이유가 붙는다", () => {
    const t = topic({ title: "서술형", standards: [{ id: "a", code: "[9영02-10]", text: "" }, { id: "b", code: "[9영02-06]", text: "" }] });
    const [r] = recommend([t], ctx({ curricula: [{ id: "c", level: "middle", grade: 2, textbook: null, programName: null, standardIds: ["a", "b"] }] }), { grade: 2 });
    expect(r.parts.C).toBe(100);
    expect(r.reasons).toContain("학원 커리큘럼에 연결한 성취기준과 겹침: [9영02-10] [9영02-06]");
    expect(r.parts.P).toBe(100);
  });

  it("필요한 학원 정보가 없으면 PARTIAL 이고 점수 상한(70)을 둔다", () => {
    const t = topic({ title: "{학원} {학년}학년 영어 수업은 이렇게 진행합니다", content_type: "curriculum_intro", school_level: "both", grade_from: 1, grade_to: 6, recommended_months: [12] });
    const rs = recommend([t], ctx());
    expect(rs[0].title).toBe("뚝딱영어 영어 수업은 이렇게 진행합니다");
    expect(rs[0].needsInput).toEqual(["학년별 커리큘럼"]);
    expect(rs[0].evidence).toBe("PARTIAL");
    expect(rs[0].score).toBeLessThanOrEqual(70);
  });

  it("필터(유형·목적·학년)를 지킨다", () => {
    const a = topic({ title: "A", content_type: "parent_guide", grade_from: 1, grade_to: 1 });
    const b = topic({ title: "B", marketing_goal: "신규 상담 유도" });
    expect(recommend([a, b], ctx(), { type: "parent_guide" }).map((r) => r.title)).toEqual(["A"]);
    expect(recommend([a, b], ctx(), { goal: "신규 상담 유도" }).map((r) => r.title)).toEqual(["B"]);
    expect(recommend([a, b], ctx(), { grade: 2 }).map((r) => r.title)).toEqual(["B"]);
  });

  it("학교명을 짧게 쓴다", () => {
    expect(shortSchool("서울행당초등학교")).toBe("행당초");
    expect(shortSchool("행당중학교")).toBe("행당중");
  });
});
