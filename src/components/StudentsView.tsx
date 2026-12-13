"use client";

// 학생 명단: 표 + 추가/수정 폼 + 엑셀/CSV 붙여 넣기 + 이번 달 결제 안내 문자(미리보기 후 발송, 납부 표시, 문구 설정).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardPaste, Loader2, MessageSquare, Plus } from "lucide-react";
import { firstIssue, formatPhone, parseStudentPaste, PASTE_COLUMNS, STATUS_LABEL, StudentInput, type StudentRow, type StudentStatus } from "@/lib/students";
import { dueDay, kstToday, noticeBlock, noticeBody, PLACEHOLDERS, smsBytes, smsType } from "@/lib/tuitionNotice";
import { StudentConsults } from "./ConsultsView";
import { PageHeader } from "./ui";

interface Notice {
  period: string;
  messages: { student_id: string | null; status: "queued" | "sent" | "failed"; error: string | null; sent_at: string | null }[];
  paid: { student_id: string }[];
}

type Mode = null | { kind: "paste" } | { kind: "form"; student: StudentRow | null };

const STATUS_TONE: Record<StudentStatus, string> = { active: "text-ok", paused: "text-warn", left: "text-sub" };
const won = (n: number | null) => (n === null ? "" : `${n.toLocaleString("ko-KR")}원`);
const day = (s: StudentRow) => (s.billing_day ? `매달 ${s.billing_day}일${s.sms_enabled ? " · 문자" : ""}` : "");

async function send(url: string, method: "POST" | "PATCH" | "PUT" | "DELETE", body?: unknown) {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "저장하지 못했습니다.");
  return j;
}

/** id 가 있으면 학생 상세(상담 기록), 없으면 명단 */
export default function StudentsView({ id, enabled, notify }: { id?: string; enabled: boolean; notify: (m: string) => void }) {
  return id && enabled ? <StudentConsults id={id} /> : <StudentList enabled={enabled} notify={notify} />;
}

