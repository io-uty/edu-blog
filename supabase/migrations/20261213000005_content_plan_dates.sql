-- 월간 발행 계획(PLUS monthly_calendar): 기획안에 발행 예정일을 둔다. 비어 있으면 달력에 안 나온다.
-- 롤백: drop index content_plans_tenant_planned_idx; alter table public.content_plans drop column planned_date;
alter table public.content_plans add column if not exists planned_date date;
create index if not exists content_plans_tenant_planned_idx on public.content_plans (tenant_id, planned_date) where planned_date is not null;
