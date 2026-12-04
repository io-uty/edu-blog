// MVP 검증 지표(운영자 대시보드). DB 실데이터만으로 계산하고, 계산할 수 없는 지표(원장 만족도·학교 데이터 정확도·유료 전환 의향)는 넣지 않는다.

type Row = Record<string, unknown>;
const t = (iso: unknown) => (typeof iso === "string" ? Date.parse(iso) : NaN);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const rate = (a: number, b: number) => (b ? a / b : null);

export function mvpMetrics(
  input: { events: Row[]; plans: Row[]; projects: Row[]; aiLogs: Row[] },
  since: number,
  now: number,
) {
  const inRange = (iso: unknown) => t(iso) >= since;
  const ev = (type: string) => input.events.filter((e) => e.event_type === type && inRange(e.occurred_at)).length;
  const viewed = ev("recommendation_viewed");
  const picked = ev("recommendation_picked");

  const plans = input.plans.filter((p) => inRange(p.created_at));
  const approved = plans.filter((p) => p.status === "approved" || p.status === "used");
  // 기획안 수정률: 승인한 기획안 중 처음 AI 가 만든 안(outOriginal)과 달라진 비율
  const edited = approved.filter((p) => {
    const o = p.content_outline as { out?: unknown; outOriginal?: unknown } | null;
    return o?.outOriginal !== undefined && JSON.stringify(o.out) !== JSON.stringify(o.outOriginal);
  });
  const measurableEdits = approved.filter((p) => (p.content_outline as { outOriginal?: unknown } | null)?.outOriginal !== undefined);

  const planById = new Map(input.plans.map((p) => [p.id as string, p]));
  const posts = input.projects.filter((p) => p.content_plan_id && inRange(p.created_at));
  const adopted = posts.filter((p) => p.status === "published_confirmed");

  // 글 한 편 비용: 그 글의 본문 호출 + 그 기획안의 기획 호출
  const costOf = (p: Row) =>
    input.aiLogs.filter((l) => l.project_id === p.id || (p.content_plan_id && l.content_plan_id === p.content_plan_id && !l.project_id)).reduce((a, l) => a + Number(l.estimated_cost_usd ?? 0), 0);
  const costs = posts.map(costOf).filter((c) => c > 0);
  const allPosts = input.projects.filter((p) => inRange(p.created_at) && !p.content_plan_id);
  const directCosts = allPosts.map((p) => input.aiLogs.filter((l) => l.project_id === p.id).reduce((a, l) => a + Number(l.estimated_cost_usd ?? 0), 0)).filter((c) => c > 0);

  // 제작 시간: 기획안 생성 → 발행 완료 표시(분)
  const minutes = adopted
    .map((p) => {
      const plan = planById.get(p.content_plan_id as string);
      return plan ? (t(p.published_confirmed_at) - t(plan.created_at)) / 60_000 : NaN;
    })
    .filter((m) => Number.isFinite(m) && m >= 0);

  const weeks = Math.max(1, (now - since) / (7 * 86_400_000));
  const tenantsWithPosts = new Set(input.projects.filter((p) => inRange(p.created_at)).map((p) => p.tenant_id)).size;
  const postsInRange = input.projects.filter((p) => inRange(p.created_at)).length;

  return {
    recommendViewed: viewed,
    recommendPicked: picked,
    pickRate: rate(picked, viewed),
    plansCreated: plans.length,
    plansApproved: approved.length,
    planApproveRate: rate(approved.length, plans.length),
    planEditRate: rate(edited.length, measurableEdits.length),
    plannedPosts: posts.length,
    plannedPostsPublished: adopted.length,
    adoptionRate: rate(adopted.length, posts.length),
    avgCostPlannedUsd: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null,
    avgCostDirectUsd: directCosts.length ? directCosts.reduce((a, b) => a + b, 0) / directCosts.length : null,
    medianMinutesToPublish: median(minutes),
    weeklyPostsPerTenant: tenantsWithPosts ? postsInRange / tenantsWithPosts / weeks : null,
    aiCallsLogged: input.aiLogs.filter((l) => inRange(l.created_at)).length,
  };
}
