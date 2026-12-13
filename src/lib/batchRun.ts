/**
 * 일괄 생성 순서: 하나씩 차례로 실행한다. 실패한 항목은 표시만 하고 다음으로 넘어가고,
 * 한도 소진("quota")이면 남은 항목도 "quota" 로 표시하고 멈춘다. run 결과: "ok" | "quota" | 실패 문구
 */
export async function runInOrder(ids: string[], run: (id: string) => Promise<string>, set: (id: string, state: string) => void): Promise<"done" | "quota"> {
  ids.forEach((id) => set(id, "queued"));
  for (let i = 0; i < ids.length; i++) {
    set(ids[i], "running");
    const res = await run(ids[i]).catch((e) => (e instanceof Error ? e.message : "글을 만들지 못했습니다."));
    set(ids[i], res === "ok" ? "done" : res);
    if (res === "quota") {
      ids.slice(i + 1).forEach((id) => set(id, "quota"));
      return "quota";
    }
  }
  return "done";
}
