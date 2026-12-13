import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fillTemplate, isDueToday, kstToday, noticeBlock, noticeBody, smsBytes, smsType } from "@/lib/tuitionNotice";

// 결제 안내 문자: 날짜(말일)·치환·바이트·중복 발송 차단. 외부 호출 없음(문자는 mock, DB는 메모리 가짜).

const at = (iso: string) => new Date(iso);

describe("안내일(KST)", () => {
  it("말일보다 큰 안내일은 그 달 말일에 보낸다", () => {
    expect(isDueToday(31, at("2026-02-28T00:00:00Z"))).toBe(true); // 평년 2월 28일
    expect(isDueToday(30, at("2026-02-28T00:00:00Z"))).toBe(true);
    expect(isDueToday(28, at("2026-02-28T00:00:00Z"))).toBe(true);
    expect(isDueToday(27, at("2026-02-28T00:00:00Z"))).toBe(false);
    expect(isDueToday(30, at("2028-02-28T00:00:00Z"))).toBe(false); // 윤년은 29일이 말일
    expect(isDueToday(30, at("2028-02-29T00:00:00Z"))).toBe(true);
    expect(isDueToday(31, at("2026-04-30T00:00:00Z"))).toBe(true);
    expect(isDueToday(31, at("2026-03-30T00:00:00Z"))).toBe(false);
    expect(isDueToday(31, at("2026-03-31T00:00:00Z"))).toBe(true);
  });

  it("한국 시간으로 날짜·달을 정한다", () => {
    expect(isDueToday(11, at("2026-12-10T15:00:00Z"))).toBe(true); // KST 12/11 00:00
    expect(isDueToday(10, at("2026-12-10T15:00:00Z"))).toBe(false);
    expect(kstToday(at("2026-12-31T15:00:00Z")).period).toBe("2027-01");
    expect(kstToday(at("2026-12-31T14:59:59Z")).period).toBe("2026-12");
  });
});

describe("문구 치환", () => {
  const s = { name: "김하나", parent_name: "김엄마", parent_phone: "01012345678", tuition_amount: 350000, billing_day: 25, sms_enabled: true, status: "active" };

  it("치환자를 값으로 바꾸고, 모르는 {…}는 그대로 둔다", () => {
    expect(fillTemplate("{학생이름} {금액}원 {모름}", { 학생이름: "김하나", 금액: "1,000" })).toBe("김하나 1,000원 {모름}");
  });

  it("금액은 쉼표, 월은 앞 0 없이, 빈 값의 겹친 띄어쓰기는 하나로", () => {
    expect(noticeBody("[{학원이름}] {학부모이름} 학부모님, {학생이름} {월}월 {금액}원\n{계좌}", "국민 123", "뚝딱학원", s, "2026-01")).toBe(
      "[뚝딱학원] 김엄마 학부모님, 김하나 1월 350,000원\n국민 123",
    );
    expect(noticeBody("[{학원이름}] {학부모이름} 학부모님\n{계좌}", null, "뚝딱학원", { ...s, parent_name: null }, "2026-12")).toBe("[뚝딱학원] 학부모님");
  });

  it("보낼 수 없는 학생은 이유를 돌려준다", () => {
    expect(noticeBlock(s)).toBeNull();
    expect(noticeBlock({ ...s, sms_enabled: false })).toMatch("꺼져");
    expect(noticeBlock({ ...s, parent_phone: null })).toMatch("전화번호");
    expect(noticeBlock({ ...s, tuition_amount: null })).toMatch("원비");
    expect(noticeBlock({ ...s, status: "paused" })).toMatch("재원");
  });
});

describe("바이트(EUC-KR)", () => {
  it("ASCII 1바이트, 한글 2바이트", () => {
    expect(smsBytes("abc 123\n")).toBe(8);
    expect(smsBytes("가나다")).toBe(6);
    expect(smsBytes("원비 350,000원")).toBe(2 * 3 + 8); // 한글 3자 + " 350,000"
  });
  it("90바이트까지 SMS, 넘으면 LMS", () => {
    expect(smsType("가".repeat(45))).toBe("SMS");
    expect(smsType("가".repeat(45) + "a")).toBe("LMS");
  });
});

// ── 발송: 메모리 DB(sms_messages 의 unique(student_id, kind, period) 흉내) ──
const h = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  const tables: Record<string, Row[]> = { sms_messages: [], tuition_payments: [] };
  const from = (t: string) => {
    let op: "select" | "insert" | "update" = "select";
    let payload: Row = {};
    const filters: [string, unknown][] = [];
    const run = () => {
      const rows = tables[t];
      if (op === "insert") {
        if (t === "sms_messages" && rows.some((r) => r.student_id === payload.student_id && r.kind === payload.kind && r.period === payload.period))
          return { data: null, error: { code: "23505", message: "duplicate" } };
        const r = { id: `m${rows.length + 1}`, ...payload };
        rows.push(r);
        return { data: r, error: null };
      }
      const hit = rows.filter((r) => filters.every(([k, v]) => r[k] === v));
      if (op === "update") hit.forEach((r) => Object.assign(r, payload));
      return { data: hit[0] ?? null, error: null };
    };
    const b = {
      select: () => b,
      insert: (v: Row) => ((op = "insert"), (payload = v), b),
      update: (v: Row) => ((op = "update"), (payload = v), b),
      eq: (k: string, v: unknown) => (filters.push([k, v]), b),
      maybeSingle: async () => run(),
      then: (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, bad),
    };
    return b;
  };
  return { tables, db: { from }, consume: vi.fn(), refund: vi.fn() };
});
vi.mock("@/lib/supabase/server", () => ({ supabaseAdmin: () => h.db }));
vi.mock("@/lib/usage", () => ({ consume: h.consume, refund: h.refund }));

