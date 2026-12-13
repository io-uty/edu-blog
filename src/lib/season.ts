// 시즌 기획(PLUS season_planning): 한 달을 주 단위 칸으로 나누고, 칸마다 그날 기준 추천 1위(앞 칸과 겹치지 않는 주제)를 고른다.
// 추천은 규칙 기반(recommend.ts)이라 제안 자체에는 LLM 비용이 없다. 기획안은 원장이 고른 것만 만든다.

const pad = (n: number) => String(n).padStart(2, "0");

/** 'YYYY-MM' 이 올바른 달인지 */
export const isMonth = (m: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** 그 달의 주 단위 발행 칸(1·8·15·22일). 오늘보다 이른 칸은 빼고, 이번 달이면 오늘을 첫 칸으로 쓴다. */
export function seasonSlots(month: string, today: string, perMonth = 4): string[] {
  const days = [1, 8, 15, 22].slice(0, perMonth).map((d) => `${month}-${pad(d)}`);
  const future = days.filter((d) => d >= today);
  if (today.slice(0, 7) === month && future.length < days.length) future.unshift(today);
  return [...new Set(future)].slice(0, perMonth);
}

/** 칸마다 후보 목록(점수 순)에서 아직 안 쓴 주제의 첫 항목을 고른다 */
export function pickDistinct<T extends { topicId: string }>(lists: T[][]): (T | null)[] {
  const used = new Set<string>();
  return lists.map((items) => {
    const hit = items.find((x) => !used.has(x.topicId)) ?? null;
    if (hit) used.add(hit.topicId);
    return hit;
  });
}

/** 날짜가 오늘부터 1년 안인지(예정일·기준일 입력 검증) */
export function withinYear(d: string, today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) return false;
  const max = new Date(Date.parse(today) + 366 * 864e5).toISOString().slice(0, 10);
  return d >= today && d <= max;
}
