-- BASIC / PLUS 정기구독 · 7일 무료체험(카드 등록) · 서비스 설정 · 보안 로그
-- 원칙
--   1) 가격·사용량 한도는 정하지 않는다(null). 관리자가 가격을 넣고 판매를 켜기 전에는 체험·구독을 시작할 수 없다.
--   2) 구독은 시작 시점의 가격·한도·기능을 복사(snapshot)해 둔다. 관리자가 요금제를 바꿔도 기존 구독은 바뀌지 않는다.
--   3) 권한·사용량은 DB 함수(current_entitlement / consume_usage)가 계산한다. 클라이언트는 구독·결제 테이블에 쓸 수 없다.
--   4) 체험이 끝나면 자동결제하지 않고 'pending'(구독 확정 대기)으로 둔다. 사용자가 직접 확정해야 결제된다.
--   5) 기존 생성권 묶음(pack*)·체험(trial) 구독은 그대로 인정한다(legacy).

-- ───────────────────────── 요금제 ─────────────────────────
alter table public.plans alter column price drop not null, alter column price drop default;
alter table public.plans
  add column if not exists kind         text not null default 'legacy' check (kind in ('legacy', 'subscription')),
  add column if not exists entitlements text[] not null default '{}',
  add column if not exists sort         smallint not null default 0,
  add column if not exists updated_at   timestamptz not null default now();
alter table public.plans add constraint plans_price_nonneg check (price is null or price >= 0);
alter table public.plans add constraint plans_limits_nonneg check ((content_limit is null or content_limit >= 0) and (image_limit is null or image_limit >= 0));

-- 지시서의 기능 목록을 그대로 권한 키로 둔다. 가격·한도는 비워 둔다(판매 꺼짐).
insert into public.plans (id, name, price, content_limit, image_limit, period_days, is_trial, features, active, kind, entitlements, sort) values
  ('basic', 'BASIC', null, null, null, null, false, '{}', false, 'subscription',
   array['ai_blog', 'brand_curriculum', 'templates', 'editor', 'auto_publish', 'publish_history'], 1),
  ('plus', 'PLUS', null, null, null, null, false, '{}', false, 'subscription',
   array['ai_blog', 'brand_curriculum', 'templates', 'editor', 'auto_publish', 'publish_history',
         'season_planning', 'monthly_calendar', 'topic_recommend', 'batch_generate', 'analytics', 'ai_suggestions', 'extra_images', 'premium_templates'], 2)
on conflict (id) do update set name = excluded.name, price = null, content_limit = null, image_limit = null, period_days = null,
  features = '{}', active = false, kind = 'subscription', entitlements = excluded.entitlements, sort = excluded.sort, updated_at = now();

-- 기존 체험·생성권은 모든 기능을 쓰던 상품이므로 그대로 둔다(판매는 중단)
update public.plans
   set entitlements = (select entitlements from public.plans where id = 'plus'), kind = 'legacy'
 where id not in ('basic', 'plus');
update public.plans set active = false where kind = 'legacy' and not is_trial;

-- ───────────────────────── 구독 ─────────────────────────
alter table public.subscriptions drop constraint if exists subscriptions_status_check;
update public.subscriptions set status = 'trialing' where status = 'trial';
alter table public.subscriptions add constraint subscriptions_status_check
  check (status in ('trialing', 'active', 'past_due', 'canceled', 'expired', 'pending'));

alter table public.tenants drop constraint if exists tenants_subscription_status_check;
update public.tenants set subscription_status = 'trialing' where subscription_status = 'trial';
alter table public.tenants alter column subscription_status set default 'pending';
alter table public.tenants add constraint tenants_subscription_status_check
  check (subscription_status in ('trialing', 'active', 'past_due', 'canceled', 'expired', 'pending'));

