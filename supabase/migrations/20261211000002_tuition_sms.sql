-- 학생별 결제 안내 문자: 학원 문구 설정 · 발송 기록 · 납부 표시 · 문자 사용량(월 한도)
-- 발송·기록은 서버(service_role)만 쓴다. 학원 회원은 자기 학원 기록만 읽는다.
-- 롤백:
--   drop table public.sms_messages, public.tuition_payments, public.tenant_sms_settings;
--   alter table public.plans drop column sms_limit;
--   (usage_ledger 의 'sms' 행을 지운 뒤) usage_type check 를 ('content', 'image') 로, consume_usage 를 20261203000001 판으로 되돌린다.

-- ───────────────────────── 학원 문구 ─────────────────────────
-- 치환자: {학생이름} {학부모이름} {금액} {월} {학원이름} {계좌}. 저장한 학원만 자동 발송(크론) 대상이 된다.
create table public.tenant_sms_settings (
  tenant_id  uuid primary key references public.tenants(id) on delete cascade,
  template   text not null check (char_length(template) between 1 and 600),
  bank_text  text check (char_length(bank_text) <= 200),
  updated_at timestamptz not null default now()
);

-- ───────────────────────── 발송 기록 ─────────────────────────
-- 같은 학생·같은 종류·같은 달은 한 행만(중복 발송 차단). 실패한 행만 다시 'queued' 로 잡아 재발송한다.
create table public.sms_messages (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  student_id          uuid references public.students(id) on delete set null,
  phone               text not null,
  body                text not null,
  kind                text not null default 'tuition' check (kind in ('tuition')),
  period              text not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),  -- '2026-12'
  status              text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  provider_message_id text,
  error               text,
  sent_at             timestamptz,
  created_at          timestamptz not null default now(),
  unique (student_id, kind, period)
);
create index sms_messages_tenant_period_idx on public.sms_messages (tenant_id, period);

-- ───────────────────────── 납부 표시 ─────────────────────────
-- 원장이 「납부 완료」를 누르면 행이 생긴다. 납부한 달은 안내 문자를 보내지 않는다.
create table public.tuition_payments (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  period     text not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  paid_at    timestamptz not null default now(),
  unique (student_id, period)
);
create index tuition_payments_tenant_period_idx on public.tuition_payments (tenant_id, period);

alter table public.tenant_sms_settings enable row level security;
alter table public.sms_messages        enable row level security;
alter table public.tuition_payments    enable row level security;
grant all on public.tenant_sms_settings, public.sms_messages, public.tuition_payments to service_role;
grant select, insert, update on public.tenant_sms_settings to authenticated;
grant select on public.sms_messages to authenticated;
grant select, insert, delete on public.tuition_payments to authenticated;

-- 학생 명단과 같은 기준: 소속 학원은 읽고, 학원 관리자만 쓴다. 발송 기록은 쓰기 정책 없음(서버만).
create policy sms_settings_select on public.tenant_sms_settings for select using (public.is_member(tenant_id));
create policy sms_settings_insert on public.tenant_sms_settings for insert with check (public.is_tenant_admin(tenant_id));
create policy sms_settings_update on public.tenant_sms_settings for update using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));
create policy sms_messages_select on public.sms_messages for select using (public.is_member(tenant_id));
create policy tuition_payments_select on public.tuition_payments for select using (public.is_member(tenant_id));
create policy tuition_payments_insert on public.tuition_payments for insert with check (public.is_tenant_admin(tenant_id));
create policy tuition_payments_delete on public.tuition_payments for delete using (public.is_tenant_admin(tenant_id));

-- ───────────────────────── 문자 사용량 ─────────────────────────
-- 발송 1건 = 사용량 1. 한도는 요금제별 월(KST 달력 기준) 건수. null = 무제한, 0 = 사용 불가.
alter table public.usage_ledger drop constraint usage_ledger_usage_type_check;
alter table public.usage_ledger add constraint usage_ledger_usage_type_check check (usage_type in ('content', 'image', 'sms'));

alter table public.plans add column sms_limit integer default 0 check (sms_limit is null or sms_limit >= 0);
update public.plans set sms_limit = 100 where id = 'basic';
update public.plans set sms_limit = 500 where id = 'plus';

-- 20261203000001 판에 'sms' 만 더했다: 한도는 이용 중인 요금제의 plans.sms_limit(구독 시점 복사 없음), 기간은 이번 달.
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
  v_since timestamptz;
begin
  perform 1 from tenants where id = any(v_tenants) order by id for update;

  select * into e from current_entitlement(p_tenant);
  if p_type = 'sms' then
    v_limit := case when e.plan_id is null then 0 else (select sms_limit from plans where id = e.plan_id) end;
    v_since := date_trunc('month', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  else
    v_limit := case when p_type = 'content' then e.content_limit else e.image_limit end;
    v_since := coalesce(e.period_start, '-infinity');
  end if;
  select coalesce(sum(quantity), 0) into v_used from usage_ledger
   where tenant_id = any(v_tenants) and usage_type = p_type and created_at >= v_since;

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