function StudentList({ enabled, notify }: { enabled: boolean; notify: (m: string) => void }) {
  const [list, setList] = useState<StudentRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [tab, setTab] = useState<"list" | "sms">("list");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [previewing, setPreviewing] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const [r, m] = await Promise.all([fetch("/api/students"), fetch("/api/sms/messages")]);
    const j = await r.json().catch(() => ({}));
    if (r.ok) setList(j.students);
    else setError(j.error || "학생 명단을 불러오지 못했습니다.");
    if (m.ok) setNotice(await m.json());
  }, []);
  useEffect(() => {
    if (enabled) load();
  }, [enabled, load]);

  const open = (m: Mode) => {
    setMode(m);
    top.current?.scrollIntoView({ block: "start" });
  };
  const done = async (msg: string) => {
    setMode(null);
    await load();
    notify(msg);
  };
  const togglePaid = async (s: StudentRow, paid: boolean) => {
    try {
      await send(`/api/students/${s.id}/paid`, paid ? "DELETE" : "POST");
      await load();
      notify(paid ? `${s.name} 납부 완료를 취소했습니다` : `${s.name} 이번 달 납부 완료`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "저장하지 못했습니다.");
    }
  };

  const active = list?.filter((s) => s.status === "active").length ?? 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="학생 명단"
        sub={list ? `재원 ${active}명 · 전체 ${list.length}명` : undefined}
        actions={
          enabled && (
            <>
              <button className="btn" onClick={() => open({ kind: "paste" })}>
                <ClipboardPaste size={16} /> 엑셀로 여러 명
              </button>
              <button className="btn btn-primary" onClick={() => open({ kind: "form", student: null })}>
                <Plus size={16} /> 학생 추가
              </button>
            </>
          )
        }
      />
      {enabled && (
        <nav className="flex shrink-0 gap-1 border-b border-line bg-white px-4 md:px-6" role="tablist" aria-label="학생 관리">
          {([["list", "명단"], ["sms", "문자 설정"]] as const).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={tab === v} onClick={() => setTab(v)}
              className={`min-h-11 border-b-2 px-3 text-[16px] font-semibold ${tab === v ? "border-ink text-ink" : "border-transparent text-sub"}`}>
              {l}
            </button>
          ))}
        </nav>
      )}
      <div className="flex-1 overflow-auto">
        <div ref={top} />
        {enabled && tab === "sms" ? (
          <SmsSettings sample={list?.find((s) => !noticeBlock(s)) ?? null} notify={notify} />
        ) : !enabled ? (
          <p className="p-8 text-center text-[16px] text-sub">학생 명단은 로그인한 뒤 학원별로 저장됩니다.</p>
        ) : error ? (
          <p className="p-8 text-center text-[16px] text-sub">{error}</p>
        ) : !list ? (
          <Loader2 size={20} className="m-8 animate-spin text-sub" />
        ) : (
          <>
            {mode?.kind === "form" && <StudentForm key={mode.student?.id ?? "new"} student={mode.student} onCancel={() => setMode(null)} onDone={done} />}
            {mode?.kind === "paste" && <PastePanel onCancel={() => setMode(null)} onDone={done} />}
            {picked.size > 0 && !previewing && (
              <div className="flex flex-wrap items-center gap-3 border-b border-line bg-bg2 px-5 py-3 text-[16px] md:px-8">
                <b>{picked.size}명 선택</b>
                <button className="btn btn-primary" onClick={() => setPreviewing(true)}>
                  <MessageSquare size={16} /> 이번 달 안내 문자 미리보기
                </button>
                <button className="btn btn-ghost" onClick={() => setPicked(new Set())}>
                  선택 해제
                </button>
              </div>
            )}
            {previewing && (
              <SendPanel
                key={[...picked].sort().join()}
                ids={[...picked]}
                onCancel={() => setPreviewing(false)}
                onDone={async (msg) => {
                  setPreviewing(false);
                  setPicked(new Set());
                  await load();
                  notify(msg);
                }}
              />
            )}
            {list.length === 0 ? (
              !mode && <p className="p-8 text-center text-[16px] text-sub">아직 등록한 학생이 없습니다. 「학생 추가」나 「엑셀로 여러 명」으로 시작하세요.</p>
            ) : (
              <StudentTable
                list={list}
                notice={notice}
                picked={picked}
                onPick={(next) => {
                  setPicked(next);
                  setPreviewing(false);
                }}
                onPaid={togglePaid}
                onEdit={(s) => open({ kind: "form", student: s })}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 이번 달 안내 상태: 납부 완료 > 발송 기록 > 예정일 */
function noticeState(s: StudentRow, n: Notice) {
  const paid = n.paid.some((p) => p.student_id === s.id);
  if (paid) return { paid, text: "납부 완료", tone: "text-ok" };
  const m = n.messages.find((x) => x.student_id === s.id);
  if (m?.status === "sent") return { paid, text: `보냄${m.sent_at ? ` ${new Date(m.sent_at).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })}` : ""}`, tone: "" };
  if (m?.status === "failed") return { paid, text: "실패", tone: "text-err", title: m.error ?? undefined };
  if (m?.status === "queued") return { paid, text: "보내는 중", tone: "text-sub" };
  if (!s.billing_day) return { paid, text: "", tone: "" };
  return { paid, text: `${dueDay(s.billing_day, kstToday().last)}일 예정${s.sms_enabled ? "" : " · 문자 꺼짐"}`, tone: "text-sub" };
}

function StudentTable({ list, notice, picked, onPick, onPaid, onEdit }: {
  list: StudentRow[];
  notice: Notice | null;
  picked: Set<string>;
  onPick: (next: Set<string>) => void;
  onPaid: (s: StudentRow, paid: boolean) => void;
  onEdit: (s: StudentRow) => void;
}) {
  // 재원 → 휴원 → 퇴원, 그 안에서는 이름순(서버가 이름순으로 준다)
  const rows = [...list].sort((a, b) => Object.keys(STATUS_LABEL).indexOf(a.status) - Object.keys(STATUS_LABEL).indexOf(b.status));
  const edit = (s: StudentRow) => (
    <button className="btn btn-ghost" aria-label={`${s.name} 수정`} onClick={() => onEdit(s)}>
      수정
    </button>
  );
  const pick = (s: StudentRow) => (
    <input type="checkbox" className="h-5 w-5" aria-label={`${s.name} 선택`} checked={picked.has(s.id)}
      onChange={(e) => {
        const next = new Set(picked);
        if (e.target.checked) next.add(s.id);
        else next.delete(s.id);
        onPick(next);
      }} />
  );
  const status = (s: StudentRow) => {
    if (!notice) return null;
    const st = noticeState(s, notice);
    return (
      <span className="flex flex-wrap items-center gap-x-2">
        <span className={`font-semibold ${st.tone}`} title={st.title}>{st.text}</span>
        {st.title && <span className="sr-only">{st.title}</span>}
        {s.status === "active" && s.tuition_amount !== null && (
          <button className="btn btn-ghost min-h-9 px-2 text-[14px]" onClick={() => onPaid(s, st.paid)}>
            {st.paid ? "취소" : "납부 완료"}
          </button>
        )}
      </span>
    );
  };
  const allPicked = rows.length > 0 && rows.every((s) => picked.has(s.id));
  return (
    <>
      <table className="hidden w-full text-left text-[16px] md:table">
        <thead className="border-b border-line bg-bg2 text-[14px] text-sub">
          <tr>
            <th scope="col" className="w-12 py-2.5 pl-8">
              <input type="checkbox" className="h-5 w-5" aria-label="모두 선택" checked={allPicked} onChange={() => onPick(new Set(allPicked ? [] : rows.map((s) => s.id)))} />
            </th>
            {["이름", "학년", "학부모 연락처", "원비", "안내일", "이번 달 안내", "상태", ""].map((h) => (
              <th key={h} scope="col" className="px-4 py-2.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-bg2">
          {rows.map((s) => (
            <tr key={s.id} className={s.status === "left" ? "text-sub" : undefined}>
              <td className="py-2 pl-8">{pick(s)}</td>
              <td className="px-4 py-2 font-semibold">
                <a className="underline-offset-4 hover:underline" href={`#/students/${s.id}`}>
                  {s.name}
                </a>
              </td>
              <td className="px-4 py-2">{s.grade}</td>
              <td className="px-4 py-2">
                {s.parent_name}
                {s.parent_phone && <span className="block tabular-nums">{formatPhone(s.parent_phone)}</span>}
              </td>
              <td className="px-4 py-2 tabular-nums">{won(s.tuition_amount)}</td>
              <td className="px-4 py-2">{day(s)}</td>
              <td className="px-4 py-2">{status(s)}</td>
              <td className={`px-4 py-2 font-semibold ${STATUS_TONE[s.status]}`}>{STATUS_LABEL[s.status]}</td>
              <td className="py-1 pr-6 text-right">{edit(s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-bg2 md:hidden">
        {rows.map((s) => (
          <li key={s.id} className="flex items-start gap-3 px-5 py-3 text-[16px]">
            <span className="pt-0.5">{pick(s)}</span>
            <div className="min-w-0 flex-1">
              <p>
                <a className="font-semibold underline-offset-4 hover:underline" href={`#/students/${s.id}`}>
                  {s.name}
                </a>{" "}
                <span className="text-sub">{s.grade}</span>{" "}
                <span className={`text-[14px] font-semibold ${STATUS_TONE[s.status]}`}>{STATUS_LABEL[s.status]}</span>
              </p>
              {(s.parent_name || s.parent_phone) && (
                <p className="text-sub">
                  {s.parent_name} {s.parent_phone && <a className="tabular-nums underline underline-offset-2" href={`tel:${s.parent_phone}`}>{formatPhone(s.parent_phone)}</a>}
                </p>
              )}
              {(s.tuition_amount !== null || s.billing_day) && <p className="text-sub">{[won(s.tuition_amount), day(s)].filter(Boolean).join(" · ")}</p>}
              {status(s)}
            </div>
            {edit(s)}
          </li>
        ))}
      </ul>
    </>
  );
}

const toForm = (s: StudentRow | null) => ({
  name: s?.name ?? "",
  grade: s?.grade ?? "",
  parent_name: s?.parent_name ?? "",
  parent_phone: formatPhone(s?.parent_phone ?? null),
  tuition_amount: s?.tuition_amount?.toString() ?? "",
  billing_day: s?.billing_day?.toString() ?? "",
  sms_enabled: s?.sms_enabled ?? false,
  status: s?.status ?? ("active" as StudentStatus),
  memo: s?.memo ?? "",
});

function StudentForm({ student, onCancel, onDone }: { student: StudentRow | null; onCancel: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState(() => toForm(student));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false); // 삭제 두 번 눌러 확인
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });

  const save = async () => {
    const p = StudentInput.safeParse({
      ...f,
      tuition_amount: f.tuition_amount ? Number(f.tuition_amount) : null,
      billing_day: f.billing_day ? Number(f.billing_day) : null,
    });
    if (!p.success) return setErr(firstIssue(p.error));
    setBusy(true);
    setErr(null);
    try {
      if (student) await send(`/api/students/${student.id}`, "PATCH", p.data);
      else await send("/api/students", "POST", { students: [p.data] });
      onDone(student ? "저장했습니다" : `${p.data.name} 학생을 추가했습니다`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "저장하지 못했습니다.");
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!student) return;
    if (!sure) return setSure(true);
    setBusy(true);
    try {
      await send(`/api/students/${student.id}`, "DELETE");
      onDone("삭제했습니다");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "삭제하지 못했습니다.");
      setBusy(false);
    }
  };

  const input = (k: "name" | "grade" | "parent_name" | "parent_phone" | "tuition_amount", label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="label">{label}</span>
      <input className="field" value={f[k]} onChange={(e) => set(k, e.target.value)} {...extra} />
    </label>
  );

  return (
    <section className="border-b border-line bg-bg2 px-5 py-5 md:px-8" aria-label={student ? "학생 정보 수정" : "학생 추가"}>
      <h2 className="mb-3 text-[17px] font-bold">{student ? `${student.name} 학생 정보 수정` : "학생 추가"}</h2>
      <div className="grid max-w-3xl gap-3 sm:grid-cols-2">
        {input("name", "이름 (필수)", { maxLength: 40, autoFocus: true })}
        {input("grade", "학년", { maxLength: 20, placeholder: "예: 중2" })}
        {input("parent_name", "학부모 이름", { maxLength: 40 })}
        {input("parent_phone", "학부모 휴대폰", { type: "tel", inputMode: "tel", placeholder: "010-1234-5678", maxLength: 20 })}
        <label className="block">
          <span className="label">원비 (원)</span>
          <input
            className="field tabular-nums"
            inputMode="numeric"
            placeholder="예: 350000"
            value={f.tuition_amount}
            onChange={(e) => set("tuition_amount", e.target.value.replace(/\D/g, "").slice(0, 9))}
          />
          {f.tuition_amount && <span className="mt-1 block text-[14px] text-sub">{won(Number(f.tuition_amount))}</span>}
        </label>
        <label className="block">
          <span className="label">결제 안내일</span>
          <select className="field" value={f.billing_day} onChange={(e) => set("billing_day", e.target.value)}>
            <option value="">정하지 않음</option>
            {Array.from({ length: 31 }, (_, i) => (
              <option key={i + 1} value={i + 1}>{`매달 ${i + 1}일`}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">상태</span>
          <select className="field" value={f.status} onChange={(e) => set("status", e.target.value as StudentStatus)}>
            {Object.entries(STATUS_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-3 self-end text-[16px]">
          <input type="checkbox" className="h-5 w-5" checked={f.sms_enabled} onChange={(e) => set("sms_enabled", e.target.checked)} />
          결제 안내 문자 보내기
        </label>
        <label className="block sm:col-span-2">
          <span className="label">메모</span>
          <textarea className="field resize-none" rows={2} maxLength={500} value={f.memo} onChange={(e) => set("memo", e.target.value)} />
        </label>
      </div>
      {err && (
        <p role="alert" className="mt-3 text-[16px] text-err">
          {err}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy || !f.name.trim()} onClick={save}>
          {busy && <Loader2 size={16} className="animate-spin" />} 저장
        </button>
        <button className="btn" disabled={busy} onClick={onCancel}>
          취소
        </button>
        {student && (
          <button className={`btn ml-auto ${sure ? "border-err text-err" : "btn-ghost"}`} disabled={busy} onClick={remove}>
            {sure ? "정말 삭제" : "삭제"}
          </button>
        )}
      </div>
    </section>
  );
}

function PastePanel({ onCancel, onDone }: { onCancel: () => void; onDone: (msg: string) => void }) {
  const [raw, setRaw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { rows, errors } = useMemo(() => parseStudentPaste(raw), [raw]);

  const add = async () => {
    setBusy(true);
    setErr(null);
    try {
      await send("/api/students", "POST", { students: rows });
      onDone(`${rows.length}명을 추가했습니다`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "저장하지 못했습니다.");
      setBusy(false);
    }
  };

  return (
    <section className="border-b border-line bg-bg2 px-5 py-5 md:px-8" aria-label="엑셀로 여러 명 추가">
      <h2 className="text-[17px] font-bold">엑셀로 여러 명 추가</h2>
      <p className="mt-1 max-w-3xl text-[16px] text-sub">
        엑셀에서 아래 순서의 칸을 그대로 복사해 붙여 넣으세요. 쉼표로 구분한 CSV도 됩니다. 비어 있는 칸은 나중에 채워도 됩니다.
      </p>
      <p className="mt-2 text-[16px] font-semibold">{PASTE_COLUMNS.join(" · ")}</p>
      <textarea
        className="field mt-3 max-w-3xl font-mono"
        rows={6}
        aria-label="붙여 넣을 학생 목록"
        placeholder={"김하나\t중2\t김엄마\t010-1234-5678\t350000\t25"}
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
      />
      {raw.trim() && (
        <div className="mt-3 max-w-3xl text-[16px]" aria-live="polite">
          <p>
            추가할 학생 <b>{rows.length}명</b>
            {errors.length > 0 && <span className="text-err"> · 확인할 줄 {errors.length}개 (이 줄은 빼고 추가합니다)</span>}
          </p>
          {errors.length > 0 && (
            <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto rounded-xl bg-white p-3 ring-1 ring-line">
              {errors.map((e) => (
                <li key={e.line}>
                  <b>{e.line}번째 줄</b>: {e.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {err && (
        <p role="alert" className="mt-3 text-[16px] text-err">
          {err}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy || rows.length === 0} onClick={add}>
          {busy && <Loader2 size={16} className="animate-spin" />} {rows.length > 0 ? `${rows.length}명 추가` : "추가"}
        </button>
        <button className="btn" disabled={busy} onClick={onCancel}>
          취소
        </button>
      </div>
    </section>
  );
}

interface PreviewItem {
  student_id: string;
  name: string;
  phone: string;
  body: string;
  bytes: number;
  type: "SMS" | "LMS";
  skip: string | null;
}

/** 선택한 학생의 실제 문자를 먼저 보여 주고, 확인한 뒤에만 보낸다 */
function SendPanel({ ids, onCancel, onDone }: { ids: string[]; onCancel: () => void; onDone: (msg: string) => void }) {
  const [items, setItems] = useState<PreviewItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sel] = useState(ids); // 선택이 바뀌면 부모가 key 로 새로 만든다
  useEffect(() => {
    send("/api/sms/send", "POST", { student_ids: sel, preview: true })
      .then((j) => setItems(j.items))
      .catch((e) => setErr(e instanceof Error ? e.message : "미리보기를 만들지 못했습니다."));
  }, [sel]);
  const ready = items?.filter((i) => !i.skip) ?? [];

  const go = async () => {
    setBusy(true);
    setErr(null);
    try {
      const j = await send("/api/sms/send", "POST", { student_ids: ready.map((i) => i.student_id) });
      const rs = j.results as { status: string; error?: string }[];
      const n = (k: string) => rs.filter((r) => r.status === k).length;
      const bad = rs.find((r) => r.status === "failed" || r.status === "limit");
      onDone([`보냄 ${n("sent")}건`, n("failed") + n("limit") && `실패 ${n("failed") + n("limit")}건`, n("skipped") && `건너뜀 ${n("skipped")}건`].filter(Boolean).join(" · ") + (bad?.error ? ` (${bad.error})` : ""));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "보내지 못했습니다.");
      setBusy(false);
    }
  };

  return (
    <section className="border-b border-line bg-bg2 px-5 py-5 md:px-8" aria-label="안내 문자 미리보기">
      <h2 className="text-[17px] font-bold">이번 달 안내 문자 미리보기</h2>
      <p className="mt-1 text-[16px] text-sub">아래 내용 그대로 학부모님께 갑니다. 확인한 뒤 보내세요.</p>
      {!items && !err && <Loader2 size={20} className="mt-3 animate-spin text-sub" />}
      {items && (
        <ul className="mt-3 max-h-[50vh] max-w-3xl space-y-2 overflow-y-auto">
          {items.map((i) => (
            <li key={i.student_id} className="rounded-xl bg-white p-3 ring-1 ring-line">
              <p className="text-[14px] text-sub">
                <b className="text-ink">{i.name}</b> · <span className="tabular-nums">{i.phone || "번호 없음"}</span>
                {!i.skip && ` · ${i.type} ${i.bytes}바이트`}
              </p>
              {i.skip ? <p className="mt-1 text-[16px] text-warn">보내지 않음: {i.skip}</p> : <p className="mt-1 whitespace-pre-wrap text-[16px]">{i.body}</p>}
            </li>
          ))}
        </ul>
      )}
      {err && (
        <p role="alert" className="mt-3 text-[16px] text-err">
          {err}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={busy || ready.length === 0} onClick={go}>
          {busy && <Loader2 size={16} className="animate-spin" />} {ready.length}명에게 보내기
        </button>
        <button className="btn" disabled={busy} onClick={onCancel}>
          취소
        </button>
      </div>
    </section>
  );
}

const SAMPLE: StudentRow = { id: "", name: "김하나", grade: null, school_id: null, parent_name: "김엄마", parent_phone: "01012345678", tuition_amount: 350000, billing_day: 25, sms_enabled: true, status: "active", memo: null };

/** 학원 문구: 치환자 버튼으로 넣고, 실제 학생(없으면 예시)으로 미리 본다 */
function SmsSettings({ sample, notify }: { sample: StudentRow | null; notify: (m: string) => void }) {
  const [f, setF] = useState<{ template: string; bank_text: string; saved: boolean; academy: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    fetch("/api/sms/settings")
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (r.ok) setF(j);
        else setErr(j.error || "문자 설정을 불러오지 못했습니다.");
      })
      .catch(() => setErr("문자 설정을 불러오지 못했습니다."));
  }, []);
  if (!f) return err ? <p className="p-8 text-center text-[16px] text-sub">{err}</p> : <Loader2 size={20} className="m-8 animate-spin text-sub" />;

  const insert = (k: string) => {
    const el = ta.current;
    const tok = `{${k}}`;
    const a = el?.selectionStart ?? f.template.length;
    const b = el?.selectionEnd ?? f.template.length;
    setF({ ...f, template: f.template.slice(0, a) + tok + f.template.slice(b) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(a + tok.length, a + tok.length);
    });
  };
  const preview = noticeBody(f.template, f.bank_text || null, f.academy, sample ?? SAMPLE, kstToday().period);
  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await send("/api/sms/settings", "PUT", { template: f.template, bank_text: f.bank_text });
      setF({ ...f, saved: true });
      notify("문자 설정을 저장했습니다");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "저장하지 못했습니다.");
    }
    setBusy(false);
  };

  return (
    <section className="max-w-3xl px-5 py-5 md:px-8" aria-label="문자 설정">
      <p className="text-[16px] text-sub">
        문자 받기를 켠 재원생에게 매달 안내일 오전 9시에 자동으로 보냅니다. 말일보다 큰 안내일(예: 31일)은 그 달 말일에 보냅니다. 이미 납부 완료로 표시한 달은 보내지 않습니다.
      </p>
      {!f.saved && <p className="mt-2 text-[16px] font-semibold text-warn">문구를 저장해야 자동 발송이 시작됩니다.</p>}
      <label className="mt-4 block">
        <span className="label">문구</span>
        <textarea ref={ta} className="field resize-y" rows={5} maxLength={600} value={f.template} onChange={(e) => setF({ ...f, template: e.target.value })} />
      </label>
      <div className="mt-2 flex flex-wrap gap-2" aria-label="치환자 넣기">
        {PLACEHOLDERS.map((k) => (
          <button key={k} type="button" className="btn min-h-9 px-3 text-[14px]" onClick={() => insert(k)}>
            {`{${k}}`}
          </button>
        ))}
      </div>
      <label className="mt-4 block">
        <span className="label">계좌 안내 ({"{계좌}"} 자리에 들어감)</span>
        <input className="field" maxLength={200} placeholder="예: 국민 123-456-789012 (예금주 뚝딱학원)" value={f.bank_text} onChange={(e) => setF({ ...f, bank_text: e.target.value })} />
      </label>
      <div className="mt-5">
        <p className="label">
          미리보기 ({sample ? `${sample.name} 학생` : "예시 학생"} · {smsType(preview)} {smsBytes(preview)}바이트)
        </p>
        <p className="mt-1 whitespace-pre-wrap rounded-xl bg-bg2 p-4 text-[16px]">{preview}</p>
        <p className="mt-1 text-[14px] text-sub">90바이트(한글 약 45자)를 넘으면 장문(LMS)으로 보냅니다.</p>
      </div>
      {err && (
        <p role="alert" className="mt-3 text-[16px] text-err">
          {err}
        </p>
      )}
      <button className="btn btn-primary mt-4" disabled={busy || !f.template.trim()} onClick={save}>
        {busy && <Loader2 size={16} className="animate-spin" />} 저장
      </button>
    </section>
  );
}
