-- 크론 마지막 실행 기록(관리자 > 출시 준비에서 "최근 24시간 안에 돌았는지" 확인용). 서버만 쓴다.
-- 롤백: drop table public.cron_runs;
create table public.cron_runs (
  name    text primary key,
  ran_at  timestamptz not null default now(),
  result  jsonb not null default '{}'
);
alter table public.cron_runs enable row level security;
grant all on public.cron_runs to service_role;

-- 출시 준비 점검이 마이그레이션 적용 기록을 읽을 수 있게(scripts/db-migrate.sh 가 만든 표, 없으면 건너뜀)
do $$
begin
  if to_regclass('public._bbolog_migrations') is not null then
    grant select on public._bbolog_migrations to service_role;
  end if;
end $$;
