"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleCheck, CircleX, Loader2, RefreshCw, X } from "lucide-react";
import AdminView from "./AdminView";
import { FEATURES, STATUS_LABEL, type Feature, type SubStatus } from "@/lib/plans";

// 운영자 콘솔: 현황(기존 대시보드) + 관리 탭. 모든 변경은 서버에서 운영자 확인·같은 사이트 확인 후 기록된다.

const TABS = [
  ["stats", "현황"],
  ["launch", "출시 준비"],
  ["users", "사용자"],
  ["plans", "요금제"],
  ["billing", "결제"],
  ["content", "콘텐츠·템플릿"],
  ["settings", "서비스 설정"],
  ["logs", "로그"],
] as const;
type Tab = (typeof TABS)[number][0];

/* eslint-disable @typescript-eslint/no-explicit-any */
const dt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("ko-KR", { year: "2-digit", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "-");
const won = (v: number | null | undefined) => (v == null ? "-" : `${v.toLocaleString()}원`);
const st = (s: string) => STATUS_LABEL[s as SubStatus] ?? s;

function useLoad<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    setErr("");
    const r = await fetch(url, { cache: "no-store" }).catch(() => null);
    const j = await r?.json().catch(() => null);
    if (!r?.ok) return setErr(j?.error || "불러오지 못했습니다.");
    setData(j);
  }, [url]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, err, load };
}

async function send(url: string, method: string, body: unknown): Promise<string | null> {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const j = await r?.json().catch(() => ({}));
  return r?.ok ? null : j?.error || "저장하지 못했습니다.";
}

