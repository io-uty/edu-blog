import { randomUUID } from "node:crypto";
import { z } from "zod";
import { consultCtx, CONSULT_BUCKET, ensureConsultBucket, STT_READY } from "@/lib/consultRun";
import { AUDIO_MIME, ConsultCreate, dueFollowUps, kstWeek, matchesQuery, type NoteRow } from "@/lib/consults";
import { allow, HOUR, tooMany } from "@/lib/rateLimit";
import { supabaseAdmin } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * 상담 기록 조회. ?student=<id> 학생 한 명 / ?due=week 오늘~이번 주 재상담 / ?q=검색어 / 없으면 최근 기록과 정리 중인 상담.
 * shortcut: 최근 1000건을 읽어 메모리에서 거른다. 학원 한 곳의 상담이 이보다 많아지면 DB 전문 검색으로 옮긴다.
 */
export async function GET(req: Request) {
  const c = await consultCtx(false);
  if ("res" in c) return c.res;
  const { s } = c;
  const url = new URL(req.url);
  const student = z.string().uuid().safeParse(url.searchParams.get("student"));
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 50);
  const due = url.searchParams.get("due") === "week";

  let query = s.db
    .from("consult_notes")
    .select("id, consult_id, student_id, summary, parent_concerns, agreed_actions, follow_up_date, tags, created_at, students(name), consults(consulted_at, channel)")
    .eq("tenant_id", s.tenantId)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (student.success) query = query.eq("student_id", student.data);
  const { data, error } = await query;
  if (error) {
    console.error("[consults:list]", error.message);
    return Response.json({ error: "상담 기록을 불러오지 못했습니다." }, { status: 500 });
  }
  type Raw = Omit<NoteRow, "student_name" | "consulted_at" | "channel"> & { students: { name: string } | null; consults: { consulted_at: string; channel: NoteRow["channel"] } | null };
  const all: NoteRow[] = (data as unknown as Raw[])
    .map(({ students, consults, ...n }) => ({ ...n, student_name: students?.name ?? "", consulted_at: consults?.consulted_at ?? n.created_at.slice(0, 10), channel: consults?.channel ?? "other" }))
    .sort((a, b) => b.consulted_at.localeCompare(a.consulted_at) || b.created_at.localeCompare(a.created_at));

  if (due) {
    const w = kstWeek();
    return Response.json({ notes: dueFollowUps(all, w.today, w.end), today: w.today });
  }
  const notes = q ? all.filter((n) => matchesQuery(n, q)) : student.success ? all : all.slice(0, 50);
  if (q || student.success) return Response.json({ notes });
  const { data: drafts } = await s.db
    .from("consults")
    .select("id, consulted_at, channel, source, created_at")
    .eq("tenant_id", s.tenantId)
    .eq("status", "draft")
    .order("created_at", { ascending: false })
    .limit(20);
  return Response.json({ notes, drafts: drafts ?? [], sttReady: STT_READY });
}

/** 새 상담. 메모는 바로 만들고, 녹음·업로드는 브라우저가 직접 올릴 서명된 주소를 돌려준다. */
export async function POST(req: Request) {
  const c = await consultCtx(true);
  if ("res" in c) return c.res;
  const { s } = c;
  const p = ConsultCreate.safeParse(await req.json().catch(() => null));
  if (!p.success) return Response.json({ error: p.error.issues[0]?.message ?? "입력값을 확인해 주세요." }, { status: 400 });
  const audio = p.data.source !== "memo";
  if (audio && !STT_READY) return Response.json({ error: "음성 인식이 설정되지 않아 녹음·업로드는 쓸 수 없습니다. 「메모로 입력」을 이용해 주세요." }, { status: 501 });
  if (!(await allow(`consult-create:${s.user.id}`, 30, HOUR))) return tooMany("상담 등록이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.");

  const id = randomUUID();
  const ext = "ext" in p.data ? p.data.ext : null;
  const path = ext ? `${s.tenantId}/${id}.${ext}` : null;
  const { error } = await s.db.from("consults").insert({
    id,
    tenant_id: s.tenantId,
    source: p.data.source,
    channel: p.data.channel,
    ...(p.data.consulted_at && { consulted_at: p.data.consulted_at }),
    raw_memo: "raw_memo" in p.data ? p.data.raw_memo : null,
    audio_path: path,
  });
  if (error) {
    console.error("[consults:insert]", error.message);
    if (error.code === "42501") return Response.json({ error: "학원 관리자만 등록할 수 있습니다." }, { status: 403 });
    return Response.json({ error: "상담을 등록하지 못했습니다." }, { status: 500 });
  }
  if (!path || !ext) return Response.json({ id });

  try {
    await ensureConsultBucket();
    const up = await supabaseAdmin().storage.from(CONSULT_BUCKET).createSignedUploadUrl(path);
    if (up.error) throw up.error;
    return Response.json({ id, upload: { url: up.data.signedUrl, mime: AUDIO_MIME[ext] } });
  } catch (e) {
    console.error("[consults:upload-url]", e);
    await s.db.from("consults").delete().eq("id", id);
    return Response.json({ error: "녹음 파일을 올릴 준비를 하지 못했습니다." }, { status: 500 });
  }
}
