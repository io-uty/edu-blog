"use client";

// 학부모 상담: 녹음·업로드·메모 → (글자로 바꾸기) → AI 학생별 정리 → 원장 확인·수정 → 저장. 학생 상세의 상담 타임라인도 여기 있다.
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Mic, NotebookPen, Plus, Search, Square, Upload, X } from "lucide-react";
import { AUDIO_MIME, CHANNEL_LABEL, ConfirmBody, dueFollowUps, kstWeek, MAX_AUDIO_BYTES, SOURCE_LABEL, type AudioExt, type DraftNote, type NoteRow } from "@/lib/consults";
import { formatPhone, type StudentRow } from "@/lib/students";
import { PageHeader } from "./ui";

type Channel = keyof typeof CHANNEL_LABEL;
type Source = keyof typeof SOURCE_LABEL;
interface Draft {
  id: string;
  consulted_at: string;
  channel: Channel;
  source: Source;
}
interface Edit {
  student_id: string;
  name_mentioned: string;
  summary: string;
  concerns: string;
  actions: { what: string; due: string }[];
  follow_up_date: string;
  tags: string;
}
type Step = "pick" | "record" | "upload" | "memo" | { busy: string } | { review: string; text: string; notes: Edit[] };

const MAX_REC_SEC = 90 * 60; // 24kbps opus 로 약 16MB. 25MB 한도 안쪽에서 멈춘다
const day = (d: string) => new Date(`${d}T00:00:00+09:00`).toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" });

async function api<T = Record<string, unknown>>(url: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "요청을 처리하지 못했습니다.");
  return j as T;
}
const msg = (e: unknown) => (e instanceof Error ? e.message : "처리하지 못했습니다.");