function Box({ title, desc, children, right }: { title: string; desc?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-3xl border border-line bg-white p-5">
      <div className="mb-3 flex items-start gap-3">
        <div className="flex-1">
          <h2 className="text-[16px] font-bold">{title}</h2>
          {desc && <p className="mt-0.5 text-[13px] text-sub">{desc}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

const Loading = ({ err }: { err: string }) => (err ? <p className="text-err">{err}</p> : <p className="flex items-center gap-2 text-sub"><Loader2 size={16} className="animate-spin" /> 불러오는 중…</p>);
const input = "h-9 rounded-lg border border-line bg-white px-3 text-[14px]";
const th = "px-3 py-2 text-left font-medium";
const td = "px-3 py-2";

/* ---------- 사용자 ---------- */
function UserDrawer({ id, onClose, notify }: { id: string; onClose: () => void; notify: (m: string) => void }) {
  const { data: d, err, load } = useLoad<any>(`/api/admin/users/${id}`);
  const [reason, setReason] = useState("");
  const [sub, setSub] = useState({ status: "active", extendDays: 0 });
  const act = async (body: object, ok: string) => {
    const e = await send(`/api/admin/users/${id}`, "POST", body);
    notify(e ?? ok);
    if (!e) {
      setReason("");
      load();
    }
  };
  const cur = d?.subscriptions?.[0];
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <div className="h-full w-full max-w-[720px] overflow-y-auto bg-white p-6" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="사용자 상세">
        <div className="flex items-center gap-2">
          <h2 className="flex-1 text-[18px] font-bold">{d?.user?.email ?? "사용자"}</h2>
          <button className="btn btn-sm" onClick={onClose} aria-label="닫기"><X size={14} /></button>
        </div>
        {!d ? <Loading err={err} /> : (
          <div className="mt-4 space-y-5 text-[14px]">
            <p className="text-xs text-sub">이 화면을 연 기록이 운영자 작업 로그에 남습니다.</p>
            <dl className="grid grid-cols-2 gap-2">
              <div><dt className="text-sub">가입일</dt><dd>{dt(d.user.createdAt)}</dd></div>
              <div><dt className="text-sub">최근 로그인</dt><dd>{dt(d.user.lastSignIn)}</dd></div>
              <div><dt className="text-sub">이메일 인증</dt><dd>{d.user.confirmed ? "완료" : "미완료"}</dd></div>
              <div><dt className="text-sub">현재 구독</dt><dd>{d.entitlement?.plan_id ?? "-"} · {st(d.entitlement?.effective_status ?? "none")}</dd></div>
              <div><dt className="text-sub">사용량(누적)</dt><dd>글 {d.usage.content} · 이미지 {d.usage.image}</dd></div>
              <div><dt className="text-sub">상태</dt><dd className={d.flags?.suspended_at ? "font-semibold text-err" : ""}>{d.flags?.suspended_at ? `이용 정지 (${d.flags.reason ?? ""})` : "정상"}</dd></div>
            </dl>

            <div className="rounded-2xl bg-bg2 p-4">
              <p className="font-semibold">계정 조치</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <input className={`${input} flex-1`} placeholder="사유(필수, 기록됨)" value={reason} onChange={(e) => setReason(e.target.value)} />
                {d.flags?.suspended_at ? (
                  <button className="btn btn-sm" onClick={() => act({ action: "unsuspend" }, "이용 정지를 풀었습니다.")}>재활성화</button>
                ) : (
                  <button className="btn btn-sm text-err" disabled={!reason.trim()} onClick={() => confirm("이 계정의 이용을 정지할까요?") && act({ action: "suspend", reason }, "이용을 정지했습니다.")}>이용 정지</button>
                )}
                <button className="btn btn-sm" disabled={!reason.trim()} onClick={() => act({ action: "reset_trial", note: reason }, "무료 체험을 다시 받을 수 있게 했습니다.")}>체험 기회 초기화</button>
              </div>
              {cur && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span>최근 구독 상태 변경</span>
                  <select className={input} value={sub.status} onChange={(e) => setSub({ ...sub, status: e.target.value })}>
                    {["trialing", "active", "past_due", "canceled", "expired", "pending"].map((s) => <option key={s} value={s}>{st(s)}</option>)}
                  </select>
                  <label className="flex items-center gap-1">기간 연장 <input type="number" min={0} max={365} className={`${input} w-20`} value={sub.extendDays} onChange={(e) => setSub({ ...sub, extendDays: Number(e.target.value) })} />일</label>
                  <button className="btn btn-sm" disabled={!reason.trim()} onClick={() => confirm("결제 없이 구독 상태를 바꿉니다. 계속할까요?") && act({ action: "set_subscription", subscriptionId: cur.id, status: sub.status, extendDays: sub.extendDays, note: reason }, "구독 상태를 바꿨습니다.")}>적용</button>
                </div>
              )}
            </div>

            <Box title="소속 학원">
              <ul>{d.tenants.map((t: any) => <li key={t.id}>{t.name} {t.branch_name ?? ""} · {t.academy_type} · {t.role}</li>)}</ul>
            </Box>
            <Box title="구독 이력">
              <table className="w-full text-[13px]"><tbody className="divide-y divide-bg2">
                {d.subscriptions.map((s: any) => (
                  <tr key={s.id}><td className={td}>{s.plan_id}</td><td className={td}>{st(s.status)}{s.mode === "test" ? " (테스트)" : ""}</td><td className={td}>{dt(s.started_at)} ~ {dt(s.expires_at)}</td><td className={td}>{won(s.price)}</td><td className={td}>{s.admin_note ?? ""}</td></tr>
                ))}
              </tbody></table>
            </Box>
            <Box title="결제 이력">
              <table className="w-full text-[13px]"><tbody className="divide-y divide-bg2">
                {d.payments.map((p: any) => (
                  <tr key={p.order_id}><td className={td}>{dt(p.created_at)}</td><td className={td}>{p.plan_id} {p.kind}</td><td className={td}>{won(p.amount)}</td><td className={td}>{p.status}{p.mode === "test" ? " (테스트)" : ""}</td><td className={`${td} text-err`}>{p.failure_message ?? ""}</td></tr>
                ))}
              </tbody></table>
            </Box>
            <Box title={`콘텐츠 생성·발행 이력 (${d.projects.length})`} desc="제목·상태만 표시합니다(본문은 열람하지 않음)">
              <table className="w-full text-[13px]"><tbody className="divide-y divide-bg2">
                {d.projects.map((p: any) => (
                  <tr key={p.id}><td className={td}>{dt(p.created_at)}</td><td className={`${td} max-w-[300px] truncate`}>{p.title ?? "(제목 없음)"}</td><td className={td}>{p.status === "published_confirmed" ? `발행 ${dt(p.published_confirmed_at)}` : "작성 중"}</td></tr>
                ))}
              </tbody></table>
            </Box>
          </div>
        )}
      </div>
    </div>
  );
}

function Users({ notify }: { notify: (m: string) => void }) {
  const { data, err, load } = useLoad<{ users: any[] }>("/api/admin/users");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const k = q.trim().toLowerCase();
  const rows = (data?.users ?? []).filter((u) => !k || (u.email ?? "").toLowerCase().includes(k) || u.tenants.some((t: any) => t.name.toLowerCase().includes(k)));
  return (
    <Box title={`사용자 ${data ? data.users.length : ""}명`} right={<div className="flex gap-2"><input className={input} placeholder="이메일·학원명 검색" value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn btn-sm" onClick={load} aria-label="새로고침"><RefreshCw size={14} /></button></div>}>
      {!data ? <Loading err={err} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-[13px]">
            <thead className="bg-bg2 text-sub"><tr><th className={th}>이메일</th><th className={th}>가입일</th><th className={th}>학원</th><th className={th}>요금제</th><th className={th}>상태</th><th className={th}>기간 끝</th><th className={th} /></tr></thead>
            <tbody className="divide-y divide-bg2">
              {rows.map((u) => (
                <tr key={u.id} className="hover:bg-bg2/60">
                  <td className={td}>{u.email}{u.admin && <span className="ml-1 rounded bg-ink px-1 text-[11px] text-white">운영자</span>}{!u.confirmed && <span className="ml-1 text-xs text-warn">메일 미인증</span>}</td>
                  <td className={td}>{dt(u.createdAt)}</td>
                  <td className={td}>{u.tenants.map((t: any) => t.name).join(", ") || "-"}</td>
                  <td className={td}>{u.plan ?? "-"}{u.mode === "test" ? " (테스트)" : ""}</td>
                  <td className={td}>{u.suspended ? <b className="text-err">이용 정지</b> : st(u.status)}</td>
                  <td className={td}>{dt(u.periodEnd)}</td>
                  <td className={td}><button className="btn btn-sm" onClick={() => setOpen(u.id)}>상세</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <UserDrawer id={open} onClose={() => { setOpen(null); load(); }} notify={notify} />}
    </Box>
  );
}

/* ---------- 요금제 ---------- */
function PlanEditor({ plan, features, onSaved, notify }: { plan: any; features: Feature[]; onSaved: () => void; notify: (m: string) => void }) {
  const [v, setV] = useState({ name: plan.name, price: plan.price, content_limit: plan.content_limit, image_limit: plan.image_limit, sms_limit: plan.sms_limit, entitlements: plan.entitlements as Feature[], active: plan.active });
  const [busy, setBusy] = useState(false);
  const num = (x: string) => (x.trim() === "" ? null : Math.max(0, Math.floor(Number(x))));
  const limit = (k: "content_limit" | "image_limit" | "sms_limit", label: string) => (
    <label className="flex flex-col gap-1">
      <span className="text-sub">{label}</span>
      <span className="flex items-center gap-2">
        <input type="number" min={0} className={`${input} w-28`} disabled={v[k] === null} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: num(e.target.value) ?? 0 })} />
        <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={v[k] === null} onChange={(e) => setV({ ...v, [k]: e.target.checked ? null : 0 })} /> 무제한</label>
      </span>
    </label>
  );
  return (
    <Box title={`${plan.id.toUpperCase()}`} desc={`마지막 변경 ${dt(plan.updated_at)}`}>
      <div className="grid gap-3 text-[14px] sm:grid-cols-2">
        <label className="flex flex-col gap-1"><span className="text-sub">표시 이름</span><input className={input} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <label className="flex flex-col gap-1"><span className="text-sub">월 가격(원, 부가세 포함 여부는 약관에 명시)</span><input type="number" min={0} className={input} placeholder="미정" value={v.price ?? ""} onChange={(e) => setV({ ...v, price: num(e.target.value) })} /></label>
        {limit("content_limit", "월 글 생성 한도")}
        {limit("image_limit", "월 AI 이미지 한도")}
        {limit("sms_limit", "월 학원비 안내 문자 한도(건, 0 = 보내지 않음)")}
      </div>
      <p className="mt-4 text-[14px] text-sub">포함 기능</p>
      <div className="mt-1 grid gap-1 text-[14px] sm:grid-cols-2">
        {features.map((f) => (
          <label key={f} className="flex items-center gap-2">
            <input type="checkbox" checked={v.entitlements.includes(f)} onChange={(e) => setV({ ...v, entitlements: e.target.checked ? [...v.entitlements, f] : v.entitlements.filter((x) => x !== f) })} />
            {FEATURES[f]}
          </label>
        ))}
      </div>
      <label className="mt-4 flex items-center gap-2 text-[14px] font-semibold">
        <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> 판매 중(체험·구독 신청 가능)
      </label>
      <button
        className="btn btn-primary mt-4"
        disabled={busy}
        onClick={async () => {
          if (!confirm("저장할까요? 진행 중인 구독에는 적용되지 않고, 이후 새로 시작하는 체험·구독·요금제 변경부터 적용됩니다.")) return;
          setBusy(true);
          const e = await send("/api/admin/plans", "PUT", { id: plan.id, ...v });
          setBusy(false);
          notify(e ?? "저장했습니다.");
          if (!e) onSaved();
        }}
      >
        저장
      </button>
    </Box>
  );
}

function Plans({ notify }: { notify: (m: string) => void }) {
  const { data, err, load } = useLoad<{ plans: any[]; features: Feature[] }>("/api/admin/plans");
  if (!data) return <Loading err={err} />;
  const subs = data.plans.filter((p) => p.kind === "subscription");
  const legacy = data.plans.filter((p) => p.kind === "legacy");
  return (
    <div className="space-y-5">
      <p className="rounded-2xl bg-white p-4 text-[14px] text-sub">
        가격·한도는 아직 정해지지 않았으면 비워 두세요. 가격이 없으면 판매를 켤 수 없고, 사용자는 체험·구독을 신청할 수 없습니다. 진행 중인 구독은 신청할 때의 가격·한도·기능을 그대로 유지합니다.
      </p>
      <div className="grid gap-5 lg:grid-cols-2">
        {subs.map((p) => <PlanEditor key={p.id + p.updated_at} plan={p} features={data.features} onSaved={load} notify={notify} />)}
      </div>
      <Box title="이전 상품(판매 중지)" desc="기존 체험·생성권 구매자는 만료 전까지 그대로 이용합니다.">
        <ul className="text-[13px] text-sub">{legacy.map((p) => <li key={p.id}>{p.name} ({p.id}) · {won(p.price)}</li>)}</ul>
      </Box>
    </div>
  );
}

/* ---------- 결제 ---------- */
function Billing() {
  const [filter, setFilter] = useState({ status: "", mode: "" });
  const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v)).toString();
  const { data, err } = useLoad<{ payments: any[]; cancellations: any[] }>(`/api/admin/billing?${q}`);
  return (
    <div className="space-y-5">
      <Box
        title="결제 내역"
        desc="환불(결제 취소)은 토스페이먼츠 상점관리자에서 처리하면 웹훅으로 이곳에 반영됩니다."
        right={
          <div className="flex gap-2">
            <select className={input} value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
              <option value="">전체 상태</option><option value="paid">결제 완료</option><option value="failed">실패</option><option value="pending">확인 중</option><option value="canceled">환불(취소)</option><option value="partial_canceled">부분 취소</option>
            </select>
            <select className={input} value={filter.mode} onChange={(e) => setFilter({ ...filter, mode: e.target.value })}>
              <option value="">실결제+테스트</option><option value="live">실결제만</option><option value="test">테스트만</option>
            </select>
          </div>
        }
      >
        {!data ? <Loading err={err} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-[13px]">
              <thead className="bg-bg2 text-sub"><tr><th className={th}>일시</th><th className={th}>학원</th><th className={th}>상품</th><th className={th}>금액</th><th className={th}>상태</th><th className={th}>구분</th><th className={th}>실패 사유</th></tr></thead>
              <tbody className="divide-y divide-bg2">
                {data.payments.map((p) => (
                  <tr key={p.order_id}>
                    <td className={td}>{dt(p.verified_at ?? p.created_at)}</td><td className={td}>{p.tenant}</td><td className={td}>{p.plan_id} · {p.kind}</td>
                    <td className={td}>{won(p.amount)}{p.canceled_amount ? ` (취소 ${won(p.canceled_amount)})` : ""}</td>
                    <td className={td}>{p.status}</td><td className={td}>{p.mode === "test" ? <span className="text-warn">테스트</span> : "실결제"} · {p.provider}</td>
                    <td className={`${td} text-err`}>{p.failure_message ?? p.failure_code ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Box>
      <Box title="해지 내역">
        {!data ? null : (
          <table className="w-full text-[13px]"><tbody className="divide-y divide-bg2">
            {data.cancellations.map((s) => <tr key={s.id}><td className={td}>{dt(s.canceled_at)}</td><td className={td}>{s.tenant}</td><td className={td}>{s.plan_id}</td><td className={td}>{st(s.status)} · 이용 끝 {dt(s.expires_at)}</td></tr>)}
          </tbody></table>
        )}
      </Box>
    </div>
  );
}

/* ---------- 콘텐츠·템플릿 ---------- */
function Content({ notify }: { notify: (m: string) => void }) {
  const { data, err, load } = useLoad<{ projects: any[]; templates: any[]; assets: any[]; imageUsage30d: { tenant: string; images: number }[] }>("/api/admin/content");
  const [json, setJson] = useState("");
  const patch = async (body: object) => {
    const e = await send("/api/admin/content", "POST", body);
    notify(e ?? "저장했습니다.");
    if (!e) load();
  };
  if (!data) return <Loading err={err} />;
  return (
    <div className="space-y-5">
      <Box title={`전체 콘텐츠 (최근 ${data.projects.length})`} desc="제목·상태만 표시(본문 제외)">
        <div className="max-h-[360px] overflow-auto">
          <table className="w-full text-[13px]"><tbody className="divide-y divide-bg2">
            {data.projects.map((p) => <tr key={p.id}><td className={td}>{dt(p.created_at)}</td><td className={td}>{p.tenant}</td><td className={`${td} max-w-[360px] truncate`}>{p.title ?? "-"}</td><td className={td}>{p.content_type}</td><td className={td}>{p.status === "published_confirmed" ? `발행 ${dt(p.published_confirmed_at)}` : "작성 중"}</td></tr>)}
          </tbody></table>
        </div>
      </Box>
      <Box title="AI 이미지 생성 사용량(최근 30일, 학원별)" desc="한도는 요금제 탭에서 바꿉니다.">
        <ul className="grid gap-1 text-[13px] sm:grid-cols-3">{data.imageUsage30d.map((r) => <li key={r.tenant} className="flex justify-between rounded-lg bg-bg2 px-3 py-1.5"><span>{r.tenant}</span><b>{r.images}장</b></li>)}</ul>
      </Box>
      <Box title={`템플릿 ${data.templates.length}개`} desc="공개: 사용자에게 보임 · 고급: PLUS(고급 템플릿) 전용 · AI 이미지: 이 템플릿에서 AI 이미지 생성 허용">
        <div className="max-h-[420px] overflow-auto">
          <table className="w-full text-[13px]">
            <thead className="bg-bg2 text-sub"><tr><th className={th}>ID</th><th className={th}>이름</th><th className={th}>글자 수</th><th className={th}>공개</th><th className={th}>고급</th><th className={th}>AI 이미지</th></tr></thead>
            <tbody className="divide-y divide-bg2">
              {data.templates.map((t) => (
                <tr key={t.id}>
                  <td className={td}>{t.id}</td>
                  <td className={td}><input className={`${input} h-8 w-40`} defaultValue={t.name ?? ""} onBlur={(e) => e.target.value !== (t.name ?? "") && patch({ kind: "template", id: t.id, name: e.target.value })} /></td>
                  <td className={td}>{t.text_count}</td>
                  {(["is_active", "is_premium", "ai_image"] as const).map((k) => <td key={k} className={td}><input type="checkbox" checked={t[k]} onChange={(e) => patch({ kind: "template", id: t.id, [k]: e.target.checked })} aria-label={k} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer text-[14px] font-semibold">새 템플릿 등록(JSON)</summary>
          <p className="mt-2 text-xs text-sub">{`{"id": "덱이름/1", "name": "...", "layers": [{"z":0,"type":"image","url":"<Storage 공개 주소>","box":[0,0,1080,1080]}, {"z":1,"type":"text","box":[...],"px":64,"role":"title"}], "preview_url": "<Storage 공개 주소>"}`} — 등록 후 비공개 상태로 저장되니 확인 뒤 공개를 켜세요.</p>
          <textarea className="mt-2 h-32 w-full rounded-lg border border-line p-2 font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} />
          <button className="btn btn-sm mt-2" onClick={() => { try { patch({ kind: "new_template", ...JSON.parse(json) }); } catch { notify("JSON 형식이 올바르지 않습니다."); } }}>등록</button>
        </details>
      </Box>
      <Box title={`이미지 에셋 ${data.assets.length}개`} desc="사용 가능으로 켠 에셋만 글 이미지에 쓰입니다.">
        <div className="max-h-[360px] overflow-auto">
          <table className="w-full text-[13px]"><tbody className="divide-y divide-bg2">
            {data.assets.map((a) => <tr key={a.id}><td className={td}>{a.filename}</td><td className={td}>{a.category ?? "-"}</td><td className={td}>{a.license_status}</td><td className={td}><label className="flex items-center gap-1"><input type="checkbox" checked={!!a.is_usable} onChange={(e) => patch({ kind: "asset", id: a.id, is_usable: e.target.checked })} /> 사용</label></td></tr>)}
          </tbody></table>
        </div>
      </Box>
    </div>
  );
}

/* ---------- 서비스 설정 ---------- */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1 text-[14px]"><span className="text-sub">{label}</span>{children}</label>;
}

function SettingBox({ k, title, desc, value, children }: { k: string; title: string; desc?: string; value: unknown; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  return (
    <Box title={title} desc={desc}>
      <div className="space-y-3">{children}</div>
      <div className="mt-3 flex items-center gap-3">
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={async () => { setBusy(true); const e = await send("/api/admin/settings", "PUT", { key: k, value }); setBusy(false); setMsg(e ?? "저장했습니다."); }}>저장</button>
        {msg && <span className="text-[13px] text-sub">{msg}</span>}
      </div>
    </Box>
  );
}

function Settings() {
  const { data, err } = useLoad<{ settings: any }>("/api/admin/settings");
  const [s, setS] = useState<any>(null);
  useEffect(() => { if (data) setS(data.settings); }, [data]);
  if (!s) return <Loading err={err} />;
  const set = (k: string, v: object) => setS({ ...s, [k]: { ...s[k], ...v } });
  const text = (k: string, f: string, label: string, ph = "") => (
    <Field label={label}><input className={input} placeholder={ph} value={s[k][f] ?? ""} onChange={(e) => set(k, { [f]: e.target.value })} /></Field>
  );
  const area = (k: string, f: string, label: string) => (
    <Field label={label}><textarea className="h-40 rounded-lg border border-line p-2 text-[13px]" value={s[k][f] ?? ""} onChange={(e) => set(k, { [f]: e.target.value })} /></Field>
  );
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <SettingBox k="launch_date" title="출시일" value={s.launch_date}>
        <Field label="정식 출시일"><input type="date" className={input} value={s.launch_date} onChange={(e) => setS({ ...s, launch_date: e.target.value })} /></Field>
      </SettingBox>
      <SettingBox k="trial" title="무료 체험" desc="바꾼 기간은 새로 시작하는 체험부터 적용됩니다." value={s.trial}>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={s.trial.enabled} onChange={(e) => set("trial", { enabled: e.target.checked })} /> 체험 신청 받기(체험 이벤트)</label>
        <Field label="체험 기간(일)"><input type="number" min={1} max={90} className={`${input} w-24`} value={s.trial.days} onChange={(e) => set("trial", { days: Number(e.target.value) })} /></Field>
      </SettingBox>
      <SettingBox k="maintenance" title="서비스 점검 모드" desc="켜면 운영자를 제외한 모든 사용자의 AI 생성이 멈추고 안내가 보입니다(조회·편집은 가능)." value={s.maintenance}>
        <label className="flex items-center gap-2 text-[14px] font-semibold"><input type="checkbox" checked={s.maintenance.on} onChange={(e) => set("maintenance", { on: e.target.checked })} /> 점검 중</label>
        {text("maintenance", "message", "안내 문구")}
      </SettingBox>
      <SettingBox k="notice" title="서비스 공지" value={s.notice}>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={s.notice.on} onChange={(e) => set("notice", { on: e.target.checked })} /> 공지 보이기</label>
        {text("notice", "text", "공지 문구")}
        <Field label="강조"><select className={input} value={s.notice.level} onChange={(e) => set("notice", { level: e.target.value })}><option value="info">일반</option><option value="warn">주의</option></select></Field>
      </SettingBox>
      <SettingBox k="event" title="이벤트" value={s.event}>
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={s.event.on} onChange={(e) => set("event", { on: e.target.checked })} /> 이벤트 진행</label>
        {text("event", "title", "제목")}
        {text("event", "description", "설명")}
        <div className="flex gap-2">
          <Field label="시작"><input type="date" className={input} value={s.event.starts_at ?? ""} onChange={(e) => set("event", { starts_at: e.target.value || null })} /></Field>
          <Field label="끝"><input type="date" className={input} value={s.event.ends_at ?? ""} onChange={(e) => set("event", { ends_at: e.target.value || null })} /></Field>
        </div>
      </SettingBox>
      <SettingBox k="billing_policy" title="결제 실패 정책" desc="확정 전 기본값입니다. 결제 실패 후 재시도 간격(일)과 미납 중 이용 여부." value={s.billing_policy}>
        <Field label="재시도 간격(일, 쉼표로 구분)"><input className={input} value={s.billing_policy.retry_days.join(",")} onChange={(e) => set("billing_policy", { retry_days: e.target.value.split(",").map((x: string) => Number(x.trim())).filter((x: number) => x > 0) })} /></Field>
        <Field label="미납 중 이용"><select className={input} value={s.billing_policy.past_due_access} onChange={(e) => set("billing_policy", { past_due_access: e.target.value })}><option value="none">AI 생성 막기(조회·편집만)</option><option value="full">재시도 기간 동안 계속 이용</option></select></Field>
      </SettingBox>
      <SettingBox k="business" title="사업자 정보" desc="약관·결제 화면 하단에 표시됩니다(전자상거래법 표시 사항)." value={s.business}>
        {text("business", "company", "상호")}{text("business", "ceo", "대표자")}{text("business", "reg_no", "사업자등록번호")}{text("business", "mail_order_no", "통신판매업 신고번호")}{text("business", "address", "사업장 주소")}{text("business", "privacy_officer", "개인정보 보호책임자")}
      </SettingBox>
      <SettingBox k="support" title="고객 문의" value={s.support}>
        {text("support", "email", "이메일")}{text("support", "phone", "전화")}{text("support", "hours", "운영 시간")}{text("support", "url", "문의 페이지 주소(카카오 채널 등)", "https://")}
      </SettingBox>
      <div className="lg:col-span-2">
        <SettingBox k="legal" title="약관·정책 문서" desc="법률 검토를 마친 본문을 붙여 넣으세요. 비어 있으면 해당 페이지에 '준비 중'으로 보입니다. 내용을 바꾸면 버전과 시행일도 바꿔 주세요." value={s.legal}>
          <div className="flex gap-2">{text("legal", "version", "버전", "예: 1.0")}{text("legal", "effective_date", "시행일", "YYYY-MM-DD")}</div>
          {area("legal", "terms", "서비스 이용약관")}{area("legal", "privacy", "개인정보 처리방침(비우면 기존 기본 문서 표시)")}{area("legal", "billing", "구독·결제·무료 체험 안내")}{area("legal", "refund", "환불·해지 정책")}
        </SettingBox>
      </div>
    </div>
  );
}

/* ---------- 로그 ---------- */
/* ---------- 출시 준비 ---------- */
function Launch() {
  const { data, err, load } = useLoad<{ checks: { group: string; label: string; ok: boolean; detail?: string }[] }>("/api/admin/launch");
  const checks = data?.checks ?? [];
  const groups = [...new Set(checks.map((c) => c.group))];
  const left = checks.filter((c) => !c.ok).length;
  return (
    <Box
      title="출시 준비 점검"
      desc={data ? (left ? `남은 항목 ${left}개. 값은 보여 주지 않고 설정 여부만 확인합니다.` : "모든 항목이 준비됐습니다.") : "확인하는 중…"}
      right={<button className="btn h-9 px-3 text-[13px]" onClick={load}><RefreshCw size={14} /> 다시 확인</button>}
    >
      {err && <p className="text-[14px] text-warn">{err}</p>}
      <div className="space-y-5">
        {groups.map((g) => (
          <div key={g}>
            <h3 className="mb-1.5 text-[14px] font-semibold text-sub">{g}</h3>
            <ul className="divide-y divide-line rounded-2xl border border-line">
              {checks.filter((c) => c.group === g).map((c) => (
                <li key={c.label} className="flex items-start gap-3 px-4 py-3 text-[15px]">
                  {c.ok ? <CircleCheck size={18} className="mt-0.5 shrink-0 text-ok" aria-label="완료" /> : <CircleX size={18} className="mt-0.5 shrink-0 text-warn" aria-label="미완" />}
                  <span className="flex-1">{c.label}</span>
                  {c.detail && <span className="text-right text-[13px] text-sub">{c.detail}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </Box>
  );
}

function Logs() {
  const { data, err, load } = useLoad<{ audit: any[]; security: any[] }>("/api/admin/logs");
  if (!data) return <Loading err={err} />;
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Box title="운영자 작업 기록" desc="고객 정보 열람·변경·삭제가 모두 남습니다." right={<button className="btn btn-sm" onClick={load} aria-label="새로고침"><RefreshCw size={14} /></button>}>
        <div className="max-h-[600px] overflow-auto">
          <table className="w-full text-[12px]"><tbody className="divide-y divide-bg2">
            {data.audit.map((a, i) => <tr key={i}><td className={td}>{dt(a.created_at)}</td><td className={td}>{a.admin_email}</td><td className={td}>{a.action}</td><td className={`${td} max-w-[180px] truncate`} title={a.target ?? ""}>{a.target}</td><td className={`${td} max-w-[240px] truncate`} title={JSON.stringify(a.detail)}>{JSON.stringify(a.detail)}</td></tr>)}
          </tbody></table>
        </div>
      </Box>
      <Box title="보안 기록" desc="로그인 실패·권한 없는 관리자 접근·웹훅 거부·탈퇴">
        <div className="max-h-[600px] overflow-auto">
          <table className="w-full text-[12px]"><tbody className="divide-y divide-bg2">
            {data.security.map((e, i) => <tr key={i}><td className={td}>{dt(e.created_at)}</td><td className={td}>{e.kind}</td><td className={td}>{e.ip ?? "-"}</td><td className={`${td} max-w-[260px] truncate`} title={JSON.stringify(e.detail)}>{JSON.stringify(e.detail)}</td></tr>)}
          </tbody></table>
        </div>
      </Box>
    </div>
  );
}

export default function AdminConsole() {
  const [tab, setTab] = useState<Tab>("stats");
  const [toast, setToast] = useState("");
  const notify = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(""), 3500);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-white px-4 md:px-6" role="tablist" aria-label="운영 메뉴">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`h-11 whitespace-nowrap border-b-2 px-3 text-[14px] ${tab === k ? "border-brand font-semibold" : "border-transparent text-sub"}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </nav>
      {tab === "stats" ? (
        <AdminView />
      ) : (
        <div className="flex-1 overflow-y-auto bg-bg2/60">
          <div className="mx-auto max-w-[1280px] space-y-5 px-5 py-6 md:px-8">
            {tab === "launch" && <Launch />}
            {tab === "users" && <Users notify={notify} />}
            {tab === "plans" && <Plans notify={notify} />}
            {tab === "billing" && <Billing />}
            {tab === "content" && <Content notify={notify} />}
            {tab === "settings" && <Settings />}
            {tab === "logs" && <Logs />}
          </div>
        </div>
      )}
      {toast && <div role="status" className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-ink px-5 py-2.5 text-[14px] text-white shadow-lg">{toast}</div>}
    </div>
  );
}
