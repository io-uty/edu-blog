import { describe, expect, it, vi } from "vitest";
import { CurriculumInput, ProgramInput } from "@/lib/academy";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string }; tenantId: string | null; role: string; db: unknown } }));
vi.mock("@/lib/supabase/server", () => ({
  SUPABASE_ENABLED: true,
  getSession: async () => session.current,
  UNAUTHORIZED: () => Response.json({ error: "login" }, { status: 401 }),
  NO_TENANT_YET: () => Response.json({ error: "no tenant" }, { status: 403 }),
}));

const post = async (body: unknown) => {
  const { POST } = await import("@/app/api/academy/route");
  return POST(new Request("http://localhost/api/academy", { method: "POST", body: JSON.stringify(body) }));
};

describe("학원 커리큘럼 입력", () => {
  it("MVP 학년 범위(초3~6, 중1~3) 밖은 거부한다", () => {
    expect(CurriculumInput.safeParse({ school_level: "middle", grade: 2 }).success).toBe(true);
    expect(CurriculumInput.safeParse({ school_level: "middle", grade: 4 }).success).toBe(false);
    expect(CurriculumInput.safeParse({ school_level: "elementary", grade: 2 }).success).toBe(false);
    expect(ProgramInput.safeParse({ program_name: "x", school_level: "middle", grade_from: 3, grade_to: 1 }).success).toBe(false);
  });

  it("빈 문자열은 null 로 저장한다(지어낸 값 없음)", () => {
    const r = CurriculumInput.parse({ school_level: "elementary", grade: 5, textbook: "  ", lesson_goal: "파닉스 완성" });
    expect(r.textbook).toBeNull();
    expect(r.lesson_goal).toBe("파닉스 완성");
  });

  it("로그인·학원 확인 후, 편집자는 수정할 수 없다", async () => {
    session.current = null;
    expect((await post({ kind: "target", data: {} })).status).toBe(401);
    session.current = { user: { id: "u" }, tenantId: "t", role: "editor", db: {} };
    expect((await post({ kind: "target", data: { school_id: crypto.randomUUID() } })).status).toBe(403);
  });
});