describe("발송(중복 차단)", () => {
  const env = { ...process.env };
  const ctx = { tenantId: "t1", userId: null, period: "2026-12" };
  const st = { id: "s1", parent_phone: "01012345678" };
  beforeEach(() => {
    vi.resetModules();
    h.tables.sms_messages = [];
    h.tables.tuition_payments = [];
    h.consume.mockReset().mockResolvedValue({ allowed: true, used: 1, usage_limit: 100 });
    h.refund.mockReset();
    delete process.env.SMS_API_KEY;
    delete process.env.SMS_API_SECRET;
    delete process.env.SMS_SENDER;
  });
  afterEach(() => {
    process.env = { ...env };
    vi.restoreAllMocks();
  });

  it("같은 학생·같은 달은 한 번만 보낸다", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const { deliverTuitionNotice } = await import("@/lib/sms");
    expect((await deliverTuitionNotice(ctx, st, "안내")).status).toBe("sent");
    expect((await deliverTuitionNotice(ctx, st, "안내")).status).toBe("skipped");
    expect(log.mock.calls.filter((c) => String(c[0]).startsWith("[sms:mock]"))).toHaveLength(1);
    expect(h.consume).toHaveBeenCalledTimes(1);
    expect(h.tables.sms_messages).toHaveLength(1);
    expect(h.tables.sms_messages[0]).toMatchObject({ status: "sent", period: "2026-12" });
    // 다음 달은 따로 보낸다
    expect((await deliverTuitionNotice({ ...ctx, period: "2027-01" }, st, "안내")).status).toBe("sent");
  });

  it("납부한 달은 보내지 않는다", async () => {
    h.tables.tuition_payments.push({ id: "p1", student_id: "s1", period: "2026-12" });
    const { deliverTuitionNotice } = await import("@/lib/sms");
    expect((await deliverTuitionNotice(ctx, st, "안내")).status).toBe("skipped");
    expect(h.tables.sms_messages).toHaveLength(0);
    expect(h.consume).not.toHaveBeenCalled();
  });

  it("한도 초과로 실패한 기록은 같은 행으로 다시 보낼 수 있다", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    h.consume.mockResolvedValueOnce({ allowed: false, used: 100, usage_limit: 100 });
    const { deliverTuitionNotice } = await import("@/lib/sms");
    const first = await deliverTuitionNotice(ctx, st, "안내");
    expect(first.status).toBe("limit");
    expect(h.tables.sms_messages[0]).toMatchObject({ status: "failed" });
    expect((await deliverTuitionNotice(ctx, st, "안내")).status).toBe("sent");
    expect(h.tables.sms_messages).toHaveLength(1);
    expect(h.tables.sms_messages[0]).toMatchObject({ status: "sent", error: null });
  });

  it("업체가 거절하면 실패로 남기고 사용량을 되돌린다. 긴 문자는 LMS 로 보낸다", async () => {
    process.env.SMS_API_KEY = "k";
    process.env.SMS_API_SECRET = "s";
    process.env.SMS_SENDER = "02-1234-5678";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ errorCode: "NotEnoughBalance", errorMessage: "잔액 부족" }), { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { deliverTuitionNotice } = await import("@/lib/sms");
    const r = await deliverTuitionNotice(ctx, st, "가".repeat(50));
    expect(r.status).toBe("failed");
    expect(r.error).toMatch("NotEnoughBalance");
    expect(h.refund).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.solapi.com/messages/v4/send");
    expect(init.headers.Authorization).toMatch(/^HMAC-SHA256 apiKey=k, date=.+, salt=[0-9a-f]{32}, signature=[0-9a-f]{64}$/);
    expect(JSON.parse(init.body).message).toMatchObject({ to: "01012345678", from: "0212345678", type: "LMS" });
    vi.unstubAllGlobals();
  });
});

describe("문자 크론 대상 학원", () => {
  it("구독이 살아 있고 학생 관리 기능이 있는 학원만 고른다", async () => {
    const { crmTenants } = await import("@/lib/tuitionNotice");
    const ent: Record<string, { hasAccess: boolean; features: string[] } | Error> = {
      ok: { hasAccess: true, features: ["ai_blog", "student_crm"] },
      expired: { hasAccess: false, features: ["student_crm"] },
      off: { hasAccess: true, features: ["ai_blog"] },
      broken: new Error("db"),
    };
    const got = await crmTenants(Object.keys(ent), async (id) => {
      const e = ent[id];
      if (e instanceof Error) throw e;
      return e;
    });
    expect([...got]).toEqual(["ok"]);
  });
});
