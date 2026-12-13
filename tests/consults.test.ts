import { describe, expect, it } from "vitest";
import { audioPurgeTargets, ConfirmBody, ConsultCreate, ConsultSummary, dueFollowUps, kstWeek, matchesQuery, resolveStudents, sttCost, type NoteRow } from "@/lib/consults";

const roster = [
  { id: "11111111-1111-4111-8111-111111111111", name: "김민준", grade: "중2" },
  { id: "22222222-2222-4222-8222-222222222222", name: "이서연", grade: "중1" },
  { id: "33333333-3333-4333-8333-333333333333", name: "이서연", grade: "중3" },
];
const note = (over: Partial<ConsultSummary["notes"][number]>) => ({
  student_id: null,
  name_mentioned: "",
  confidence: 0.9,
  summary: " 단어 시험이 약함 ",
  parent_concerns: ["단어", " "],
  agreed_actions: [{ what: "특강 안내", due: "2026-12-20" }, { what: "숙제 확인", due: "다음 주" }],
  follow_up_date: "2026-12-18",
  tags: ["#성적", "성적", "특강"],
  ...over,
});

describe("AI 정리 스키마", () => {
  it("학생별 정리 JSON 을 읽는다", () => {
    const out = ConsultSummary.parse({ notes: [note({ student_id: "S1", name_mentioned: "민준" })] });
    expect(out.notes[0].agreed_actions[0].what).toBe("특강 안내");
  });
  it("필수 칸이 빠지면 거부한다", () => {
    expect(ConsultSummary.safeParse({ notes: [{ student_id: "S1", summary: "요약" }] }).success).toBe(false);
  });
  it("저장 본문: 학생을 고르지 않으면 거부, 날짜 형식 확인", () => {
    expect(ConfirmBody.safeParse({ notes: [{ student_id: "", summary: "요약" }] }).success).toBe(false);
    expect(ConfirmBody.safeParse({ notes: [{ student_id: roster[0].id, summary: "요약", follow_up_date: "다음 주" }] }).success).toBe(false);
    expect(ConfirmBody.parse({ notes: [{ student_id: roster[0].id, summary: "요약" }] }).notes[0]).toMatchObject({ parent_concerns: [], follow_up_date: null });
  });
  it("새 상담: 메모는 본문, 녹음은 허용된 확장자가 필요하다", () => {
    expect(ConsultCreate.safeParse({ source: "memo", raw_memo: "민준 어머니, 특강 문의" }).success).toBe(true);
    expect(ConsultCreate.safeParse({ source: "memo" }).success).toBe(false);
    expect(ConsultCreate.safeParse({ source: "upload", ext: "m4a" }).success).toBe(true);
    expect(ConsultCreate.safeParse({ source: "upload", ext: "exe" }).success).toBe(false);
  });
});

describe("명단 대조", () => {
  it("명단 번호를 실제 id 로 바꾸고 내용을 다듬는다", () => {
    const [n] = resolveStudents({ notes: [note({ student_id: "S1", name_mentioned: "민준" })] }, roster);
    expect(n.student_id).toBe(roster[0].id);
    expect(n.summary).toBe("단어 시험이 약함");
    expect(n.parent_concerns).toEqual(["단어"]);
    expect(n.agreed_actions[1].due).toBeNull(); // 날짜가 아니면 비운다
    expect(n.tags).toEqual(["성적", "특강"]);
  });
  it("동명이인이면 AI 가 골라도 null", () => {
    expect(resolveStudents({ notes: [note({ student_id: "S2", name_mentioned: "서연" })] }, roster)[0].student_id).toBeNull();
    expect(resolveStudents({ notes: [note({ student_id: null, name_mentioned: "이서연" })] }, roster)[0].student_id).toBeNull();
  });
  it("명단에 없는 번호는 null(지어낸 학생 막기)", () => {
    const [n] = resolveStudents({ notes: [note({ student_id: "S99", name_mentioned: "박지호" })] }, roster);
    expect(n.student_id).toBeNull();
    expect(n.confidence).toBe(0);
  });
  it("AI 가 null 이어도 이름이 정확히 한 명과 같으면 연결", () => {
    expect(resolveStudents({ notes: [note({ name_mentioned: "김 민준" })] }, roster)[0].student_id).toBe(roster[0].id);
  });
});

describe("음성 원본 보관 기간", () => {
  const now = new Date("2026-12-31T00:00:00Z");
  it("30일이 지난, 경로가 남은 것만 지운다", () => {
    const rows = [
      { id: "old", audio_path: "t/old.webm", created_at: "2026-11-30T00:00:00Z" },
      { id: "edge", audio_path: "t/edge.webm", created_at: "2026-12-01T00:00:00Z" }, // 정확히 30일: 아직 보관
      { id: "new", audio_path: "t/new.webm", created_at: "2026-12-20T00:00:00Z" },
      { id: "gone", audio_path: null, created_at: "2026-10-01T00:00:00Z" },
    ];
    expect(audioPurgeTargets(rows, now).map((r) => r.id)).toEqual(["old"]);
  });
});

describe("재상담·검색", () => {
  const row = (o: Partial<NoteRow>): NoteRow => ({
    id: "n",
    consult_id: "c",
    student_id: "a",
    student_name: "김민준",
    consulted_at: "2026-12-01",
    channel: "phone",
    summary: "단어 시험이 약함",
    parent_concerns: [],
    agreed_actions: [{ what: "방학 특강 안내", due: null }],
    follow_up_date: null,
    tags: ["성적"],
    created_at: "2026-12-01T01:00:00Z",
    ...o,
  });
  it("학생의 가장 최근 상담 예정일만, 기간 안인 것만", () => {
    const notes = [
      row({ id: "1", student_id: "a", consulted_at: "2026-12-01", follow_up_date: "2026-12-11" }),
      row({ id: "2", student_id: "a", consulted_at: "2026-12-10", follow_up_date: "2027-01-05" }), // 그 뒤 상담이 있어 12-11 은 끝남
      row({ id: "3", student_id: "b", consulted_at: "2026-12-02", follow_up_date: "2026-12-13" }),
      row({ id: "4", student_id: "c", consulted_at: "2026-12-02", follow_up_date: "2026-12-10" }), // 지난 날
    ];
    expect(dueFollowUps(notes, "2026-12-11", "2026-12-13").map((n) => n.id)).toEqual(["3"]);
  });
  it("이번 주 = 한국 시간 오늘~일요일", () => {
    expect(kstWeek(new Date("2026-12-11T16:00:00Z"))).toEqual({ today: "2026-12-12", end: "2026-12-13" }); // 한국 토요일 새벽
    expect(kstWeek(new Date("2026-12-13T03:00:00Z"))).toEqual({ today: "2026-12-13", end: "2026-12-13" }); // 일요일
  });
  it("이름·태그·본문으로 찾는다", () => {
    const n = row({});
    expect(matchesQuery(n, "민준")).toBe(true);
    expect(matchesQuery(n, "#성적")).toBe(true);
    expect(matchesQuery(n, "특강 단어")).toBe(true);
    expect(matchesQuery(n, "진로")).toBe(false);
  });
  it("음성 인식 비용", () => {
    expect(sttCost("gpt-4o-transcribe", { type: "tokens", input_tokens: 1000, output_tokens: 100, input_token_details: { audio_tokens: 1000, text_tokens: 0 } })).toBeCloseTo(0.007);
    expect(sttCost("whisper-1", { type: "duration", seconds: 600 })).toBeCloseTo(0.06);
    expect(sttCost("unknown", undefined)).toBe(0);
  });
});
