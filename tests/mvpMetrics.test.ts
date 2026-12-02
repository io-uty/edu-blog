import { describe, expect, it } from "vitest";
import { mvpMetrics } from "@/lib/mvpMetrics";

const now = Date.parse("2026-12-10T00:00:00Z");
const since = Date.parse("2026-12-01T00:00:00Z");
const d = (s: string) => `2026-12-${s}T00:00:00Z`;

describe("MVP 지표", () => {
  it("추천 선택률·기획안 승인/수정률·채택률·비용·제작 시간을 실데이터로 계산한다", () => {
    const out = { plan: { recommended_title: "A" } };
    const m = mvpMetrics(
      {
        events: [
          { event_type: "recommendation_viewed", occurred_at: d("02") },
          { event_type: "recommendation_viewed", occurred_at: d("03") },
          { event_type: "recommendation_picked", occurred_at: d("03") },
          { event_type: "recommendation_viewed", occurred_at: "2026-11-20T00:00:00Z" }, // 기간 밖
        ],
        plans: [
          { id: "p1", status: "used", created_at: d("03"), content_outline: { out: { plan: { recommended_title: "B" } }, outOriginal: out } },
          { id: "p2", status: "approved", created_at: d("04"), content_outline: { out, outOriginal: out } },
          { id: "p3", status: "draft", created_at: d("04"), content_outline: { out, outOriginal: out } },
        ],
        projects: [
          { id: "g1", tenant_id: "t", content_plan_id: "p1", status: "published_confirmed", created_at: d("03"), published_confirmed_at: "2026-12-03T00:30:00Z" },
          { id: "g2", tenant_id: "t", content_plan_id: null, status: "draft", created_at: d("05") },
        ],
        aiLogs: [
          { content_plan_id: "p1", project_id: null, estimated_cost_usd: 0.05, created_at: d("03") },
          { content_plan_id: "p1", project_id: "g1", estimated_cost_usd: 0.06, created_at: d("03") },
          { project_id: "g2", estimated_cost_usd: 0.09, created_at: d("05") },
        ],
      },
      since,
      now,
    );
    expect(m.pickRate).toBe(0.5);
    expect(m.planApproveRate).toBeCloseTo(2 / 3);
    expect(m.planEditRate).toBe(0.5); // p1 만 제목을 고침
    expect(m.adoptionRate).toBe(1);
    expect(m.avgCostPlannedUsd).toBeCloseTo(0.11);
    expect(m.avgCostDirectUsd).toBeCloseTo(0.09);
    expect(m.medianMinutesToPublish).toBe(30);
  });

  it("데이터가 없으면 비율은 null(0%로 꾸미지 않음)", () => {
    const m = mvpMetrics({ events: [], plans: [], projects: [], aiLogs: [] }, since, now);
    expect(m.pickRate).toBeNull();
    expect(m.adoptionRate).toBeNull();
    expect(m.avgCostPlannedUsd).toBeNull();
  });
});
