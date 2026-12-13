// 학부모 상담: 입력 검증·AI 정리 스키마·명단 대조·재상담 계산(서버·화면 공용, 순수 함수만)
import { z } from "zod";

export const CHANNEL_LABEL = { visit: "방문", phone: "전화", other: "기타" } as const;
export const SOURCE_LABEL = { recording: "녹음", upload: "녹음 파일", memo: "메모" } as const;
export const AUDIO_RETENTION_DAYS = 30; // 음성 원본은 등록 30일 뒤 삭제(글자·정리만 남김)
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024; // OpenAI 음성 인식 파일 한도
// 확장자 → 저장할 때 쓰는 Content-Type(버킷 허용 목록과 같다). Safari 녹음은 mp4 로 나온다.
export const AUDIO_MIME = { webm: "audio/webm", m4a: "audio/mp4", mp4: "audio/mp4", mp3: "audio/mpeg" } as const;
export type AudioExt = keyof typeof AUDIO_MIME;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** 새 상담: 메모는 본문이, 녹음·업로드는 파일 확장자가 필요하다 */
export const ConsultCreate = z.discriminatedUnion("source", [
  z.object({ source: z.literal("memo"), raw_memo: z.string().trim().min(2, "메모를 적어 주세요.").max(4000, "메모는 4000자까지 적을 수 있습니다.") }),
  z.object({ source: z.enum(["recording", "upload"]), ext: z.enum(Object.keys(AUDIO_MIME) as [AudioExt, ...AudioExt[]]) }),
]).and(z.object({ channel: z.enum(["visit", "phone", "other"]).default("visit"), consulted_at: isoDate.optional() }));

/** AI 정리 결과(구조화 출력). student_id 는 명단에 붙인 짧은 번호(S1, S2…)이고 서버가 실제 id 로 바꾼다. */
export const ConsultSummary = z.object({
  notes: z.array(
    z.object({
      student_id: z.string().nullable().describe("학생 명단의 번호(S1 등). 명단에 없거나 동명이인이라 고를 수 없으면 null"),
      name_mentioned: z.string().describe("상담에서 부른 학생 이름 그대로"),
      confidence: z.number().describe("학생 연결 확신 0~1"),
      summary: z.string().describe("이 학생에 대한 상담 요약 3~5줄"),
      parent_concerns: z.array(z.string()),
      agreed_actions: z.array(z.object({ what: z.string(), due: z.string().nullable().describe("YYYY-MM-DD 또는 null") })),
      follow_up_date: z.string().nullable().describe("다음 상담 예정일 YYYY-MM-DD 또는 null"),
      tags: z.array(z.string()).describe("성적, 태도, 진로, 결제, 특강 같은 짧은 낱말"),
    }),
  ),
});
export type ConsultSummary = z.infer<typeof ConsultSummary>;

/** 원장이 확인·수정해 저장하는 학생별 정리 */
const line = z.string().trim().min(1).max(300);
export const NoteInput = z.object({
  student_id: z.string("학생을 골라 주세요.").uuid("학생을 골라 주세요."),
  summary: z.string().trim().min(1, "요약을 적어 주세요.").max(2000, "요약은 2000자까지 적을 수 있습니다."),
  parent_concerns: z.array(line).max(20).default([]),
  agreed_actions: z.array(z.object({ what: line, due: isoDate.nullable().default(null) })).max(20).default([]),
  follow_up_date: isoDate.nullable().default(null),
  tags: z.array(z.string().trim().min(1).max(20)).max(10).default([]),
});
export type NoteInput = z.output<typeof NoteInput>;
export const ConfirmBody = z.object({ notes: z.array(NoteInput).min(1, "저장할 학생 정리가 없습니다.").max(20) });

export interface RosterStudent {
  id: string;
  name: string;
  grade: string | null;
}
/** 확인 화면으로 보내는 초안: 학생 id 는 명단 대조를 거친 실제 id 또는 null */
export type DraftNote = Omit<NoteInput, "student_id"> & { student_id: string | null; name_mentioned: string; confidence: number };

const validDate = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const squash = (s: string) => s.replace(/\s/g, "");

/**
 * AI 가 고른 학생 번호를 명단과 대조해 실제 id 로 바꾼다. 지어내지 않도록:
 * - 명단에 없는 번호 → null
 * - 같은 이름이 명단에 둘 이상(동명이인) → null (원장이 고른다)
 * - AI 가 null 이어도 부른 이름과 정확히 같은 학생이 명단에 딱 한 명이면 연결한다
 */
