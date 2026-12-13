import "server-only";
import { AUDIO_MIME, AUDIO_RETENTION_DAYS, audioPurgeTargets, ConsultSummary, resolveStudents, rosterLines, sttCost, type RosterStudent, type SttUsage } from "./consults";
import { generateJson, IS_MOCK, LIGHT_MODEL, type LlmCall } from "./llm";
import { z } from "zod";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, supabaseAdmin, UNAUTHORIZED, type TenantSession } from "./supabase/server";

// 상담 음성 원본은 비공개 버킷의 학원 폴더(tenant_id/)에 둔다. 브라우저가 서명된 주소로 직접 올린다(Vercel 4.5MB 요청 한도 우회).
export const CONSULT_BUCKET = "consult-audio";
const OPENAI_KEY = process.env.OPENAI_API_KEY;
export const STT_MODEL = process.env.STT_MODEL || "gpt-4o-transcribe";
// mock 모드에서는 음성 인식도 흉내만 낸다. 실제 모드에서 키가 없으면 녹음·업로드만 막는다(메모는 됨).
export const STT_READY = IS_MOCK || !!OPENAI_KEY;

/** 상담 API 공통 확인: 로그인·학원. write 면 학원 관리자만(편집자 제외). */
export async function consultCtx(write: boolean) {
  if (!SUPABASE_ENABLED) return { res: Response.json({ error: "상담 관리는 로그인(DB 연결) 상태에서만 쓸 수 있습니다." }, { status: 400 }) };
  const s = await getSession();
  if (!s) return { res: UNAUTHORIZED() };
  if (!s.tenantId) return { res: NO_TENANT_YET() };
  if (write && s.role === "editor") return { res: Response.json({ error: "상담 기록은 학원 관리자만 다룰 수 있습니다." }, { status: 403 }) };
  return { s: s as TenantSession & { tenantId: string } };
}

export const CONSULT_NOT_FOUND = () => Response.json({ error: "상담을 찾지 못했습니다." }, { status: 404 });

/** 자기 학원 상담 행(없거나 남의 학원이면 null) */
export async function ownConsult(s: TenantSession & { tenantId: string }, rawId: string) {
  const id = z.string().uuid().safeParse(rawId);
  if (!id.success) return null;
  const { data } = await s.db.from("consults").select("id, consulted_at, channel, source, audio_path, transcript, raw_memo, status").eq("id", id.data).eq("tenant_id", s.tenantId).maybeSingle();
  return data as { id: string; consulted_at: string; channel: string; source: string; audio_path: string | null; transcript: string | null; raw_memo: string | null; status: string } | null;
}

/** AI 에 넘길 명단(퇴원생 제외, 이름·학년만) */
export async function roster(s: TenantSession & { tenantId: string }): Promise<RosterStudent[]> {
  const { data } = await s.db.from("students").select("id, name, grade").eq("tenant_id", s.tenantId).neq("status", "left").order("name").limit(1000);
  return data ?? [];
}

let bucketReady = false;
export async function ensureConsultBucket() {
  if (bucketReady) return;
  const admin = supabaseAdmin();
  const { data } = await admin.storage.listBuckets();
  if (!data?.some((b) => b.name === CONSULT_BUCKET)) {
    const { error } = await admin.storage.createBucket(CONSULT_BUCKET, { public: false, fileSizeLimit: "25MB", allowedMimeTypes: [...new Set(Object.values(AUDIO_MIME))] });
    if (error && !/already exists/i.test(error.message)) throw error;
  }
  bucketReady = true;
}

const MOCK_TRANSCRIPT = "(예시) 민준이 어머니와 통화했습니다. 요즘 단어 시험 점수가 많이 떨어져서 걱정이라고 하셨고, 겨울방학 특강 일정을 문의하셨어요. 특강 안내문을 이번 주 안에 보내 드리기로 했고, 다음 주에 다시 상담하기로 했습니다.";