const toEdit = (n: DraftNote): Edit => ({
  student_id: n.student_id ?? "",
  name_mentioned: n.name_mentioned,
  summary: n.summary,
  concerns: n.parent_concerns.join("\n"),
  actions: n.agreed_actions.map((a) => ({ what: a.what, due: a.due ?? "" })),
  follow_up_date: n.follow_up_date ?? "",
  tags: n.tags.join(", "),
});
const fromEdit = (e: Edit) => ({
  student_id: e.student_id,
  summary: e.summary,
  parent_concerns: e.concerns.split("\n").map((x) => x.trim()).filter(Boolean),
  agreed_actions: e.actions.filter((a) => a.what.trim()).map((a) => ({ what: a.what.trim(), due: a.due || null })),
  follow_up_date: e.follow_up_date || null,
  tags: e.tags.split(/[,\s]+/).map((t) => t.replace(/^#/, "")).filter(Boolean),
});

export default function ConsultsView({ enabled, notify }: { enabled: boolean; notify: (m: string) => void }) {
  const [step, setStep] = useState<Step>("pick");
  const [err, setErr] = useState<string | null>(null);
  const [channel, setChannel] = useState<Channel>("visit");
  const [date, setDate] = useState(() => kstWeek().today);
  const [roster, setRoster] = useState<StudentRow[]>([]);
  const [list, setList] = useState<{ notes: NoteRow[]; drafts: Draft[]; sttReady: boolean } | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<NoteRow[] | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await api("/api/consults"));
    } catch (e) {
      setErr(msg(e));
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    load();
    api<{ students: StudentRow[] }>("/api/students").then((j) => setRoster(j.students.filter((s) => s.status !== "left")), () => {});
  }, [enabled, load]);

  // 글자로 바꾸기(녹음일 때) → 학생별 정리 → 확인 화면
  const process = async (id: string, source: Source) => {
    setErr(null);
    try {
      if (source !== "memo") {
        setStep({ busy: "녹음을 글자로 바꾸는 중… (10분 녹음에 30초쯤)" });
        await api(`/api/consults/${id}/transcribe`, "POST");
      }
      setStep({ busy: "학생별로 정리하는 중…" });
      const j = await api<{ notes: DraftNote[]; text: string; consulted_at: string; channel: Channel }>(`/api/consults/${id}/summarize`, "POST");
      setDate(j.consulted_at);
      setChannel(j.channel);
      setStep({ review: id, text: j.text, notes: j.notes.map(toEdit) });
    } catch (e) {
      setErr(`${msg(e)} 아래 「정리 안 끝난 상담」에서 이어서 할 수 있습니다.`);
      setStep("pick");
      load();
    }
  };

  const sendAudio = async (blob: Blob, ext: AudioExt, source: "recording" | "upload") => {
    setErr(null);
    setStep({ busy: "녹음 파일을 올리는 중…" });
    try {
      const j = await api<{ id: string; upload: { url: string; mime: string } }>("/api/consults", "POST", { source, ext, channel, consulted_at: date });
      // 서버를 거치지 않고 저장소로 바로 올린다(Vercel 요청 크기 한도 때문)
      const up = await fetch(j.upload.url, { method: "PUT", headers: { "Content-Type": j.upload.mime }, body: blob });
      if (!up.ok) throw new Error("녹음 파일을 올리지 못했습니다. 인터넷 연결을 확인해 주세요.");
      await process(j.id, source);
    } catch (e) {
      setErr(msg(e));
      setStep(source === "recording" ? "pick" : "upload");
    }
  };

  const sendMemo = async (raw_memo: string) => {
    setErr(null);
    setStep({ busy: "메모를 저장하는 중…" });
    try {
      const j = await api<{ id: string }>("/api/consults", "POST", { source: "memo", raw_memo, channel, consulted_at: date });
      await process(j.id, "memo");
    } catch (e) {
      setErr(msg(e));
      setStep("memo");
    }
  };

  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return setFound(null);
    try {
      setFound((await api<{ notes: NoteRow[] }>(`/api/consults?q=${encodeURIComponent(q.trim())}`)).notes);
    } catch (e) {
      setErr(msg(e));
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("이 상담 기록을 지울까요? 같이 정리된 다른 학생의 기록과 녹음 원본도 지워집니다.")) return;
    try {
      await api(`/api/consults/${id}`, "DELETE");
      notify("상담 기록을 지웠습니다");
      setFound((f) => f?.filter((n) => n.consult_id !== id) ?? null);
      load();
    } catch (e) {
      setErr(msg(e));
    }
  };

  const stt = list?.sttReady ?? true;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="학부모 상담" sub="녹음하거나 메모만 적으면 학생별로 정리해 드려요. 확인하고 저장해야 기록됩니다." />
      <div className="flex-1 overflow-auto">
        {!enabled ? (
          <p className="p-8 text-center text-[16px] text-sub">상담 기록은 로그인한 뒤 학원별로 저장됩니다.</p>
        ) : (
          <div className="mx-auto w-full max-w-[820px] px-5 py-6 md:px-8">
            {err && (
              <p role="alert" className="mb-4 rounded-xl bg-bg2 p-3 text-[16px] text-err">
                {err}
              </p>
            )}

            {step === "pick" && (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <BigButton icon={Mic} label="지금 녹음" sub="상담하면서 바로" disabled={!stt} onClick={() => setStep("record")} />
                  <BigButton icon={Upload} label="녹음 파일 올리기" sub="휴대폰 녹음 m4a·mp3" disabled={!stt} onClick={() => setStep("upload")} />
                  <BigButton icon={NotebookPen} label="메모로 입력" sub="키워드만 적어도 돼요" onClick={() => setStep("memo")} />
                </div>
                {!stt && <p className="mt-2 text-[14px] text-sub">음성 인식이 설정되지 않아 녹음·업로드는 쓸 수 없습니다. 메모로 입력해 주세요.</p>}
              </>
            )}

            {(step === "record" || step === "upload" || step === "memo") && (
              <section className="rounded-2xl border border-line p-5">
                <div className="mb-4 flex flex-wrap gap-3">
                  <label className="block">
                    <span className="label">상담한 날</span>
                    <input type="date" className="field" value={date} onChange={(e) => setDate(e.target.value)} />
                  </label>
                  <label className="block">
                    <span className="label">방법</span>
                    <select className="field" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
                      {Object.entries(CHANNEL_LABEL).map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {step === "record" && <Recorder onDone={(b, ext) => sendAudio(b, ext, "recording")} onCancel={() => setStep("pick")} />}
                {step === "upload" && <UploadPick onPick={(f, ext) => sendAudio(f, ext, "upload")} onCancel={() => setStep("pick")} onError={setErr} />}
                {step === "memo" && <MemoInput onSubmit={sendMemo} onCancel={() => setStep("pick")} />}
              </section>
            )}

            {typeof step === "object" && "busy" in step && (
              <p className="flex items-center gap-3 rounded-2xl border border-line p-6 text-[16px]" aria-live="polite">
                <Loader2 size={20} className="animate-spin text-brand" /> {step.busy}
              </p>
            )}

            {typeof step === "object" && "review" in step && (
              <Review
                key={step.review}
                id={step.review}
                text={step.text}
                initial={step.notes}
                roster={roster}
                onCancel={() => {
                  setStep("pick");
                  load();
                }}
                onSaved={(n) => {
                  notify(`${n}명의 상담 기록을 저장했습니다`);
                  setStep("pick");
                  load();
                }}
              />
            )}

            {step === "pick" && list && list.drafts.length > 0 && (
              <section className="mt-8">
                <h2 className="border-b border-ink/80 pb-2 text-[16px] font-bold">정리 안 끝난 상담</h2>
                <ul>
                  {list.drafts.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-3 border-b border-line py-2.5 text-[15px]">
                      <span className="flex-1">
                        {day(d.consulted_at)} · {CHANNEL_LABEL[d.channel]} · {SOURCE_LABEL[d.source]}
                      </span>
                      <button className="btn btn-sm" onClick={() => process(d.id, d.source)}>
                        이어서 정리
                      </button>
                      <button className="btn btn-sm btn-ghost" onClick={() => remove(d.id)}>
                        삭제
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {step === "pick" && (
              <section className="mt-8">
                <form onSubmit={search} className="flex gap-2 border-b border-ink/80 pb-2" role="search">
                  <h2 className="flex-1 self-center text-[16px] font-bold">{found ? `검색 결과 ${found.length}건` : "최근 상담"}</h2>
                  <input className="field h-10 w-48" placeholder="학생 이름·태그·내용" aria-label="상담 검색" value={q} onChange={(e) => setQ(e.target.value)} />
                  <button className="btn btn-sm" aria-label="검색">
                    <Search size={16} />
                  </button>
                  {found && (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => {
                        setQ("");
                        setFound(null);
                      }}
                    >
                      전체
                    </button>
                  )}
                </form>
                {!list ? <Loader2 size={20} className="m-6 animate-spin text-sub" /> : <NoteList notes={found ?? list.notes} showName onDelete={remove} empty={found ? "찾는 상담이 없습니다." : "아직 저장한 상담이 없습니다."} />}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function BigButton({ icon: Icon, label, sub, disabled, onClick }: { icon: typeof Mic; label: string; sub: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button className="flex min-h-28 flex-col items-start justify-center gap-1 rounded-2xl border border-line bg-white p-5 text-left hover:bg-bg2 disabled:opacity-45" disabled={disabled} onClick={onClick}>
      <Icon size={24} className="text-brand" />
      <span className="text-[17px] font-bold">{label}</span>
      <span className="text-[14px] text-sub">{sub}</span>
    </button>
  );
}

function Recorder({ onDone, onCancel }: { onDone: (b: Blob, ext: AudioExt) => void; onCancel: () => void }) {
  const [told, setTold] = useState(false);
  const [sec, setSec] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const stop = () => rec.current?.state === "recording" && rec.current.stop();
  // 화면을 벗어나면 마이크를 끈다(저장하지 않음)
  useEffect(
    () => () => {
      if (rec.current) rec.current.onstop = null;
      stop();
      rec.current?.stream.getTracks().forEach((t) => t.stop());
    },
    [],
  );
  useEffect(() => {
    if (sec === null) return;
    if (sec >= MAX_REC_SEC) {
      stop();
      return;
    }
    const t = setTimeout(() => setSec(sec + 1), 1000);
    return () => clearTimeout(t);
  }, [sec]);

  const start = async () => {
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // 크롬·엣지는 webm(opus), 사파리는 mp4 로 녹음된다
      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/mp4";
      const r = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 24_000 });
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        onDone(new Blob(chunks, { type: mime.split(";")[0] }), mime.startsWith("audio/webm") ? "webm" : "mp4");
      };
      r.start(1000);
      rec.current = r;
      setSec(0);
    } catch {
      setErr("마이크를 쓸 수 없습니다. 브라우저 주소창의 마이크 권한을 허용해 주세요.");
    }
  };

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  return sec === null ? (
    <div>
      <label className="flex items-start gap-3 text-[16px]">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={told} onChange={(e) => setTold(e.target.checked)} />
        <span>상대방(학부모)에게 녹음 사실을 알렸습니다.</span>
      </label>
      {err && (
        <p role="alert" className="mt-2 text-[16px] text-err">
          {err}
        </p>
      )}
      <div className="mt-4 flex gap-2">
        <button className="btn btn-primary" disabled={!told} onClick={start}>
          <Mic size={16} /> 녹음 시작
        </button>
        <button className="btn" onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  ) : (
    <div className="flex items-center gap-4">
      <span className="h-3 w-3 animate-pulse rounded-full bg-err" aria-hidden />
      <span className="text-[22px] font-bold tabular-nums" aria-live="off">
        {mmss(sec)}
      </span>
      <span className="text-[14px] text-sub">최대 {MAX_REC_SEC / 60}분</span>
      <button className="btn btn-primary ml-auto" onClick={stop}>
        <Square size={16} /> 녹음 끝내고 정리하기
      </button>
    </div>
  );
}

function UploadPick({ onPick, onCancel, onError }: { onPick: (f: File, ext: AudioExt) => void; onCancel: () => void; onError: (m: string) => void }) {
  const pick = (f: File | undefined) => {
    if (!f) return;
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    if (!(ext in AUDIO_MIME)) return onError("m4a·mp3·webm 녹음 파일만 올릴 수 있습니다.");
    if (f.size > MAX_AUDIO_BYTES) return onError("25MB 이하 파일만 올릴 수 있습니다. 긴 상담은 나눠서 녹음해 주세요.");
    onPick(f, ext as AudioExt);
  };
  return (
    <div>
      <label className="btn btn-primary cursor-pointer">
        <Upload size={16} /> 파일 고르기
        <input type="file" className="sr-only" accept=".m4a,.mp3,.webm,.mp4,audio/*" onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      <button className="btn ml-2" onClick={onCancel}>
        취소
      </button>
      <p className="mt-2 text-[14px] text-sub">m4a·mp3·webm, 25MB 이하. 녹음은 등록 30일 뒤 자동으로 지워지고 글자와 정리만 남습니다.</p>
    </div>
  );
}

function MemoInput({ onSubmit, onCancel }: { onSubmit: (t: string) => void; onCancel: () => void }) {
  const [t, setT] = useState("");
  return (
    <div>
      <label className="block">
        <span className="label">상담 메모</span>
        <textarea
          className="field resize-y"
          rows={5}
          maxLength={4000}
          autoFocus
          placeholder="예: 민준 어머니, 단어 시험 약함, 방학 특강 문의, 다음 주 재상담"
          value={t}
          onChange={(e) => setT(e.target.value)}
        />
      </label>
      <div className="mt-3 flex gap-2">
        <button className="btn btn-primary" disabled={t.trim().length < 2} onClick={() => onSubmit(t.trim())}>
          정리하기
        </button>
        <button className="btn" onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  );
}

function Review({ id, text, initial, roster, onCancel, onSaved }: { id: string; text: string; initial: Edit[]; roster: StudentRow[]; onCancel: () => void; onSaved: (n: number) => void }) {
  const [notes, setNotes] = useState(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, patch: Partial<Edit>) => setNotes(notes.map((n, j) => (j === i ? { ...n, ...patch } : n)));
  const blank: Edit = { student_id: "", name_mentioned: "", summary: "", concerns: "", actions: [], follow_up_date: "", tags: "" };

  const save = async () => {
    const p = ConfirmBody.safeParse({ notes: notes.map(fromEdit) });
    if (!p.success) return setErr(p.error.issues[0]?.message ?? "입력값을 확인해 주세요.");
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/consults/${id}`, "PUT", p.data);
      onSaved(p.data.notes.length);
    } catch (e) {
      setErr(msg(e));
      setBusy(false);
    }
  };

  return (
    <section aria-label="상담 정리 확인">
      <h2 className="text-[18px] font-bold">정리 확인</h2>
      <p className="mt-1 text-[15px] text-sub">AI가 정리한 초안입니다. 학생 연결과 내용을 확인하고 고친 뒤 저장하세요.</p>
      <details className="mt-3 rounded-xl bg-bg2 p-3 text-[15px]">
        <summary className="cursor-pointer font-semibold">상담 원문 보기</summary>
        <p className="mt-2 whitespace-pre-wrap leading-7">{text}</p>
      </details>
      {notes.map((n, i) => (
        <div key={i} className="mt-4 rounded-2xl border border-line p-5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block min-w-[200px] flex-1">
              <span className="label">학생</span>
              <select className="field" value={n.student_id} onChange={(e) => set(i, { student_id: e.target.value })}>
                <option value="">학생을 고르세요</option>
                {roster.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} {s.grade ?? ""}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn btn-ghost" aria-label="이 학생 정리 빼기" onClick={() => setNotes(notes.filter((_, j) => j !== i))}>
              <X size={16} /> 빼기
            </button>
          </div>
          {n.name_mentioned && (
            <p className={`mt-1 text-[14px] ${n.student_id ? "text-sub" : "text-warn"}`}>
              상담에서 부른 이름: {n.name_mentioned}
              {!n.student_id && " · 명단에서 찾지 못했거나 같은 이름이 여럿입니다. 직접 골라 주세요."}
            </p>
          )}
          <label className="mt-3 block">
            <span className="label">요약</span>
            <textarea className="field resize-y" rows={4} maxLength={2000} value={n.summary} onChange={(e) => set(i, { summary: e.target.value })} />
          </label>
          <label className="mt-3 block">
            <span className="label">학부모 걱정·요청 (한 줄에 하나)</span>
            <textarea className="field resize-y" rows={2} value={n.concerns} onChange={(e) => set(i, { concerns: e.target.value })} />
          </label>
          <fieldset className="mt-3">
            <legend className="label">약속한 할 일</legend>
            {n.actions.map((a, k) => (
              <div key={k} className="mb-2 flex gap-2">
                <input className="field flex-1" aria-label="할 일" maxLength={300} value={a.what} onChange={(e) => set(i, { actions: n.actions.map((x, j) => (j === k ? { ...x, what: e.target.value } : x)) })} />
                <input type="date" className="field w-40" aria-label="기한" value={a.due} onChange={(e) => set(i, { actions: n.actions.map((x, j) => (j === k ? { ...x, due: e.target.value } : x)) })} />
                <button className="btn btn-ghost" aria-label="할 일 빼기" onClick={() => set(i, { actions: n.actions.filter((_, j) => j !== k) })}>
                  <X size={16} />
                </button>
              </div>
            ))}
            <button className="btn btn-sm" onClick={() => set(i, { actions: [...n.actions, { what: "", due: "" }] })}>
              <Plus size={14} /> 할 일 추가
            </button>
          </fieldset>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label">다음 상담 예정일</span>
              <input type="date" className="field" value={n.follow_up_date} onChange={(e) => set(i, { follow_up_date: e.target.value })} />
            </label>
            <label className="block">
              <span className="label">태그 (쉼표로 구분)</span>
              <input className="field" placeholder="성적, 특강" value={n.tags} onChange={(e) => set(i, { tags: e.target.value })} />
            </label>
          </div>
        </div>
      ))}
      <button className="btn mt-4" onClick={() => setNotes([...notes, blank])}>
        <Plus size={16} /> 학생 더하기
      </button>
      {err && (
        <p role="alert" className="mt-3 text-[16px] text-err">
          {err}
        </p>
      )}
      <div className="mt-5 flex gap-2">
        <button className="btn btn-primary" disabled={busy || notes.length === 0} onClick={save}>
          {busy && <Loader2 size={16} className="animate-spin" />} 저장
        </button>
        <button className="btn" disabled={busy} onClick={onCancel}>
          나중에 하기
        </button>
      </div>
    </section>
  );
}

function NoteList({ notes, showName, onDelete, empty }: { notes: NoteRow[]; showName?: boolean; onDelete?: (consultId: string) => void; empty: string }) {
  if (!notes.length) return <p className="py-6 text-[15px] text-sub">{empty}</p>;
  return (
    <ul>
      {notes.map((n) => (
        <li key={n.id} className="border-b border-line py-4 text-[15px]">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[14px] text-sub">
            <span>
              {day(n.consulted_at)} · {CHANNEL_LABEL[n.channel]}
            </span>
            {showName && (
              <a className="text-[16px] font-bold text-ink underline-offset-4 hover:underline" href={`#/students/${n.student_id}`}>
                {n.student_name}
              </a>
            )}
            {n.tags.map((t) => (
              <span key={t} className="rounded-full bg-bg2 px-2 text-[13px]">
                #{t}
              </span>
            ))}
            {onDelete && (
              <button className="ml-auto text-[13px] underline underline-offset-2 hover:text-err" onClick={() => onDelete(n.consult_id)}>
                삭제
              </button>
            )}
          </p>
          <p className="mt-1 whitespace-pre-wrap leading-7">{n.summary}</p>
          {n.parent_concerns.length > 0 && <p className="mt-1 text-sub">걱정·요청: {n.parent_concerns.join(" · ")}</p>}
          {n.agreed_actions.length > 0 && <p className="text-sub">할 일: {n.agreed_actions.map((a) => a.what + (a.due ? ` (${day(a.due)}까지)` : "")).join(" · ")}</p>}
          {n.follow_up_date && <p className="text-sub">다음 상담: {day(n.follow_up_date)}</p>}
        </li>
      ))}
    </ul>
  );
}

