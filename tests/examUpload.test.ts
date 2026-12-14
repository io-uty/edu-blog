import { beforeEach, describe, expect, it, vi } from "vitest";

// 시험지 등록은 파일 대신 메타데이터만 받고, 저장소 서명 업로드 주소를 돌려준다(Vercel 4.5MB 요청 한도 회피)
const inserted: Record<string, unknown>[] = [];
const deleted: string[] = [];
let signFails = false;

vi.mock("@/lib/supabase/server", () => {
  const db = {
    from: () => ({
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return { select: () => ({ single: async () => ({ data: { id: "m1" }, error: null }) }) };
      },
      delete: () => ({ eq: async (_: string, id: string) => (deleted.push(id), { error: null }) }),
    }),
  };
  return {
    SUPABASE_ENABLED: true,
    getSession: async () => ({ user: { id: "u1" }, tenantId: "t1", role: "owner", db }),
    UNAUTHORIZED: () => Response.json({}, { status: 401 }),
    NO_TENANT_YET: () => Response.json({}, { status: 409 }),
    supabaseAdmin: () => ({
      storage: {
        from: () => ({
          createSignedUploadUrl: async (path: string) => (signFails ? { data: null, error: new Error("x") } : { data: { signedUrl: `https://s/${path}` }, error: null }),
        }),
      },
    }),
  };
});
vi.mock("@/lib/examStore", () => ({ ensureBucket: async () => {}, EXAM_BUCKET: "exam", MIME: { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" } }));

const { POST } = await import("@/app/api/exam-materials/route");
const meta = { school_id: "11111111-1111-4111-8111-111111111111", academic_year: "2026", grade: "2", semester: "1", exam_type: "midterm", consent: "true" };
const post = async (b: unknown) => (await POST(new Request("http://x/api/exam-materials", { method: "POST", body: JSON.stringify(b) }))) as Response;

beforeEach(() => {
  inserted.length = 0;
  deleted.length = 0;
  signFails = false;
});

describe("시험지 등록(서명 업로드)", () => {
  it("메타데이터를 저장하고 저장 경로와 업로드 주소를 준다", async () => {
    const r = await post({ ...meta, ext: "PDF", size: 8 * 1024 * 1024 });
    const j = await r.json();
    expect(r.status).toBe(200);
    expect(inserted[0]!.storage_path).toMatch(/^t1\/.+\.pdf$/);
    expect(j.upload).toEqual({ url: `https://s/${inserted[0]!.storage_path}`, mime: "application/pdf" });
    expect(inserted[0]).not.toHaveProperty("consent");
  });

  it("형식·크기·동의가 맞지 않으면 저장하지 않는다", async () => {
    expect((await post({ ...meta, ext: "exe", size: 10 })).status).toBe(400);
    expect((await post({ ...meta, ext: "pdf", size: 10 * 1024 * 1024 + 1 })).status).toBe(400);
    expect((await post({ ...meta, ext: "pdf", size: 0 })).status).toBe(400);
    expect((await post({ ...meta, consent: "false", ext: "pdf", size: 10 })).status).toBe(400);
    expect(inserted).toHaveLength(0);
  });

  it("업로드 주소를 못 만들면 등록한 행을 지운다", async () => {
    signFails = true;
    expect((await post({ ...meta, ext: "png", size: 10 })).status).toBe(500);
    expect(deleted).toEqual(["m1"]);
  });
});