/** 음성 → 글자(OpenAI, 새 패키지 없이 fetch + FormData). 비용은 호출 1건으로 돌려준다. */
export async function transcribe(audio: Blob, ext: string, names: string[]): Promise<{ text: string; call: LlmCall | null }> {
  if (IS_MOCK) return { text: MOCK_TRANSCRIPT, call: null };
  if (!OPENAI_KEY) throw new Error("STT_DISABLED");
  const form = new FormData();
  form.append("file", audio, `consult.${ext}`);
  form.append("model", STT_MODEL);
  form.append("language", "ko");
  form.append("response_format", "json");
  // 학생 이름을 미리 알려 주면 이름 받아쓰기가 정확해진다
  if (names.length) form.append("prompt", `학원 원장과 학부모의 상담. 학생 이름: ${names.slice(0, 60).join(", ")}`);
  const started = Date.now();
  const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${OPENAI_KEY}` }, body: form });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j?.error?.message ?? `STT ${r.status}`), { status: r.status });
  const u = j.usage as SttUsage | undefined;
  return {
    text: String(j.text ?? "").trim(),
    call: {
      requestType: "consult_transcribe",
      model: STT_MODEL,
      inputTokens: u?.type === "tokens" ? u.input_tokens : 0,
      outputTokens: u?.type === "tokens" ? u.output_tokens : 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      webSearchRequests: 0,
      latencyMs: Date.now() - started,
      costUsd: sttCost(STT_MODEL, u),
      ok: true,
    },
  };
}

const SYSTEM = `너는 학원 원장을 돕는 상담 기록 정리 담당이다. 학부모 상담(받아쓴 글 또는 원장의 메모)을 학생별로 나눠 정리한다.
- 상담에 나온 학생마다 notes 를 하나씩 만든다. 학생이 한 명이면 하나.
- student_id 는 아래 학생 명단의 번호(S1 등)만 쓴다. 명단에 없거나, 같은 이름이 둘 이상이거나, 누구인지 확실하지 않으면 null. 절대 지어내지 않는다.
- "민준이", "민준 어머니"처럼 부른 이름은 name_mentioned 에 그대로 적는다.
- summary 는 3~5줄, 사실만. 상담에 없는 내용(성적 분석, 추측, 평가)을 덧붙이지 않는다.
- parent_concerns 는 학부모가 걱정하거나 요청한 것, agreed_actions 는 학원이나 학부모가 하기로 한 일. 기한이 나오면 due 에 날짜.
- "다음 주", "월말" 같은 말은 상담한 날을 기준으로 실제 날짜(YYYY-MM-DD)로 바꾼다. 재상담 약속이 없으면 follow_up_date 는 null.
- tags 는 성적, 태도, 진로, 결제, 특강, 숙제, 출결 같은 짧은 낱말 1~4개.`;

/** 상담 글자·메모 + 학원 명단 → 학생별 초안(명단 대조까지). 자동 저장하지 않는다. */
export async function summarizeConsult(text: string, roster: RosterStudent[], consultedAt: string) {
  const day = new Date(`${consultedAt}T00:00:00+09:00`).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", weekday: "long" });
  const out = await generateJson({
    system: SYSTEM,
    user: `상담한 날: ${consultedAt} (${day})\n\n학생 명단(번호\t이름\t학년):\n${rosterLines(roster) || "(명단 없음)"}\n\n상담 내용:\n${text.slice(0, 30000)}`,
    schema: ConsultSummary,
    model: LIGHT_MODEL,
    effort: "low",
    tag: "consult_summary",
    mock: () => {
      // 명단에서 글에 이름이 나온 학생(없으면 첫 학생)을 고른다
      const i = Math.max(0, roster.findIndex((s) => text.includes(s.name.slice(-2))));
      const s = roster[i];
      return {
        notes: [
          {
            student_id: s ? `S${i + 1}` : null,
            name_mentioned: s?.name ?? "민준",
            confidence: s ? 0.8 : 0,
            summary: `(예시 정리) ${text.slice(0, 120)}`,
            parent_concerns: ["단어 시험 점수"],
            agreed_actions: [{ what: "방학 특강 안내문 보내기", due: null }],
            follow_up_date: new Date(Date.parse(`${consultedAt}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10),
            tags: ["성적", "특강"],
          },
        ],
      };
    },
  });
  return resolveStudents(out, roster);
}

/** 크론: 보관 기간이 지난 음성 원본을 지우고 경로를 비운다. 지운 개수를 돌려준다. */
export async function purgeOldAudio(now = new Date()) {
  const admin = supabaseAdmin();
  const cutoff = new Date(now.getTime() - AUDIO_RETENTION_DAYS * 86_400_000).toISOString();
  const { data, error } = await admin.from("consults").select("id, audio_path, created_at").not("audio_path", "is", null).lt("created_at", cutoff).limit(500);
  if (error) {
    console.error("[cron:consult-audio]", error.message);
    return 0;
  }
  const due = audioPurgeTargets(data, now);
  if (!due.length) return 0;
  // 파일이 이미 없어도(업로드 실패 등) remove 는 오류 없이 넘어간다
  const rm = await admin.storage.from(CONSULT_BUCKET).remove(due.map((r) => r.audio_path!));
  if (rm.error) {
    console.error("[cron:consult-audio:remove]", rm.error.message);
    return 0;
  }
  await admin.from("consults").update({ audio_path: null }).in("id", due.map((r) => r.id));
  return due.length;
}