/** 학생 상세: 기본 정보 · 다음 상담 예정일 · 약속한 할 일 · 상담 타임라인 */
export function StudentConsults({ id }: { id: string }) {
  const [student, setStudent] = useState<StudentRow | null | undefined>(undefined);
  const [notes, setNotes] = useState<NoteRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ students: StudentRow[] }>("/api/students").then((j) => setStudent(j.students.find((s) => s.id === id) ?? null), (e) => setErr(msg(e)));
    api<{ notes: NoteRow[] }>(`/api/consults?student=${id}`).then((j) => setNotes(j.notes), (e) => setErr(msg(e)));
  }, [id]);

  const today = kstWeek().today;
  const next = notes ? dueFollowUps(notes, today, "9999-12-31")[0]?.follow_up_date : null;
  const actions = (notes ?? []).flatMap((n) => n.agreed_actions.map((a) => ({ ...a, at: n.consulted_at })));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title={student ? `${student.name} 학생` : "학생"}
        sub={student ? [student.grade, student.parent_name, formatPhone(student.parent_phone)].filter(Boolean).join(" · ") : undefined}
        actions={
          <>
            <a className="btn" href="#/students">
              학생 명단
            </a>
            <a className="btn btn-primary" href="#/consults">
              새 상담
            </a>
          </>
        }
      />
      <div className="flex-1 overflow-auto">
        <div className="mx-auto w-full max-w-[820px] px-5 py-6 md:px-8">
          {err ? (
            <p className="text-[16px] text-err">{err}</p>
          ) : student === null ? (
            <p className="text-[16px] text-sub">학생을 찾지 못했습니다.</p>
          ) : !notes ? (
            <Loader2 size={20} className="animate-spin text-sub" />
          ) : (
            <>
              <p className="text-[16px]">
                다음 상담 예정: <b>{next ? day(next) : "없음"}</b>
              </p>
              {actions.length > 0 && (
                <section className="mt-6">
                  <h2 className="border-b border-ink/80 pb-2 text-[16px] font-bold">약속한 할 일</h2>
                  <ul>
                    {actions.map((a, i) => (
                      <li key={i} className="flex gap-3 border-b border-line py-2 text-[15px]">
                        <span className="flex-1">{a.what}</span>
                        <span className={`text-sub ${a.due && a.due < today ? "text-warn" : ""}`}>{a.due ? `${day(a.due)}까지` : `${day(a.at)} 상담`}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <section className="mt-6">
                <h2 className="border-b border-ink/80 pb-2 text-[16px] font-bold">상담 기록 {notes.length}건</h2>
                <NoteList notes={notes} empty="아직 상담 기록이 없습니다." />
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** 홈 화면용: 오늘·이번 주 재상담 예정 학생(없으면 아무것도 안 보임) */
export function FollowUpsToday() {
  const [due, setDue] = useState<{ notes: NoteRow[]; today: string } | null>(null);
  useEffect(() => {
    api<{ notes: NoteRow[]; today: string }>("/api/consults?due=week").then(setDue, () => {});
  }, []);
  if (!due?.notes.length) return null;
  return (
    <div className="mt-6 border-l-2 border-brand py-1 pl-4 text-[14px]">
      <p className="font-semibold">이번 주 재상담 예정</p>
      <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        {due.notes.map((n) => (
          <li key={n.student_id}>
            <a className="underline-offset-4 hover:underline" href={`#/students/${n.student_id}`}>
              <b className={n.follow_up_date === due.today ? "text-brand-dark" : ""}>{n.follow_up_date === due.today ? "오늘" : day(n.follow_up_date!)}</b> {n.student_name}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