-- started_at = 이번 이용 기간 시작, expires_at = 이번 이용 기간 끝(체험이면 체험 종료일)
alter table public.subscriptions
  add column if not exists price                integer,           -- 다음 결제 금액(시작 시점 가격 복사)
  add column if not exists content_limit        integer,           -- 기간당 한도 복사(null = 무제한)
  add column if not exists image_limit          integer,
  add column if not exists entitlements         text[],            -- 기능 복사(null = legacy: 요금제 값 사용)
  add column if not exists mode                 text check (mode in ('test', 'live')),
  add column if not exists billing_method_id    uuid,
  add column if not exists trial_ends_at        timestamptz,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists canceled_at          timestamptz,
  add column if not exists next_plan            jsonb,             -- 다음 결제일부터 바뀔 요금제(신청 시점 가격·한도·기능 복사)
  add column if not exists convert_confirmed_at timestamptz,       -- 체험 중 사용자가 유료 전환을 직접 확정한 시각
  add column if not exists retry_count          smallint not null default 0,
  add column if not exists next_attempt_at      timestamptz,       -- 갱신·재시도 예정 시각(작업 잠금 겸용)
  add column if not exists consent              jsonb not null default '{}', -- 정기결제 동의 기록(약관 버전·금액·시각)
  add column if not exists admin_note           text,
  add column if not exists updated_at           timestamptz not null default now();

-- ───────────────────────── 결제 수단(빌링키) ─────────────────────────
-- 카드번호·CVC 는 저장하지 않는다(토스 결제창에서만 입력). 빌링키는 서버 비밀값으로 암호화해 저장하고 클라이언트 권한은 없다.
create table if not exists public.billing_customers (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  customer_key text not null unique default ('ck_' || replace(gen_random_uuid()::text, '-', '')),
  created_at   timestamptz not null default now()
);

create table if not exists public.billing_methods (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users(id) on delete cascade,
  mode               text not null check (mode in ('test', 'live')),
  billing_key_enc    text not null,
  card_company       text,
  card_number_masked text,
  card_type          text,
  created_at         timestamptz not null default now(),
  revoked_at         timestamptz
);
create unique index if not exists billing_methods_one_active on public.billing_methods (user_id, mode) where revoked_at is null;
alter table public.subscriptions add constraint subscriptions_billing_method_fk
  foreign key (billing_method_id) references public.billing_methods(id) on delete set null;

-- 결제창을 열기 전에 서버가 만든 요청(요금제·동의 내용). 결제창에서 돌아온 값은 이 요청과 맞을 때만 반영한다.
create table if not exists public.billing_intents (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  plan_id    text references public.plans(id),
  kind       text not null check (kind in ('trial', 'subscribe', 'change_card')),
  mode       text not null check (mode in ('test', 'live')),
  consent    jsonb not null default '{}',
  status     text not null default 'open' check (status in ('open', 'done', 'failed')),
  created_at timestamptz not null default now(),
  used_at    timestamptz
);

-- 결제 기록: 전자상거래법상 거래기록 보존(5년)을 위해 학원이 지워져도 남긴다
alter table public.payments drop constraint if exists payments_tenant_id_fkey;
alter table public.payments alter column tenant_id drop not null;
alter table public.payments add constraint payments_tenant_id_fkey foreign key (tenant_id) references public.tenants(id) on delete set null;
alter table public.payments
  add column if not exists subscription_id uuid references public.subscriptions(id) on delete set null,
  add column if not exists kind            text not null default 'one_time' check (kind in ('one_time', 'subscription', 'renewal')),
  add column if not exists customer_ref    uuid,      -- 결제한 계정(user id, FK 없음: 탈퇴 후에도 기록 보존)
  add column if not exists failure_code    text,
  add column if not exists failure_message text,
  add column if not exists canceled_amount integer not null default 0,
  add column if not exists updated_at      timestamptz not null default now();
alter table public.payments drop constraint if exists payments_status_check;
alter table public.payments add constraint payments_status_check
  check (status in ('pending', 'paid', 'failed', 'canceled', 'partial_canceled'));
create index if not exists payments_sub_idx on public.payments (subscription_id, created_at desc);

-- 토스 웹훅 중복 처리 방지
create table if not exists public.webhook_events (
  id          text primary key,
  provider    text not null,
  event_type  text,
  received_at timestamptz not null default now(),
  payload     jsonb not null default '{}'
);

-- ───────────────────────── 서비스 설정(관리자 화면에서 변경) ─────────────────────────
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);
-- 지시서에 정해진 값만 넣는다(출시일·체험 7일). 사업자·고객센터·약관 본문은 비워 둔다.
insert into public.app_settings (key, value) values
  ('launch_date',      '"2026-12-18"'),
  ('trial',            '{"enabled": true, "days": 7}'),
  ('maintenance',      '{"on": false, "message": ""}'),
  ('notice',           '{"on": false, "text": "", "level": "info"}'),
  ('event',            '{"on": false, "title": "", "description": "", "starts_at": null, "ends_at": null}'),
  ('business',         '{"company": "", "ceo": "", "reg_no": "", "mail_order_no": "", "address": "", "privacy_officer": ""}'),
  ('support',          '{"email": "", "phone": "", "hours": "", "url": ""}'),
  ('legal',            '{"version": "", "effective_date": "", "terms": "", "privacy": "", "billing": "", "refund": ""}'),
  ('billing_policy',   '{"past_due_access": "none", "retry_days": [1, 3], "plan_change": "next_period"}')
