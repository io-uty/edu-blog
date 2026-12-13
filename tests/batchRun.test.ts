import { describe, expect, it } from "vitest";
import { runInOrder } from "@/lib/batchRun";

// 일괄 생성: 하나 실패해도 다음 진행, 한도 소진이면 멈춤
describe("일괄 생성 순서", () => {
  const go = async (results: Record<string, string | Error>) => {
    const calls: string[] = [];
    const state: Record<string, string> = {};
    const end = await runInOrder(
      Object.keys(results),
      async (id) => {
        calls.push(id);
        const r = results[id];
        if (r instanceof Error) throw r;
        return r;
      },
      (id, s) => (state[id] = s),
    );
    return { end, calls, state };
  };

  it("실패한 항목이 있어도 나머지를 만든다", async () => {
    const r = await go({ a: "ok", b: "서버 오류", c: new Error("연결 끊김"), d: "ok" });
    expect(r.end).toBe("done");
    expect(r.calls).toEqual(["a", "b", "c", "d"]);
    expect(r.state).toEqual({ a: "done", b: "서버 오류", c: "연결 끊김", d: "done" });
  });

  it("한도가 끝나면 남은 항목은 부르지 않고 멈춘다", async () => {
    const r = await go({ a: "ok", b: "quota", c: "ok" });
    expect(r.end).toBe("quota");
    expect(r.calls).toEqual(["a", "b"]);
    expect(r.state).toEqual({ a: "done", b: "quota", c: "quota" });
  });
});
