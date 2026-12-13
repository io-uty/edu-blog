-- 구독 안내 메일 발송 기록: 같은 (종류, 구독·기간 키) 메일은 한 번만 보낸다(선점 후 발송).
-- 받는 주소·본문은 남기지 않는다(개인정보 최소화). 학원을 지우면 같이 지워진다.
-- 롤백: drop table public.mail_log;
create table public.mail_log (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid references public.tenants(id) on delete cascade,
  subscription_id uuid,
  kind            text not null check (kind in ('trial_d3', 'trial_d0', 'paid', 'payment_failed', 'canceled', 'expired')),
  dedupe_key      text not null,
  status          text not null default 'claimed' check (status in ('claimed', 'sent')),
  provider_id     text,
  created_at      timestamptz not null default now(),
  unique (kind, dedupe_key)
);
alter table public.mail_log enable row level security; -- 정책 없음: 서버(service_role)만 쓴다
grant all on public.mail_log to service_role;