on conflict (key) do nothing;

-- ───────────────────────── 계정 상태 · 보안 기록 ─────────────────────────
create table if not exists public.account_flags (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  suspended_at timestamptz,
  reason       text,
  trial_used_at timestamptz,   -- 무료체험은 계정당 한 번
  updated_at   timestamptz not null default now()
);

create table if not exists public.security_events (
  id         bigint generated always as identity primary key,
  kind       text not null,   -- login_failed, admin_denied, rate_limited, webhook_rejected, forbidden ...
  user_id    uuid,
  ip         text,
  detail     jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists security_events_time_idx on public.security_events (created_at desc);

alter table public.admin_audit add column if not exists admin_user_id uuid;

-- 템플릿: 공개 여부(is_active) + 고급 템플릿(PLUS) + AI 이미지 생성 허용
alter table public.card_templates
  add column if not exists is_premium boolean not null default false,
  add column if not exists ai_image   boolean not null default true,
  add column if not exists name       text;

-- 새 테이블은 서버(service_role)만 읽고 쓴다
do $$
declare t text;
begin
  foreach t in array array['billing_customers', 'billing_methods', 'billing_intents', 'webhook_events', 'app_settings', 'account_flags', 'security_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant usage on sequence public.security_events_id_seq to service_role;

-- ───────────────────────── 학원 생성: 더 이상 자동 체험을 주지 않는다 ─────────────────────────
-- 체험은 요금제를 고르고 카드를 등록할 때 start_trial 로 시작한다. 운영자 계정만 만료 없는 이용권을 받는다.
create or replace function public.create_tenant_for_user(p_user uuid, p_name text, p_type text, p_branch text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_first boolean;
begin
  perform pg_advisory_xact_lock(hashtext('create_tenant:' || p_user::text));
  v_first := not exists (select 1 from tenant_members where user_id = p_user);
  begin
    insert into tenants (name, academy_type, branch_name) values (p_name, p_type, nullif(trim(p_branch), '')) returning id into v_id;
  exception when unique_violation then
    select t.id into v_id from tenants t join tenant_members m on m.tenant_id = t.id and m.user_id = p_user
     where t.name_key = lower(regexp_replace(p_name, '\s', '', 'g')) || '|' || lower(regexp_replace(coalesce(nullif(trim(p_branch), ''), ''), '\s', '', 'g'));
    if v_id is not null then return v_id; end if;
    raise;
  end;
  insert into tenant_members (tenant_id, user_id, role) values (v_id, p_user, 'owner');
  insert into tenant_brands (tenant_id) values (v_id);
  insert into tenant_content_settings (tenant_id) values (v_id);
  if v_first and exists (select 1 from platform_admins where user_id = p_user) then
    insert into subscriptions (tenant_id, plan_id, status, expires_at) values (v_id, 'trial', 'trialing', null);
    update tenants set subscription_status = 'trialing' where id = v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.create_tenant_for_user(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_tenant_for_user(uuid, text, text, text) to service_role;

-- ───────────────────────── 권한 계산(단일 기준) ─────────────────────────
-- 계정(같은 owner 의 학원들)의 현재 구독과 실제 이용 가능 여부.
-- effective_status: 시간이 지나 바뀐 상태를 바로 반영한다(작업이 늦게 돌아도 체험 연장·무료 이용이 생기지 않게).
create or replace function public.current_entitlement(p_tenant uuid)
returns table (
  subscription_id uuid, plan_id text, plan_name text, status text, effective_status text, has_access boolean,
  entitlements text[], content_limit integer, image_limit integer, period_start timestamptz, period_end timestamptz,
  price integer, cancel_at_period_end boolean, next_plan_id text, mode text, legacy boolean
)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_tenants uuid[] := account_tenants(p_tenant);
  s record;
  v_eff text;
  v_access boolean;
  v_past_due_full boolean := coalesce((select value->>'past_due_access' from app_settings where key = 'billing_policy'), 'none') = 'full';
begin
  -- 1) 정기구독(BASIC/PLUS): 가장 최근 것 하나
  select sb.*, pl.name as pname into s
    from subscriptions sb join plans pl on pl.id = sb.plan_id
   where sb.tenant_id = any(v_tenants) and pl.kind = 'subscription' and sb.status <> 'expired'
   order by sb.started_at desc limit 1;
  if found then
    v_eff := s.status;
    if s.status = 'trialing' and s.expires_at <= now() then
      -- 확정 안 함: 확정 대기 / 확정함: 첫 결제 시도 전 하루는 체험 그대로, 결제 실패 뒤에는 미납
      v_eff := case when s.convert_confirmed_at is null then 'pending'
                    when s.retry_count = 0 and s.expires_at > now() - interval '1 day' then 'trialing'
                    else 'past_due' end;
    -- 갱신일이 지났어도 첫 결제 시도 전 하루는 이용 가능(결제 작업이 하루 한 번 돌아도 끊기지 않게). 결제 실패 후에는 미납.
    elsif s.status = 'active' and s.expires_at <= now() and (s.retry_count > 0 or s.expires_at <= now() - interval '1 day') then v_eff := 'past_due';
    elsif s.status = 'canceled' and s.expires_at <= now() then v_eff := 'expired';
    end if;
    v_access := v_eff in ('trialing', 'active', 'canceled') or (v_eff = 'past_due' and v_past_due_full);
    if v_access then
      return query select s.id, s.plan_id, s.pname, s.status, v_eff, true,
        s.entitlements, s.content_limit, s.image_limit, s.started_at, s.expires_at, s.price, s.cancel_at_period_end,
        s.next_plan->>'plan_id', s.mode, false;
      return;
    end if;
  end if;

  -- 2) 기존 체험·생성권(legacy): 유효한 것들의 한도를 더한다(기존 consume_usage 와 같은 계산)
  return query
  select null::uuid, max(pl.id), max(pl.name), 'active'::text, 'active'::text, true,
         (select entitlements from plans where id = 'plus'),
         case when bool_or(pl.content_limit is null) then null else sum(pl.content_limit)::int end,
         case when bool_or(pl.image_limit is null) then null else sum(pl.image_limit)::int end,
         min(sb.started_at), max(sb.expires_at), null::int, false, null::text, null::text, true
    from subscriptions sb join plans pl on pl.id = sb.plan_id
   where sb.tenant_id = any(v_tenants) and pl.kind = 'legacy' and sb.status in ('trialing', 'active')
     and (sb.expires_at is null or sb.expires_at > now())
  having count(*) > 0;
  if found then return; end if;

  -- 정기구독은 있지만 지금 이용할 수 없는 상태(확정 대기·미납·만료)
  if s.id is not null then
    return query select s.id, s.plan_id, s.pname, s.status, v_eff, false,
      s.entitlements, s.content_limit, s.image_limit, s.started_at, s.expires_at, s.price, s.cancel_at_period_end,
      s.next_plan->>'plan_id', s.mode, false;
    return;
  end if;

  -- 3) 없음
  return query select null::uuid, null::text, null::text, 'none'::text,
    coalesce((select 'expired' from subscriptions where tenant_id = any(v_tenants) limit 1), 'none'),
    false, '{}'::text[], 0, 0, null::timestamptz, null::timestamptz, null::int, false, null::text, null::text, false;
end;
$$;
revoke all on function public.current_entitlement(uuid) from public, anon, authenticated;
grant execute on function public.current_entitlement(uuid) to service_role;

-- 사용 차감: 이용 가능한 구독의 이번 기간 한도 안에서만(계정 단위 잠금)
create or replace function public.consume_usage(
  p_tenant uuid, p_user uuid, p_type text, p_qty integer, p_project uuid, p_key text
) returns table (allowed boolean, used integer, usage_limit integer)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_tenants uuid[] := account_tenants(p_tenant);
  e record;
  v_limit integer;
  v_used integer;
begin
  perform 1 from tenants where id = any(v_tenants) order by id for update;

  select * into e from current_entitlement(p_tenant);
  v_limit := case when p_type = 'content' then e.content_limit else e.image_limit end;
  select coalesce(sum(quantity), 0) into v_used from usage_ledger
   where tenant_id = any(v_tenants) and usage_type = p_type and created_at >= coalesce(e.period_start, '-infinity');

  -- 같은 키 재요청: 다시 차감하지 않는다
  if exists (select 1 from usage_ledger where tenant_id = p_tenant and usage_type = p_type and idempotency_key = p_key) then
    return query select true, v_used, v_limit;
    return;
  end if;
  if not coalesce(e.has_access, false) then
    return query select false, v_used, 0;
    return;
  end if;

  if v_limit is not null and v_used + p_qty > v_limit then
    return query select false, v_used, v_limit;
    return;
  end if;

  insert into usage_ledger (tenant_id, user_id, usage_type, quantity, project_id, idempotency_key)
  values (p_tenant, p_user, p_type, p_qty, p_project, p_key);
  return query select true, v_used + p_qty, v_limit;
end;
$$;
revoke all on function public.consume_usage(uuid, uuid, text, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.consume_usage(uuid, uuid, text, integer, uuid, text) to service_role;

-- ───────────────────────── 체험 시작 · 구독 활성화 ─────────────────────────
-- 체험: 계정당 한 번, 판매 중인 요금제만, 기간은 app_settings.trial.days. 카드 등록(p_method)이 있어야 한다.
create or replace function public.start_trial(p_user uuid, p_tenant uuid, p_plan text, p_method uuid, p_mode text, p_consent jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_plan plans%rowtype;
  v_days int;
  v_on boolean;
  v_sub uuid;
  v_tenants uuid[] := account_tenants(p_tenant);
begin
  perform pg_advisory_xact_lock(hashtext('trial:' || p_user::text));
  if not exists (select 1 from tenant_members where tenant_id = p_tenant and user_id = p_user and role = 'owner') then
    raise exception 'not_owner';
  end if;
  select (value->>'enabled')::boolean, (value->>'days')::int into v_on, v_days from app_settings where key = 'trial';
  if not coalesce(v_on, false) or coalesce(v_days, 0) <= 0 then raise exception 'trial_disabled'; end if;
  select * into v_plan from plans where id = p_plan;
  if not found or v_plan.kind <> 'subscription' or not v_plan.active or v_plan.price is null then raise exception 'plan_not_available'; end if;
  if exists (select 1 from account_flags where user_id = p_user and trial_used_at is not null) then raise exception 'trial_used'; end if;
  if exists (select 1 from subscriptions sb join plans pl on pl.id = sb.plan_id
              where sb.tenant_id = any(v_tenants) and pl.kind = 'subscription') then raise exception 'trial_used'; end if;
  if not exists (select 1 from billing_methods where id = p_method and user_id = p_user and revoked_at is null and mode = p_mode) then
    raise exception 'no_card';
  end if;

  insert into subscriptions (tenant_id, plan_id, status, started_at, expires_at, trial_ends_at, price, content_limit, image_limit,
                             entitlements, mode, billing_method_id, consent)
  values (p_tenant, p_plan, 'trialing', now(), now() + make_interval(days => v_days), now() + make_interval(days => v_days),
          v_plan.price, v_plan.content_limit, v_plan.image_limit, v_plan.entitlements, p_mode, p_method, coalesce(p_consent, '{}'))
  returning id into v_sub;
  insert into account_flags (user_id, trial_used_at) values (p_user, now())
    on conflict (user_id) do update set trial_used_at = now(), updated_at = now();
  update tenants set subscription_status = 'trialing' where id = any(v_tenants);
  return v_sub;
end;
$$;
revoke all on function public.start_trial(uuid, uuid, text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.start_trial(uuid, uuid, text, uuid, text, jsonb) to service_role;

-- 결제 승인을 확인한 뒤에만 호출한다. 결제 기록과 구독 기간을 한 트랜잭션에서 바꾼다. 같은 주문은 한 번만 반영.
-- 첫 결제(체험 확정·신규 구독): 새 기간을 지금부터 1개월. 갱신: 이전 기간 끝부터 1개월(밀린 경우 지금부터).
create or replace function public.apply_subscription_payment(p_order text, p_payment_key text, p_raw jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_pay payments%rowtype;
  v_sub subscriptions%rowtype;
  v_next jsonb;
  v_start timestamptz;
begin
  select * into v_pay from payments where order_id = p_order for update;
  if not found then raise exception 'order not found'; end if;
  if v_pay.status = 'paid' then return v_pay.subscription_id; end if;
  if v_pay.status <> 'pending' or v_pay.subscription_id is null then raise exception 'order not payable'; end if;
  select * into v_sub from subscriptions where id = v_pay.subscription_id for update;

  update payments set status = 'paid', payment_key = p_payment_key, verified_at = now(), raw = coalesce(p_raw, '{}'), updated_at = now()
   where id = v_pay.id;
  -- 새 기간: 이전 기간이 아직 남았으면 그 끝부터, 지났으면 지금부터(미납 기간을 소급해 결제하지 않는다)
  v_start := greatest(coalesce(v_sub.expires_at, now()), now());
  if v_pay.plan_id <> v_sub.plan_id then
    -- 요금제 변경: 사용자가 신청할 때 본 가격·한도·기능(next_plan)으로만 바꾼다
    v_next := v_sub.next_plan;
    if v_next is null or v_next->>'plan_id' <> v_pay.plan_id then raise exception 'plan mismatch'; end if;
    update subscriptions set plan_id = v_pay.plan_id,
      content_limit = (v_next->>'content_limit')::int, image_limit = (v_next->>'image_limit')::int,
      entitlements = array(select jsonb_array_elements_text(v_next->'entitlements'))
     where id = v_sub.id;
  end if;
  update subscriptions set
    status = 'active', started_at = v_start, expires_at = v_start + interval '1 month', price = v_pay.amount,
    next_plan = null, retry_count = 0, next_attempt_at = null, cancel_at_period_end = false, canceled_at = null, updated_at = now()
   where id = v_sub.id;
  update tenants set subscription_status = 'active' where id = any(account_tenants(v_sub.tenant_id));
  return v_sub.id;
end;
$$;
revoke all on function public.apply_subscription_payment(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.apply_subscription_payment(text, text, jsonb) to service_role;

-- 기존 생성권 결제 함수는 legacy 요금제만 받는다(BASIC/PLUS 주문이 생성권 경로로 활성화되지 않게)
create or replace function public.activate_subscription(p_order text, p_payment_key text, p_raw jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_pay payments%rowtype;
  v_days integer;
  v_sub uuid;
begin
  select * into v_pay from payments where order_id = p_order for update;
  if not found then raise exception 'order not found'; end if;
  if v_pay.status = 'paid' then
    select id into v_sub from subscriptions where tenant_id = v_pay.tenant_id and status = 'active' order by started_at desc limit 1;
    return v_sub;
  end if;
  if v_pay.status <> 'pending' then raise exception 'order not payable'; end if;
  if (select kind from plans where id = v_pay.plan_id) <> 'legacy' then raise exception 'not a pack order'; end if;

  select coalesce(period_days, 365) into v_days from plans where id = v_pay.plan_id;
  update payments set status = 'paid', payment_key = p_payment_key, verified_at = now(), raw = coalesce(p_raw, '{}'), updated_at = now() where id = v_pay.id;
  insert into subscriptions (tenant_id, plan_id, status, started_at, expires_at)
    values (v_pay.tenant_id, v_pay.plan_id, 'active', now(), now() + make_interval(days => v_days))
    returning id into v_sub;
  update tenants set subscription_status = 'active' where id = v_pay.tenant_id;
  return v_sub;
end;
$$;
revoke all on function public.activate_subscription(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.activate_subscription(text, text, jsonb) to service_role;

-- ───────────────────────── 결제 작업 대상 잡기(동시 실행 방지) ─────────────────────────
-- 갱신 결제(또는 체험 중 확정한 유료 전환)가 필요한 정기구독을 골라 10분 잠근다. 같은 구독을 두 작업이 동시에 결제하지 않는다.
create or replace function public.claim_due_subscriptions(p_mode text, p_limit int default 50)
returns setof subscriptions language sql security definer set search_path = public as $$
  update subscriptions s set next_attempt_at = now() + interval '10 minutes', updated_at = now()
   where s.id in (
     select id from subscriptions
      where mode = p_mode and not cancel_at_period_end
        and (status in ('active', 'past_due') or (status = 'trialing' and convert_confirmed_at is not null))
        and expires_at <= now() and coalesce(next_attempt_at, '-infinity') <= now()
        and plan_id in (select id from plans where kind = 'subscription')
      order by expires_at limit p_limit for update skip locked)
  returning s.*;
$$;
revoke all on function public.claim_due_subscriptions(text, int) from public, anon, authenticated;
grant execute on function public.claim_due_subscriptions(text, int) to service_role;