export function resolveStudents(out: ConsultSummary, roster: RosterStudent[]): DraftNote[] {
  const byKey = new Map(roster.map((s, i) => [`S${i + 1}`, s]));
  const sameName = (name: string) => roster.filter((s) => squash(s.name) === squash(name));
  return out.notes.map((n) => {
    const picked = n.student_id ? byKey.get(n.student_id.trim().toUpperCase()) : undefined;
    let id: string | null = null;
    if (picked) id = sameName(picked.name).length === 1 ? picked.id : null;
    else {
      const m = sameName(n.name_mentioned);
      if (m.length === 1) id = m[0].id;
    }
    return {
      student_id: id,
      name_mentioned: n.name_mentioned,
      confidence: id ? Math.min(1, Math.max(0, n.confidence)) : 0,
      summary: n.summary.trim(),
      parent_concerns: n.parent_concerns.map((x) => x.trim()).filter(Boolean),
      agreed_actions: n.agreed_actions.filter((a) => a.what.trim()).map((a) => ({ what: a.what.trim(), due: validDate(a.due) })),
      follow_up_date: validDate(n.follow_up_date),
      tags: [...new Set(n.tags.map((t) => t.trim().replace(/^#/, "")).filter(Boolean))].slice(0, 10),
    };
  });
}

/** 명단을 AI 에 넘기는 줄(이름·학년만, id 대신 짧은 번호) */
export const rosterLines = (roster: RosterStudent[]) => roster.map((s, i) => `S${i + 1}\t${s.name}\t${s.grade ?? ""}`).join("\n");

/** 보관 기간이 지난 음성 원본(경로가 남아 있고 등록일이 기준보다 이전) */
export function audioPurgeTargets(rows: { id: string; audio_path: string | null; created_at: string }[], now: Date, days = AUDIO_RETENTION_DAYS) {
  const cutoff = now.getTime() - days * 86_400_000;
  return rows.filter((r) => r.audio_path && Date.parse(r.created_at) < cutoff);
}

/** 한국 시간 오늘과 이번 주 일요일(YYYY-MM-DD) */
export function kstWeek(now = new Date()) {
  const k = new Date(now.getTime() + 9 * 3_600_000);
  const today = k.toISOString().slice(0, 10);
  const toSunday = (7 - k.getUTCDay()) % 7;
  const end = new Date(k.getTime() + toSunday * 86_400_000).toISOString().slice(0, 10);
  return { today, end };
}

export interface NoteRow {
  id: string;
  consult_id: string;
  student_id: string;
  student_name: string;
  consulted_at: string;
  channel: keyof typeof CHANNEL_LABEL;
  summary: string;
  parent_concerns: string[];
  agreed_actions: { what: string; due: string | null }[];
  follow_up_date: string | null;
  tags: string[];
  created_at: string;
}

/** 학생마다 가장 최근 상담의 재상담 예정일만 본다(그 뒤에 상담했으면 예전 예정일은 끝난 것). 기간 안인 것만 날짜순. */
export function dueFollowUps(notes: NoteRow[], from: string, to: string) {
  const latest = new Map<string, NoteRow>();
  for (const n of notes) {
    const cur = latest.get(n.student_id);
    if (!cur || n.consulted_at > cur.consulted_at || (n.consulted_at === cur.consulted_at && n.created_at > cur.created_at)) latest.set(n.student_id, n);
  }
  return [...latest.values()].filter((n) => n.follow_up_date && n.follow_up_date >= from && n.follow_up_date <= to).sort((a, b) => a.follow_up_date!.localeCompare(b.follow_up_date!));
}

/** 키워드 검색: 학생 이름·태그·요약·걱정·할 일 중 하나라도 들어 있으면(띄어쓴 낱말은 모두 들어 있어야 함) */
export function matchesQuery(n: NoteRow, q: string) {
  const hay = [n.student_name, n.summary, ...n.tags, ...n.parent_concerns, ...n.agreed_actions.map((a) => a.what)].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w.replace(/^#/, "")));
}

// OpenAI 음성 인식 단가(2026-11 기준). 토큰 과금 모델은 $/MTok, whisper-1 은 분당.
const STT_PRICE: Record<string, { audioIn: number; textIn: number; out: number }> = {
  "gpt-4o-transcribe": { audioIn: 6, textIn: 2.5, out: 10 },
  "gpt-4o-mini-transcribe": { audioIn: 3, textIn: 1.25, out: 5 },
};
export type SttUsage =
  | { type: "tokens"; input_tokens: number; output_tokens: number; input_token_details?: { audio_tokens?: number; text_tokens?: number } }
  | { type: "duration"; seconds: number };
export function sttCost(model: string, u: SttUsage | undefined): number {
  if (!u) return 0;
  if (u.type === "duration") return model === "whisper-1" ? (u.seconds / 60) * 0.006 : 0;
  const p = STT_PRICE[model];
  if (!p) return 0;
  const audio = u.input_token_details?.audio_tokens ?? u.input_tokens;
  const text = u.input_token_details?.text_tokens ?? 0;
  return (audio * p.audioIn + text * p.textIn + u.output_tokens * p.out) / 1e6;
}
