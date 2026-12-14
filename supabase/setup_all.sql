-- bbolog 전체 스키마(새 Supabase 프로젝트에 한 번만 실행). SQL Editor 에 전체를 붙여넣고 Run.
-- 직접 고치지 않는다: scripts/build-setup-all.sh 가 supabase/migrations/*.sql 로 만든다.
-- 이미 설치된 DB 는 scripts/db-migrate.sh 로 새 마이그레이션만 적용한다.
begin;

-- ===== 20261119000001_saas_core.sql =====
-- bbolog 멀티테넌트 SaaS 핵심 스키마 (초안 · 아직 어떤 DB에도 적용하지 않음)
-- 대상: Supabase(Postgres 15+). auth.users / auth.uid() 는 Supabase Auth 가 제공한다.
-- 원칙
--   1) 테넌트 데이터는 모두 tenant_id 로 분리하고 RLS 로 막는다.
--   2) 클라이언트가 보낸 tenant_id 는 믿지 않는다: 정책은 auth.uid() 의 소속(tenant_members)으로만 판단한다.
--   3) 사용량·구독·결제는 클라이언트가 쓸 수 없다(service_role 또는 security definer 함수만).
--   4) 기존 데이터는 브라우저 localStorage 에만 있으므로 삭제되는 DB 테이블은 없다.

create extension if not exists pgcrypto;

-- ───────────────────────── 테넌트 · 멤버 ─────────────────────────

create table public.tenants (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (char_length(name) between 1 and 80),
  academy_type        text not null,                 -- 편입학원 | 영어학원 | ... | 기타
  academy_type_custom text,                          -- 기타 교육기관일 때 직접 입력
  branch_name         text,
  onboarding_step     smallint not null default 1,   -- 1~3, 완료 시 4
  subscription_status text not null default 'trial'
    check (subscription_status in ('trial', 'active', 'past_due', 'canceled', 'expired')),
  created_at          timestamptz not null default now()
);

create table public.tenant_members (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'editor' check (role in ('owner', 'admin', 'editor')),
  created_at timestamptz not null default now(),
  unique (tenant_id, user_id)
);
create index tenant_members_user_idx on public.tenant_members (user_id);

-- 서비스 운영자(전체 통계 접근). 테넌트 역할과 별개.
create table public.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ───────────────────────── 학원 설정 ─────────────────────────

create table public.tenant_brands (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null unique references public.tenants(id) on delete cascade,
  logo_url            text,                 -- Storage 경로(테넌트 폴더)
  logo_permission     boolean not null default false, -- 이미지에 로고 사용 권한 확인
  primary_color       text check (primary_color ~* '^#[0-9a-f]{6}$'),
  academy_description text,
  official_website    text,
  blog_url            text,
  location            text,
  sns_urls            text[] not null default '{}',
  features            text[] not null default '{}',   -- 학원의 특징
  instructors         jsonb  not null default '[]',   -- [{name, subject, intro}]
  representative_instructor text,
  main_subjects       text[] not null default '{}',
  brand_guidelines    jsonb  not null default '{}',   -- 인사말, 마무리 소제목, 예약 링크, 장소 등
  format_template     jsonb  not null default '{}',   -- 붙여넣기 서식(정렬·글자 크기·소제목)
  image_design        jsonb  not null default '{}',   -- 이미지 레이아웃·색
  updated_at          timestamptz not null default now()
);

create table public.tenant_content_settings (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null unique references public.tenants(id) on delete cascade,
  writing_tone           text,
  target_audience        text,
  courses                text[] not null default '{}',
  subjects               text[] not null default '{}',   -- 콘텐츠 주제
  seo_keywords           text[] not null default '{}',   -- 지역 SEO
  official_promo_phrases text[] not null default '{}',
  prohibited_expressions text[] not null default '{}',
  style_profile          jsonb  not null default '{}',   -- 업로드한 기존 글에서 분석한 문체·구성
  updated_at             timestamptz not null default now()
);

-- 홈페이지·SNS·업로드 자료 등 출처. 수집된 사실은 반드시 출처·확인일과 함께 저장.
create table public.tenant_sources (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references public.tenants(id) on delete cascade,
  source_url          text,
  source_type         text not null check (source_type in
                        ('homepage', 'sns', 'blog_sample', 'upload', 'university_official', 'image_asset')),
  permission_status   text not null default 'unknown'
    check (permission_status in ('unknown', 'user_consented', 'robots_allowed', 'robots_disallowed', 'licensed', 'denied')),
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'verified', 'rejected')),
  license             text,          -- 예: CC BY-SA 4.0, 학교 서면 허락
  extracted           jsonb not null default '{}',   -- 추출 결과(추측 금지: 발견한 값만)
  checked_at          timestamptz,
  created_at          timestamptz not null default now()
);
create index tenant_sources_tenant_idx on public.tenant_sources (tenant_id, source_type);

-- ───────────────────────── 콘텐츠 ─────────────────────────

create table public.projects (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  created_by   uuid references auth.users(id) on delete set null,
  topic        text not null,
  content_type text not null,
  title        text,
  draft        jsonb,          -- 현재 Draft 구조 그대로
  plan         jsonb,
  status       text not null default 'draft' check (status in ('draft', 'ready', 'published_confirmed')),
  published_confirmed_at timestamptz, -- 사용자가 직접 확인한 발행(공식 연동 아님)
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index projects_tenant_idx on public.projects (tenant_id, updated_at desc);

create table public.project_images (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenants(id) on delete cascade,
  project_id        uuid not null references public.projects(id) on delete cascade,
  target_section    smallint,                -- null = 썸네일
  image_purpose     text,
  key_message       text,
  visual_description text,
  style             text,
  aspect_ratio      text not null default '1:1',
  negative_prompt   text,
  prompt            text,                    -- 실제 이미지 모델에 보낸 2~3문장
  storage_path      text,                    -- tenant_id/ 폴더 아래
  status            text not null default 'planned'
    check (status in ('planned', 'generating', 'verifying', 'ready', 'rejected', 'failed')),
  verification      jsonb not null default '{}',  -- Vision 검증 결과
  source_id         uuid references public.tenant_sources(id), -- 실제 사진 기반일 때
  is_real_photo_based boolean not null default false,
  attempts          smallint not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index project_images_project_idx on public.project_images (project_id);

-- ───────────────────────── 요금제 · 사용량 · 결제 ─────────────────────────

create table public.plans (
  id            text primary key,              -- 'trial', 'basic', ...
  name          text not null,
  price         integer not null default 0,    -- 원
  content_limit integer,                       -- null = 무제한
  image_limit   integer,
  period_days   integer,                       -- 체험은 null 가능
  features      jsonb not null default '{}',
  is_trial      boolean not null default false,
  active        boolean not null default true
);

create table public.subscriptions (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id) on delete cascade,
  plan_id    text not null references public.plans(id),
  status     text not null check (status in ('trial', 'active', 'past_due', 'canceled', 'expired')),
  started_at timestamptz not null default now(),
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index subscriptions_tenant_idx on public.subscriptions (tenant_id, started_at desc);

create table public.payments (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  plan_id        text not null references public.plans(id),
  provider       text not null,                 -- 'toss' 등
  mode           text not null check (mode in ('test', 'live')),
  order_id       text not null unique,
  payment_key    text,
  amount         integer not null,
  status         text not null check (status in ('pending', 'paid', 'failed', 'canceled')),
  verified_at    timestamptz,                   -- PG 서버 검증 후에만 채움
  raw            jsonb not null default '{}',
  created_at     timestamptz not null default now()
);

-- 사용량 원장: 차감(+)·환불(-)을 행으로만 쌓는다. 같은 키 재요청은 무시(중복 차감 방지).
create table public.usage_ledger (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  user_id         uuid references auth.users(id) on delete set null,
  usage_type      text not null check (usage_type in ('content', 'image')),
  quantity        integer not null check (quantity <> 0),
  project_id      uuid references public.projects(id) on delete set null,
  idempotency_key text not null,
  created_at      timestamptz not null default now(),
  unique (tenant_id, usage_type, idempotency_key)
);
create index usage_ledger_tenant_idx on public.usage_ledger (tenant_id, usage_type, created_at);

-- ───────────────────────── 이벤트 ─────────────────────────

create table public.product_events (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid references public.tenants(id) on delete cascade, -- 가입 직후 등은 null 가능
  user_id     uuid references auth.users(id) on delete set null,
  event_type  text not null check (event_type in (
    'signup_completed', 'onboarding_started', 'onboarding_completed',
    'content_generation_started', 'content_generation_completed', 'image_generation_completed',
    'content_edited', 'content_copied', 'image_downloaded', 'package_downloaded',
    'naver_write_opened', 'publish_confirmed', 'pricing_viewed', 'purchase_clicked',
    'checkout_started', 'payment_completed')),
  session_id  text,
  project_id  uuid references public.projects(id) on delete set null,
  metadata    jsonb not null default '{}',   -- 본문·개인정보 저장 금지(서버에서 허용 키만 통과)
  dedupe_key  text,                          -- 같은 사건의 중복 기록 방지
  occurred_at timestamptz not null default now(),
  unique (tenant_id, event_type, dedupe_key)
);
create index product_events_type_time_idx on public.product_events (event_type, occurred_at);
create index product_events_tenant_time_idx on public.product_events (tenant_id, occurred_at);

-- 분석 동의(필수 아님 이벤트 수집 여부)
create table public.user_consents (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  analytics    boolean not null default false,
  policy_version text not null,
  agreed_at    timestamptz not null default now()
);

-- ───────────────────────── 권한 함수 ─────────────────────────

create or replace function public.is_member(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from tenant_members m where m.tenant_id = t and m.user_id = auth.uid());
$$;

create or replace function public.is_tenant_admin(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from tenant_members m
                 where m.tenant_id = t and m.user_id = auth.uid() and m.role in ('owner', 'admin'));
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins a where a.user_id = auth.uid());
$$;

-- 무료/유료 한도 안에서만 사용량을 차감한다. 같은 키로 다시 부르면 처음 결과를 돌려준다.
-- 서버(API 라우트)만 호출한다: anon/authenticated 에게 실행 권한을 주지 않는다.
create or replace function public.consume_usage(
  p_tenant uuid, p_user uuid, p_type text, p_qty integer, p_project uuid, p_key text
) returns table (allowed boolean, used integer, usage_limit integer)
language plpgsql security definer set search_path = public as $$
declare
  v_limit integer;
  v_used  integer;
  v_since timestamptz;
begin
  -- 같은 테넌트 동시 요청 직렬화
  perform 1 from tenants where id = p_tenant for update;

  if exists (select 1 from usage_ledger where tenant_id = p_tenant and usage_type = p_type and idempotency_key = p_key) then
    select coalesce(sum(quantity), 0) into v_used from usage_ledger
      where tenant_id = p_tenant and usage_type = p_type;
    return query select true, v_used, null::integer;
    return;
  end if;

  select case when p_type = 'content' then pl.content_limit else pl.image_limit end, s.started_at
    into v_limit, v_since
  from subscriptions s join plans pl on pl.id = s.plan_id
  where s.tenant_id = p_tenant and s.status in ('trial', 'active')
    and (s.expires_at is null or s.expires_at > now())
  order by s.started_at desc limit 1;

  if not found then
    return query select false, 0, 0;
    return;
  end if;

  select coalesce(sum(quantity), 0) into v_used from usage_ledger
    where tenant_id = p_tenant and usage_type = p_type and created_at >= v_since;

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

-- ───────────────────────── RLS ─────────────────────────

alter table public.tenants                 enable row level security;
alter table public.tenant_members          enable row level security;
alter table public.platform_admins         enable row level security;
alter table public.tenant_brands           enable row level security;
alter table public.tenant_content_settings enable row level security;
alter table public.tenant_sources          enable row level security;
alter table public.projects                enable row level security;
alter table public.project_images          enable row level security;
alter table public.plans                   enable row level security;
alter table public.subscriptions           enable row level security;
alter table public.payments                enable row level security;
alter table public.usage_ledger            enable row level security;
alter table public.product_events          enable row level security;
alter table public.user_consents           enable row level security;

-- 테넌트: 소속 멤버만 조회, 관리자만 수정. 생성은 서버(온보딩 API)에서 service_role 로.
create policy tenants_select on public.tenants for select using (public.is_member(id) or public.is_platform_admin());
create policy tenants_update on public.tenants for update using (public.is_tenant_admin(id)) with check (public.is_tenant_admin(id));

create policy members_select on public.tenant_members for select using (public.is_member(tenant_id) or public.is_platform_admin());
-- 멤버 추가·삭제는 서버 API(초대 흐름)에서만.

create policy platform_admins_self on public.platform_admins for select using (user_id = auth.uid());

-- 학원 설정·출처·콘텐츠: 같은 테넌트 멤버만 읽고 쓴다.
do $$
declare t text;
begin
  foreach t in array array['tenant_brands', 'tenant_content_settings', 'tenant_sources', 'projects', 'project_images'] loop
    execute format('create policy %1$s_select on public.%1$s for select using (public.is_member(tenant_id))', t);
    execute format('create policy %1$s_insert on public.%1$s for insert with check (public.is_member(tenant_id))', t);
    execute format('create policy %1$s_update on public.%1$s for update using (public.is_member(tenant_id)) with check (public.is_member(tenant_id))', t);
    execute format('create policy %1$s_delete on public.%1$s for delete using (public.is_tenant_admin(tenant_id))', t);
  end loop;
end $$;

-- 요금제는 누구나 조회(활성만), 수정은 service_role.
create policy plans_select on public.plans for select using (active or public.is_platform_admin());

-- 구독·결제·사용량: 멤버는 자기 학원 것만 조회. 쓰기 정책 없음 = 클라이언트 쓰기 불가.
create policy subscriptions_select on public.subscriptions for select using (public.is_member(tenant_id) or public.is_platform_admin());
create policy payments_select      on public.payments      for select using (public.is_tenant_admin(tenant_id) or public.is_platform_admin());
create policy usage_select         on public.usage_ledger  for select using (public.is_member(tenant_id) or public.is_platform_admin());

-- 이벤트: 본인 명의로 자기 학원 이벤트만 기록. 조회는 운영자만.
create policy events_insert on public.product_events for insert
  with check (user_id = auth.uid() and (tenant_id is null or public.is_member(tenant_id)));
create policy events_select on public.product_events for select using (public.is_platform_admin());

create policy consents_self on public.user_consents for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ───────────────────────── 기본 데이터(예시값 · 관리자 화면에서 변경) ─────────────────────────

insert into public.plans (id, name, price, content_limit, image_limit, period_days, is_trial, features)
values ('trial', '무료 체험', 0, 3, 2, null, true, '{"edit": true, "download": true}')
on conflict (id) do nothing;

-- ===== 20261120000001_app_fields.sql =====
-- 현재 앱 화면이 쓰는 필드 추가(기존 테이블에 컬럼만 덧붙임, 삭제 없음)

alter table public.tenants
  add column if not exists onboarded_at timestamptz;

alter table public.tenant_content_settings
  add column if not exists style_excerpts text[] not null default '{}';

alter table public.tenant_sources
  add column if not exists robots text,
  add column if not exists consent boolean not null default false,
  add column if not exists fields text[] not null default '{}';

-- 지금의 Canvas 이미지 카드(문구·레이아웃) 목록. AI 이미지 파이프라인(Phase 2)은 project_images 를 쓴다.
alter table public.projects
  add column if not exists image_items jsonb not null default '[]',
  add column if not exists region_index smallint,
  add column if not exists is_mock boolean not null default false;

-- 서버 API(service_role)가 테넌트를 만들 때 쓰는 한 번의 트랜잭션.
-- 이미 소속된 학원이 있으면 새로 만들지 않는다(가입자 1명 = 학원 1곳, MVP).
create or replace function public.create_tenant_for_user(p_user uuid, p_name text, p_type text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select tenant_id into v_id from tenant_members where user_id = p_user limit 1;
  if v_id is not null then return v_id; end if;
  insert into tenants (name, academy_type) values (p_name, p_type) returning id into v_id;
  insert into tenant_members (tenant_id, user_id, role) values (v_id, p_user, 'owner');
  insert into tenant_brands (tenant_id) values (v_id);
  insert into tenant_content_settings (tenant_id) values (v_id);
  insert into subscriptions (tenant_id, plan_id, status) values (v_id, 'trial', 'trial');
  return v_id;
end;
$$;
revoke all on function public.create_tenant_for_user(uuid, text, text) from public, anon, authenticated;

-- Supabase 기본 권한(authenticated 에 테이블 권한)은 유지하고, 행 접근은 RLS 로만 결정한다.

-- ===== 20261120000002_service_role_grants.sql =====
-- 서버(service_role)만 사용량 차감·테넌트 생성 함수를 실행할 수 있게 한다.
grant execute on function public.consume_usage(uuid, uuid, text, integer, uuid, text) to service_role;
grant execute on function public.create_tenant_for_user(uuid, text, text) to service_role;

-- ===== 20261120000003_table_grants.sql =====
-- 테이블 권한(행 접근은 RLS 가 결정). 최근 Supabase 는 SQL 로 만든 테이블에 권한을 자동 부여하지 않으므로 명시한다.
-- 클라이언트(authenticated)는 필요한 동작만, 사용량·구독·결제는 조회만 가능하다.
grant usage on schema public to anon, authenticated, service_role;

grant select, update                 on public.tenants                 to authenticated;
grant select                         on public.tenant_members          to authenticated;
grant select                         on public.platform_admins         to authenticated;
grant select, insert, update, delete on public.tenant_brands           to authenticated;
grant select, insert, update, delete on public.tenant_content_settings to authenticated;
grant select, insert, update, delete on public.tenant_sources          to authenticated;
grant select, insert, update, delete on public.projects                to authenticated;
grant select, insert, update, delete on public.project_images          to authenticated;
grant select                         on public.plans                   to anon, authenticated;
grant select                         on public.subscriptions           to authenticated;
grant select                         on public.payments                to authenticated;
grant select                         on public.usage_ledger            to authenticated;
grant select, insert                 on public.product_events          to authenticated;
grant select, insert, update, delete on public.user_consents           to authenticated;

-- 서버(service_role)는 RLS 를 우회하는 관리 작업용
grant all on all tables in schema public to service_role;
grant execute on function public.is_member(uuid), public.is_tenant_admin(uuid), public.is_platform_admin() to authenticated, service_role;


-- ===== 20261120000004_billing.sql =====
-- 무료 체험 2회 + 유료 이용권(예시 가격 · 관리자가 plans 테이블에서 변경)
update public.plans set content_limit = 2, image_limit = 2 where id = 'trial';

insert into public.plans (id, name, price, content_limit, image_limit, period_days, is_trial, features, active) values
  ('basic', '베이직', 29000, 30, 30, 30, false, '{"summary": "월 30편 · 이미지 30장", "note": "예시 가격"}', true),
  ('pro',   '프로',   59000, 100, 100, 30, false, '{"summary": "월 100편 · 이미지 100장", "note": "예시 가격"}', true)
on conflict (id) do nothing;

-- PG 승인 검증을 마친 주문만 서버가 호출한다. 결제 기록·구독·학원 상태를 한 번에 바꾼다.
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
    return v_sub; -- 같은 주문을 두 번 승인해도 한 번만 반영
  end if;
  if v_pay.status <> 'pending' then raise exception 'order not payable'; end if;

  select coalesce(period_days, 30) into v_days from plans where id = v_pay.plan_id;
  update payments set status = 'paid', payment_key = p_payment_key, verified_at = now(), raw = coalesce(p_raw, '{}') where id = v_pay.id;
  update subscriptions set status = 'canceled' where tenant_id = v_pay.tenant_id and status in ('trial', 'active');
  insert into subscriptions (tenant_id, plan_id, status, started_at, expires_at)
    values (v_pay.tenant_id, v_pay.plan_id, 'active', now(), now() + make_interval(days => v_days))
    returning id into v_sub;
  update tenants set subscription_status = 'active' where id = v_pay.tenant_id;
  return v_sub;
end;
$$;
revoke all on function public.activate_subscription(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.activate_subscription(text, text, jsonb) to service_role;

-- ===== 20261120000005_tenant_create_lock.sql =====
-- 같은 사용자가 학원 등록을 동시에 두 번 보내도 학원이 하나만 생기게 한다(사용자 단위 잠금)
create or replace function public.create_tenant_for_user(p_user uuid, p_name text, p_type text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('create_tenant:' || p_user::text));
  select tenant_id into v_id from tenant_members where user_id = p_user order by created_at limit 1;
  if v_id is not null then return v_id; end if;
  insert into tenants (name, academy_type) values (p_name, p_type) returning id into v_id;
  insert into tenant_members (tenant_id, user_id, role) values (v_id, p_user, 'owner');
  insert into tenant_brands (tenant_id) values (v_id);
  insert into tenant_content_settings (tenant_id) values (v_id);
  insert into subscriptions (tenant_id, plan_id, status) values (v_id, 'trial', 'trial');
  return v_id;
end;
$$;
revoke all on function public.create_tenant_for_user(uuid, text, text) from public, anon, authenticated;
grant execute on function public.create_tenant_for_user(uuid, text, text) to service_role;

-- ===== 20261121000001_unique_tenant_and_audit.sql =====
-- 1) 학원 중복 등록을 DB 에서 막는다(서버 코드가 놓쳐도 저장되지 않게)
--    - 한 계정은 학원 하나만 소속된다
--    - 같은 학원명(+지점명)은 한 번만 등록된다(공백·대소문자 무시)

create unique index if not exists tenant_members_one_per_user on public.tenant_members (user_id);

alter table public.tenants
  add column if not exists name_key text generated always as (
    lower(regexp_replace(name, '\s', '', 'g')) || '|' || lower(regexp_replace(coalesce(branch_name, ''), '\s', '', 'g'))
  ) stored;
create unique index if not exists tenants_name_key_unique on public.tenants (name_key);

-- 학원 생성은 지점명도 함께 받는다(이름만 먼저 만들면 같은 이름·다른 지점이 서로 충돌하므로)
drop function if exists public.create_tenant_for_user(uuid, text, text);
create or replace function public.create_tenant_for_user(p_user uuid, p_name text, p_type text, p_branch text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('create_tenant:' || p_user::text));
  select tenant_id into v_id from tenant_members where user_id = p_user order by created_at limit 1;
  if v_id is not null then return v_id; end if;   -- 이미 학원이 있으면 새로 만들지 않고 기존 학원을 돌려준다
  insert into tenants (name, academy_type, branch_name) values (p_name, p_type, nullif(trim(p_branch), '')) returning id into v_id;
  insert into tenant_members (tenant_id, user_id, role) values (v_id, p_user, 'owner');
  insert into tenant_brands (tenant_id) values (v_id);
  insert into tenant_content_settings (tenant_id) values (v_id);
  insert into subscriptions (tenant_id, plan_id, status) values (v_id, 'trial', 'trial');
  return v_id;
end;
$$;
revoke all on function public.create_tenant_for_user(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_tenant_for_user(uuid, text, text, text) to service_role;

-- 2) 운영자 작업 기록(삭제·초기화). 데이터 초기화로도 지워지지 않고, 서버(service_role)만 읽고 쓴다.
create table if not exists public.admin_audit (
  id          uuid primary key default gen_random_uuid(),
  admin_email text,
  action      text not null,
  target      text,
  detail      jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
alter table public.admin_audit enable row level security;
revoke all on public.admin_audit from anon, authenticated;
grant all on public.admin_audit to service_role;

-- ===== 20261122000001_bank_transfer.sql =====
-- 계좌이체(개인 계좌 직접 입금) 결제 지원
-- 주문에 입금자명·만료·확인 주체를 붙이고, 들어온 입금 알림을 기록한다(중복 처리 방지·추적용).

alter table public.payments
  add column if not exists depositor_name text,
  add column if not exists expires_at timestamptz,
  add column if not exists confirmed_by text,     -- 'auto:<거래번호>' | 'admin:<이메일>'
  add column if not exists deposit_tx_id text;    -- 이 주문을 확인한 입금 거래번호
create unique index if not exists payments_deposit_tx_unique on public.payments (deposit_tx_id) where deposit_tx_id is not null;

create table if not exists public.deposit_events (
  id             uuid primary key default gen_random_uuid(),
  tx_id          text not null unique,            -- 같은 입금 알림이 두 번 와도 한 번만 처리
  amount         integer not null check (amount > 0),
  depositor_name text not null,
  occurred_at    timestamptz,
  status         text not null check (status in ('matched', 'unmatched', 'ambiguous', 'resolved')),
  order_id       text,
  source         text not null default 'webhook',
  created_at     timestamptz not null default now()
);
create index if not exists deposit_events_status_idx on public.deposit_events (status, created_at desc);
alter table public.deposit_events enable row level security;
revoke all on public.deposit_events from anon, authenticated;
grant all on public.deposit_events to service_role;

-- ===== 20261123000001_trial_image_limit.sql =====
-- 무료 체험: 글 2편은 그대로, 이미지는 6장(한 글에 썸네일 + 그림형 소주제 1~2장이 들어가므로)
update public.plans set image_limit = 6 where id = 'trial';

-- ===== 20261124000001_profiles_phone_verification.sql =====
-- 가입 정보(이름·전화·아이디)와 휴대폰 인증번호. 전화번호·아이디는 중복될 수 없다(DB 제약이 최종 보증).
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  name       text not null,
  phone      text not null constraint profiles_phone_key unique,    -- 숫자만(01012345678)
  email      text not null,
  login_id   text not null constraint profiles_login_id_key unique, -- 소문자로 저장
  created_at timestamptz not null default now()
);

create table if not exists public.phone_verifications (
  phone       text primary key,
  code_hash   text not null,
  expires_at  timestamptz not null,
  sent_at     timestamptz not null default now(),
  attempts    int not null default 0,
  verified_at timestamptz
);

alter table public.profiles enable row level security;
alter table public.phone_verifications enable row level security;
revoke all on public.profiles, public.phone_verifications from anon, authenticated;
grant all on public.profiles, public.phone_verifications to service_role;

-- 인증번호 확인: 시도 횟수 증가와 비교를 한 번에(동시에 여러 번 찍어 보는 것을 막는다). 5회까지, 만료 전까지만.
create or replace function public.verify_phone(p_phone text, p_hash text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_hash text;
begin
  update phone_verifications set attempts = attempts + 1
   where phone = p_phone and verified_at is null and attempts < 5 and expires_at > now()
   returning code_hash into v_hash;
  if v_hash is null or v_hash <> p_hash then return false; end if;
  update phone_verifications set verified_at = now() where phone = p_phone;
  return true;
end;
$$;
revoke all on function public.verify_phone(text, text) from public, anon, authenticated;
grant execute on function public.verify_phone(text, text) to service_role;

-- ===== 20261124000002_generation_packs.sql =====
-- 요금제 → 생성권 묶음: 5개 4,900원 / 10개 8,900원 / 30개 19,900원(구매 후 1년 유효).
-- 생성권은 쌓인다: 새로 사도 남은 생성권(체험 포함)이 사라지지 않는다. 글 1개당 이미지 3장(글당 이미지는 썸네일 포함 2~5장, 평균 3장 기준).
update public.plans set active = false where id in ('basic', 'pro');

insert into public.plans (id, name, price, content_limit, image_limit, period_days, is_trial, features, active) values
  ('pack5',  '생성권 5개',  4900,  5,  15, 365, false, '{"summary": "블로그 글 5개 · 이미지 15장"}', true),
  ('pack10', '생성권 10개', 8900,  10, 30, 365, false, '{"summary": "블로그 글 10개 · 이미지 30장"}', true),
  ('pack30', '생성권 30개', 19900, 30, 90, 365, false, '{"summary": "블로그 글 30개 · 이미지 90장"}', true)
on conflict (id) do update set name = excluded.name, price = excluded.price, content_limit = excluded.content_limit,
  image_limit = excluded.image_limit, period_days = excluded.period_days, features = excluded.features, active = true;

-- 결제 확인: 기존 생성권(체험 포함)을 취소하지 않고 새 묶음을 더한다.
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
    return v_sub; -- 같은 주문을 두 번 승인해도 한 번만 반영
  end if;
  if v_pay.status <> 'pending' then raise exception 'order not payable'; end if;

  select coalesce(period_days, 365) into v_days from plans where id = v_pay.plan_id;
  update payments set status = 'paid', payment_key = p_payment_key, verified_at = now(), raw = coalesce(p_raw, '{}') where id = v_pay.id;
  insert into subscriptions (tenant_id, plan_id, status, started_at, expires_at)
    values (v_pay.tenant_id, v_pay.plan_id, 'active', now(), now() + make_interval(days => v_days))
    returning id into v_sub;
  update tenants set subscription_status = 'active' where id = v_pay.tenant_id;
  return v_sub;
end;
$$;
revoke all on function public.activate_subscription(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.activate_subscription(text, text, jsonb) to service_role;

-- 사용 차감: 유효한 생성권(체험 + 구매 묶음)의 한도를 모두 더하고, 그중 가장 이른 시작 이후 사용량과 비교한다.
-- shortcut: 오래된 묶음이 먼저 만료되면 그 묶음에서 쓴 양도 계속 합산된다(1년 안에는 해당 없음). 만료가 잦아지면 묶음별 차감 장부로 바꾼다.
create or replace function public.consume_usage(
  p_tenant uuid, p_user uuid, p_type text, p_qty integer, p_project uuid, p_key text
) returns table (allowed boolean, used integer, usage_limit integer)
language plpgsql security definer set search_path = public as $$
declare
  v_limit integer;
  v_unlimited boolean;
  v_used  integer;
  v_since timestamptz;
begin
  perform 1 from tenants where id = p_tenant for update;

  if exists (select 1 from usage_ledger where tenant_id = p_tenant and usage_type = p_type and idempotency_key = p_key) then
    select coalesce(sum(quantity), 0) into v_used from usage_ledger where tenant_id = p_tenant and usage_type = p_type;
    return query select true, v_used, null::integer;
    return;
  end if;

  select sum(case when p_type = 'content' then pl.content_limit else pl.image_limit end),
         bool_or((case when p_type = 'content' then pl.content_limit else pl.image_limit end) is null),
         min(s.started_at)
    into v_limit, v_unlimited, v_since
  from subscriptions s join plans pl on pl.id = s.plan_id
  where s.tenant_id = p_tenant and s.status in ('trial', 'active')
    and (s.expires_at is null or s.expires_at > now());

  if v_since is null then
    return query select false, 0, 0;
    return;
  end if;
  if v_unlimited then v_limit := null; end if;

  select coalesce(sum(quantity), 0) into v_used from usage_ledger
    where tenant_id = p_tenant and usage_type = p_type and created_at >= v_since;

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

-- ===== 20261125000001_rate_limits.sql =====
-- 호출 횟수 제한: 키(예: login:ip:1.2.3.4, refine:user:<uuid>)마다 정해진 시간 창 안의 호출 수를 센다.
create table if not exists public.rate_limits (
  key          text primary key,
  window_start timestamptz not null default now(),
  hits         integer not null default 0
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;
grant all on public.rate_limits to service_role;

-- 한 번 호출할 때마다 1을 더하고, 시간 창 안에서 p_max 이하면 true
create or replace function public.hit_rate_limit(p_key text, p_window integer, p_max integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_hits integer;
begin
  insert into rate_limits as r (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window) then now() else r.window_start end
  returning hits into v_hits;
  -- 가끔 오래된 기록 정리
  if random() < 0.01 then delete from rate_limits where window_start < now() - interval '2 days'; end if;
  return v_hits <= p_max;
end;
$$;
revoke all on function public.hit_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(text, integer, integer) to service_role;

-- ===== 20261126000001_tighten_tenant_writes.sql =====
-- 1) tenants: 로그인 사용자는 학원 정보 컬럼만 고칠 수 있다(구독 상태 등은 서버·DB 함수만).
revoke update on public.tenants from authenticated;
grant update (name, academy_type, academy_type_custom, branch_name, onboarded_at, onboarding_step) on public.tenants to authenticated;

-- 2) 학원 설정·출처: 쓰기는 학원 관리자(owner/admin)만. 편집자는 읽기만(예약 링크 등을 바꿔 관리자를 노리는 것 방지).
do $$
declare t text;
begin
  foreach t in array array['tenant_brands', 'tenant_content_settings', 'tenant_sources'] loop
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('create policy %1$s_insert on public.%1$s for insert with check (public.is_tenant_admin(tenant_id))', t);
    execute format('create policy %1$s_update on public.%1$s for update using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id))', t);
  end loop;
end $$;

-- ===== 20261127000001_grade_levels.sql =====
-- 학원이 가르치는 학년, 학원 유형 복수 선택
alter table public.tenant_content_settings add column if not exists grade_levels text[] not null default '{}';
alter table public.tenant_content_settings add column if not exists academy_types text[] not null default '{}';

-- ===== 20261128000001_one_month_free_trial.sql =====
-- 한 달 무료체험: 체험 요금제를 30일짜리로 바꾸고, 신규 학원은 만들 때부터 30일 뒤 만료로 시작한다.
-- 운영 계정(platform_admins)은 제외한다: 만료 없이 그대로 둔다.
update public.plans
   set name = '한 달 무료체험', period_days = 30,
       features = features || '{"summary": "가입 후 한 달 무료체험"}'
 where id = 'trial';

create or replace function public.create_tenant_for_user(p_user uuid, p_name text, p_type text, p_branch text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('create_tenant:' || p_user::text));
  select tenant_id into v_id from tenant_members where user_id = p_user order by created_at limit 1;
  if v_id is not null then return v_id; end if;
  insert into tenants (name, academy_type, branch_name) values (p_name, p_type, nullif(trim(p_branch), '')) returning id into v_id;
  insert into tenant_members (tenant_id, user_id, role) values (v_id, p_user, 'owner');
  insert into tenant_brands (tenant_id) values (v_id);
  insert into tenant_content_settings (tenant_id) values (v_id);
  insert into subscriptions (tenant_id, plan_id, status, expires_at)
    values (v_id, 'trial', 'trial',
            case when exists (select 1 from platform_admins where user_id = p_user) then null
                 else now() + make_interval(days => coalesce((select period_days from plans where id = 'trial'), 30)) end);
  return v_id;
end;
$$;
revoke all on function public.create_tenant_for_user(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_tenant_for_user(uuid, text, text, text) to service_role;

-- 이미 있는 계정: 만료일이 없는 체험 구독에 오늘부터 30일을 준다(운영 계정 소속 학원 제외).
update public.subscriptions s
   set expires_at = now() + interval '30 days'
 where s.status = 'trial' and s.plan_id = 'trial' and s.expires_at is null
   and not exists (select 1 from tenant_members m join platform_admins a on a.user_id = m.user_id where m.tenant_id = s.tenant_id);

-- ===== 20261128000002_trial_limit.sql =====
-- 한 달 무료체험 한도: 글 20편 · 이미지 50장
update public.plans set content_limit = 20, image_limit = 50 where id = 'trial';

-- ===== 20261128000003_multi_tenant_account.sql =====
-- 한 계정이 학원을 여러 개 가진다. 무료체험·생성권은 계정 단위로 묶어 그 계정의 학원들이 나눠 쓴다.
-- 계정 = 학원의 owner. 체험은 계정의 첫 학원을 만들 때 한 번만 준다.

drop index if exists public.tenant_members_one_per_user;

-- 같은 계정(owner)이 가진 학원 전부. owner 가 없는 학원은 자기 자신만.
create or replace function public.account_tenants(p_tenant uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select array_agg(distinct m2.tenant_id order by m2.tenant_id)
       from tenant_members m1 join tenant_members m2 on m2.user_id = m1.user_id and m2.role = 'owner'
      where m1.tenant_id = p_tenant and m1.role = 'owner'),
    array[p_tenant]);
$$;
revoke all on function public.account_tenants(uuid) from public, anon, authenticated;
grant execute on function public.account_tenants(uuid) to service_role;

create or replace function public.create_tenant_for_user(p_user uuid, p_name text, p_type text, p_branch text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_first boolean;
begin
  perform pg_advisory_xact_lock(hashtext('create_tenant:' || p_user::text));
  v_first := not exists (select 1 from tenant_members where user_id = p_user);
  begin
    insert into tenants (name, academy_type, branch_name) values (p_name, p_type, nullif(trim(p_branch), '')) returning id into v_id;
  exception when unique_violation then
    -- 같은 요청을 두 번 보낸 경우: 이미 이 계정의 학원이면 그 학원을 돌려준다
    select t.id into v_id from tenants t join tenant_members m on m.tenant_id = t.id and m.user_id = p_user
     where t.name_key = lower(regexp_replace(p_name, '\s', '', 'g')) || '|' || lower(regexp_replace(coalesce(nullif(trim(p_branch), ''), ''), '\s', '', 'g'));
    if v_id is not null then return v_id; end if;
    raise;
  end;
  insert into tenant_members (tenant_id, user_id, role) values (v_id, p_user, 'owner');
  insert into tenant_brands (tenant_id) values (v_id);
  insert into tenant_content_settings (tenant_id) values (v_id);
  if v_first then
    insert into subscriptions (tenant_id, plan_id, status, expires_at)
      values (v_id, 'trial', 'trial',
              case when exists (select 1 from platform_admins where user_id = p_user) then null
                   else now() + make_interval(days => coalesce((select period_days from plans where id = 'trial'), 30)) end);
  end if;
  return v_id;
end;
$$;
revoke all on function public.create_tenant_for_user(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.create_tenant_for_user(uuid, text, text, text) to service_role;

-- 사용 차감: 계정의 모든 학원에 걸린 유효한 체험·생성권 한도를 더하고, 계정 전체 사용량과 비교한다.
create or replace function public.consume_usage(
  p_tenant uuid, p_user uuid, p_type text, p_qty integer, p_project uuid, p_key text
) returns table (allowed boolean, used integer, usage_limit integer)
language plpgsql security definer set search_path = public as $$
declare
  v_tenants uuid[] := account_tenants(p_tenant);
  v_limit integer;
  v_unlimited boolean;
  v_used integer;
  v_since timestamptz;
begin
  perform 1 from tenants where id = any(v_tenants) order by id for update;  -- 계정 단위 잠금(id 순서라 교착 없음)

  if exists (select 1 from usage_ledger where tenant_id = p_tenant and usage_type = p_type and idempotency_key = p_key) then
    select coalesce(sum(quantity), 0) into v_used from usage_ledger where tenant_id = any(v_tenants) and usage_type = p_type;
    return query select true, v_used, null::integer;
    return;
  end if;

  select sum(case when p_type = 'content' then pl.content_limit else pl.image_limit end),
         bool_or((case when p_type = 'content' then pl.content_limit else pl.image_limit end) is null),
         min(s.started_at)
    into v_limit, v_unlimited, v_since
  from subscriptions s join plans pl on pl.id = s.plan_id
  where s.tenant_id = any(v_tenants) and s.status in ('trial', 'active')
    and (s.expires_at is null or s.expires_at > now());

  if v_since is null then
    return query select false, 0, 0;
    return;
  end if;
  if v_unlimited then v_limit := null; end if;

  select coalesce(sum(quantity), 0) into v_used from usage_ledger
    where tenant_id = any(v_tenants) and usage_type = p_type and created_at >= v_since;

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

-- ===== 20261128000004_signup_email_only.sql =====
-- 가입은 아이디·이메일·비밀번호만 받는다(전화번호 인증 제거). 구글 로그인 계정은 profiles 행이 없다.
alter table public.profiles alter column name drop not null, alter column phone drop not null;

-- ===== 20261201000001_tuktak_curriculum_school_exam.sql =====
-- 뚝딱이 MVP: 국가 교육과정 · 학교 · 시험 자료 · 학원 커리큘럼 · 콘텐츠 기획 · AI 호출 로그 · 이미지 에셋
-- 계획: docs/TUKTAK_MVP_PLAN.md 3장. 기존 테이블은 projects 에 nullable 컬럼 2개만 추가한다(삭제·변경 없음).
-- 롤백: 아래 신규 테이블 drop + projects 의 content_plan_id, generation_meta drop.
-- 쓰기 원칙: 공용 기준 데이터(교육과정·학교·주제·에셋)는 서버(service_role)만 쓴다. 관리자 화면은 requireAdmin 뒤 service_role 로 쓴다.

-- ───────────────────────── 국가 교육과정 ─────────────────────────

create table public.curriculum_versions (
  id            uuid primary key default gen_random_uuid(),
  code          text not null,                     -- 'KR-2022'
  name          text not null,                     -- '2022 개정 교육과정'
  revision_year smallint not null,
  notice_no     text,                              -- '교육부 고시 제2022-33호'
  effective_from date,                             -- 학년별 실제 적용일은 curriculum_subject_grades
  effective_to   date,
  source_url    text not null,
  collected_at  timestamptz not null,
  data_version  integer not null default 1,        -- 같은 개정을 다시 수집하면 새 행(기존 행 보존)
  status        text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  created_at    timestamptz not null default now(),
  unique (code, data_version)
);

create table public.curriculum_subjects (
  id                    uuid primary key default gen_random_uuid(),
  curriculum_version_id uuid not null references public.curriculum_versions(id) on delete restrict,
  school_level          text not null check (school_level in ('elementary', 'middle', 'high')),
  grade_from            smallint not null,         -- 공식 학년군(초3~4, 초5~6, 중1~3)
  grade_to              smallint not null,
  subject_name          text not null,             -- '영어'
  source_url            text not null,
  source_title          text,                      -- '[별책 14] 영어과 교육과정'
  unique (curriculum_version_id, school_level, grade_from, subject_name),
  check (grade_from <= grade_to)
);

-- 학년별 실제 적용 시기(예: 2022 개정 중3 = 2027-03-01)
create table public.curriculum_subject_grades (
  subject_id     uuid not null references public.curriculum_subjects(id) on delete cascade,
  grade          smallint not null,
  effective_from date not null,
  effective_to   date,
  source_url     text not null,
  primary key (subject_id, grade)
);

create table public.curriculum_units (
  id          uuid primary key default gen_random_uuid(),
  subject_id  uuid not null references public.curriculum_subjects(id) on delete cascade,
  domain      text not null,                       -- 영역(예: 이해, 표현)
  unit_name   text not null,                       -- 영역 안의 내용 묶음
  description text,
  sort        smallint not null default 0,
  unique (subject_id, domain, unit_name)
);

create table public.achievement_standards (
  id                   uuid primary key default gen_random_uuid(),
  unit_id              uuid not null references public.curriculum_units(id) on delete cascade,
  standard_code        text not null,              -- '[6영01-01]'
  original_text        text not null,              -- 공식 원문(수정 불가)
  official_commentary  text,                       -- 성취기준 해설 원문(수정 불가)
  ai_explanation       text,                       -- AI 가 만든 쉬운 설명(원문과 구분)
  ai_explanation_model text,
  source_url           text not null,
  source_page          smallint,
  sort                 smallint not null default 0,
  unique (unit_id, standard_code)
);
create index achievement_standards_code_idx on public.achievement_standards (standard_code);

-- 공식 원문은 고치지 않는다. 수집 오류는 새 data_version 으로 다시 넣는다.
create or replace function public.keep_official_text() returns trigger language plpgsql as $$
begin
  if new.standard_code is distinct from old.standard_code
     or new.original_text is distinct from old.original_text
     or new.official_commentary is distinct from old.official_commentary
     or new.source_url is distinct from old.source_url then
    raise exception '공식 원문은 수정할 수 없습니다. 새 데이터 버전으로 등록하세요.';
  end if;
  return new;
end $$;
create trigger achievement_standards_keep_official
  before update on public.achievement_standards
  for each row execute function public.keep_official_text();

create table public.learning_elements (
  id           uuid primary key default gen_random_uuid(),
  subject_id   uuid not null references public.curriculum_subjects(id) on delete cascade,
  unit_id      uuid references public.curriculum_units(id) on delete cascade,
  element_type text not null check (element_type in ('vocabulary', 'language_form', 'communicative_function', 'term', 'content')),
  element_name text not null,
  description  text,                               -- 예: 초등 권장 어휘
  is_official  boolean not null default true,
  source_url   text,
  source_page  smallint
);
create index learning_elements_subject_idx on public.learning_elements (subject_id, element_type);

create table public.evaluation_guides (
  id          uuid primary key default gen_random_uuid(),
  subject_id  uuid not null references public.curriculum_subjects(id) on delete cascade,
  unit_id     uuid references public.curriculum_units(id) on delete cascade,
  domain      text,
  kind        text not null check (kind in ('consideration', 'evaluation', 'teaching')), -- 적용 시 고려 사항 / 평가 / 교수·학습
  content     text not null,
  is_official boolean not null default true,
  source_url  text not null,
  source_page smallint
);
create index evaluation_guides_subject_idx on public.evaluation_guides (subject_id, domain);

-- ───────────────────────── 학교 ─────────────────────────

create table public.schools (
  id              uuid primary key default gen_random_uuid(),
  neis_code       text unique,                     -- SD_SCHUL_CODE
  edu_office_code text,                            -- ATPT_OFCDC_SC_CODE
  name            text not null,
  school_type     text not null check (school_type in ('elementary', 'middle', 'high')),
  region_sido     text,
  region_sigungu  text,                            -- 성동구
  region_dong     text,                            -- 행당동
  address         text,
  official_url    text,
  is_active       boolean not null default true,
  source_url      text,
  collected_at    timestamptz not null default now()
);
create index schools_region_idx on public.schools (region_sigungu, school_type);

create table public.school_events (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  academic_year smallint not null,
  grade         smallint,                          -- null = 전 학년
  semester      smallint check (semester in (1, 2)),
  event_type    text not null check (event_type in ('midterm', 'final', 'semester_start', 'vacation_start', 'vacation_end', 'other')),
  title         text not null,                     -- 원문 행사명
  start_date    date not null,
  end_date      date,
  source_type   text not null check (source_type in ('neis', 'homepage', 'academy', 'admin')),
  source_url    text,
  collected_at  timestamptz not null default now(),
  verified_at   timestamptz,
  unique (school_id, start_date, title)
);
create index school_events_school_date_idx on public.school_events (school_id, start_date);

-- ───────────────────────── 시험 자료 · 분석 ─────────────────────────

create table public.exam_materials (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete restrict,
  tenant_id      uuid references public.tenants(id) on delete cascade, -- 학원이 제공한 자료
  academic_year  smallint not null,
  grade          smallint not null,
  semester       smallint check (semester in (1, 2)),
  exam_type      text not null check (exam_type in ('midterm', 'final', 'performance', 'other')),
  subject        text not null default '영어',
  textbook       text,
  publisher      text,
  exam_scope     text,                             -- 시험 범위(단원·본문 등)
  source_type    text not null check (source_type in ('academy_upload', 'school_homepage', 'parent_notice', 'admin')),
  source_url     text,
  storage_path   text,                             -- 원본 파일(Storage, tenant_id/ 아래). 메타데이터와 분리
  rights_status  text not null default 'unknown' check (rights_status in ('confirmed', 'academy_provided', 'unknown', 'restricted')),
  visibility     text not null default 'TENANT_PRIVATE' check (visibility in ('PUBLIC', 'TENANT_PRIVATE', 'INTERNAL_ONLY')),
  retention_until date,                            -- 원본 보관 기한
  verified_at    timestamptz,
  verified_by    uuid references auth.users(id) on delete set null,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  -- 학원 전용 자료는 학원이 있어야 하고, 공개는 이용 권한이 확인된 자료만
  check (visibility <> 'TENANT_PRIVATE' or tenant_id is not null),
  check (visibility <> 'PUBLIC' or rights_status = 'confirmed')
);
create index exam_materials_school_idx on public.exam_materials (school_id, academic_year, grade);
create index exam_materials_tenant_idx on public.exam_materials (tenant_id);

create table public.exam_questions (
  id                  uuid primary key default gen_random_uuid(),
  exam_material_id    uuid not null references public.exam_materials(id) on delete cascade,
  question_number     smallint not null,
  answer_format       text check (answer_format in ('multiple_choice', 'written', 'short_answer')),
  categories          text[] not null default '{}' check (categories <@ array['grammar', 'vocabulary', 'reading', 'dialogue', 'writing', 'listening']),
  difficulty          text check (difficulty in ('easy', 'medium', 'hard')),
  grammar_tags        text[] not null default '{}',
  vocabulary_tags     text[] not null default '{}',
  reading_tags        text[] not null default '{}',
  related_standard_id uuid references public.achievement_standards(id) on delete set null,
  evidence            text not null default 'inferred' check (evidence in ('observed', 'inferred')), -- 자료에서 확인 / AI 추론
  analysis_status     text not null default 'pending' check (analysis_status in ('pending', 'ai_tagged', 'verified')),
  unique (exam_material_id, question_number)
);

create table public.exam_analysis_runs (
  id               uuid primary key default gen_random_uuid(),
  exam_material_id uuid not null references public.exam_materials(id) on delete cascade,
  model_name       text,                           -- 사람이 직접 입력한 분석이면 null
  analysis_version text not null,
  status           text not null default 'running' check (status in ('running', 'done', 'failed')),
  created_at       timestamptz not null default now()
);

create table public.exam_analysis_results (
  id                      uuid primary key default gen_random_uuid(),
  exam_analysis_run_id    uuid not null references public.exam_analysis_runs(id) on delete cascade,
  total_question_count    smallint,
  multiple_choice_ratio   numeric(5, 2),
  written_question_ratio  numeric(5, 2),
  grammar_ratio           numeric(5, 2),
  vocabulary_ratio        numeric(5, 2),
  reading_ratio           numeric(5, 2),
  difficulty_distribution jsonb not null default '{}',
  textbook_units          text[] not null default '{}',
  recurring_patterns      jsonb not null default '[]', -- [{ "pattern": "...", "evidence": "observed|inferred", "questions": [3, 7] }]
  analysis_summary        text,
  evidence_status         text not null default 'UNVERIFIED' check (evidence_status in ('VERIFIED', 'PARTIAL', 'UNVERIFIED')),
  verified_by             uuid references auth.users(id) on delete set null,
  verified_at             timestamptz,
  created_at              timestamptz not null default now()
);

-- 시험 자료 열람 가능 여부: 공개 자료, 자기 학원 자료, 운영자
create or replace function public.exam_material_visible(m uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from exam_materials e
    where e.id = m
      and (e.visibility = 'PUBLIC'
           or (e.visibility = 'TENANT_PRIVATE' and is_member(e.tenant_id))
           or is_platform_admin()));
$$;

-- ───────────────────────── 학원 커리큘럼 ─────────────────────────

create table public.academy_programs (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  program_name text not null,
  category     text,                               -- 정규·특강·내신대비 등(학원 입력)
  school_level text check (school_level in ('elementary', 'middle')),
  grade_from   smallint,
  grade_to     smallint,
  description  text,
  strengths    text[] not null default '{}',
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);
create index academy_programs_tenant_idx on public.academy_programs (tenant_id);

create table public.academy_curricula (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  program_id      uuid references public.academy_programs(id) on delete set null,
  school_level    text not null check (school_level in ('elementary', 'middle')),
  grade           smallint not null,
  subject         text not null default '영어',
  program_name    text,
  textbook        text,                            -- 교재명(별도 교재 테이블은 MVP 범위 밖)
  publisher       text,
  learning_stage  text,
  lesson_goal     text,
  teaching_method text,
  description     text,
  created_at      timestamptz not null default now()
);
create index academy_curricula_tenant_idx on public.academy_curricula (tenant_id, school_level, grade);

create table public.academy_curriculum_standards (
  academy_curriculum_id uuid not null references public.academy_curricula(id) on delete cascade,
  standard_id           uuid not null references public.achievement_standards(id) on delete cascade,
  primary key (academy_curriculum_id, standard_id)
);

create table public.academy_school_targets (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  school_id    uuid not null references public.schools(id) on delete cascade,
  target_grade smallint,                           -- null = 전 학년
  priority     smallint not null default 1,
  unique nulls not distinct (tenant_id, school_id, target_grade)
);

-- ───────────────────────── 콘텐츠 기획 ─────────────────────────

create table public.content_topics (
  id                    uuid primary key default gen_random_uuid(),
  title                 text not null,
  school_level          text not null check (school_level in ('elementary', 'middle', 'both')),
  grade_from            smallint not null,
  grade_to              smallint not null,
  subject               text not null default '영어',
  content_type          text not null check (content_type in (
    'education_info', 'school_exam', 'learning_strategy', 'curriculum_intro', 'parent_guide', 'recruitment')),
  parent_concerns       text[] not null default '{}',
  marketing_goal        text not null,
  recommended_structure text[] not null default '{}',
  recommended_months    smallint[] not null default '{}', -- 1~12
  timing                text check (timing in ('before_exam', 'after_exam', 'vacation', 'new_semester', 'any')),
  requires_school_data  boolean not null default false,   -- 학교 시험 데이터가 있어야 추천
  is_active             boolean not null default true,
  created_at            timestamptz not null default now()
);

create table public.content_topic_standards (
  topic_id    uuid not null references public.content_topics(id) on delete cascade,
  standard_id uuid not null references public.achievement_standards(id) on delete cascade,
  primary key (topic_id, standard_id)
);

create table public.content_plans (
  id                      uuid primary key default gen_random_uuid(),
  tenant_id               uuid not null references public.tenants(id) on delete cascade,
  topic_id                uuid references public.content_topics(id) on delete set null,
  school_id               uuid references public.schools(id) on delete set null,
  exam_analysis_result_id uuid references public.exam_analysis_results(id) on delete set null,
  content_type            text not null,
  target_audience         text,
  marketing_goal          text,
  planning_reason         text,                    -- 코드가 DB 값으로 조립한 추천 이유
  evidence_summary        text,
  score                   numeric(5, 2),
  score_parts             jsonb not null default '{}', -- { "S": 0~100, "C":.., "T":.., "P":.., "M":.. }
  recommended_title       text,
  recommended_keywords    text[] not null default '{}',
  content_outline         jsonb,                   -- 사용자가 확인·수정하는 기획안
  evidence_status         text not null default 'UNVERIFIED' check (evidence_status in ('VERIFIED', 'PARTIAL', 'UNVERIFIED')),
  status                  text not null default 'draft' check (status in ('draft', 'approved', 'used', 'discarded')),
  project_id              uuid references public.projects(id) on delete set null,
  created_by              uuid references auth.users(id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
create index content_plans_tenant_idx on public.content_plans (tenant_id, created_at desc);

-- 기획안 하나가 여러 근거(성취기준·시험 분석·학사일정·학원 커리큘럼)와 연결된다. ref_id 는 kind 의 테이블 id.
create table public.content_plan_evidence (
  content_plan_id uuid not null references public.content_plans(id) on delete cascade,
  kind            text not null check (kind in ('standard', 'exam_result', 'school_event', 'academy_curriculum', 'academy_program')),
  ref_id          uuid not null,
  primary key (content_plan_id, kind, ref_id)
);

alter table public.projects
  add column if not exists content_plan_id uuid references public.content_plans(id) on delete set null,
  add column if not exists generation_meta jsonb not null default '{}'; -- 사용한 근거 id·모델·토큰 합계

-- ───────────────────────── AI 호출 로그 ─────────────────────────

create table public.ai_call_logs (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid references public.tenants(id) on delete cascade,
  user_id             uuid references auth.users(id) on delete set null,
  project_id          uuid references public.projects(id) on delete set null,
  content_plan_id     uuid references public.content_plans(id) on delete set null,
  request_type        text not null,              -- plan | draft | polish | image_copy | exam_analysis | asset_tagging ...
  model_name          text not null,
  input_tokens        integer not null default 0,
  output_tokens       integer not null default 0,
  cache_read_tokens   integer not null default 0,
  cache_write_tokens  integer not null default 0,
  total_tokens        integer generated always as (input_tokens + output_tokens + cache_read_tokens + cache_write_tokens) stored,
  web_search_requests integer not null default 0,
  estimated_cost_usd  numeric(12, 6),
  latency_ms          integer,
  status              text not null default 'ok' check (status in ('ok', 'error')),
  created_at          timestamptz not null default now()
);
create index ai_call_logs_tenant_time_idx on public.ai_call_logs (tenant_id, created_at desc);
create index ai_call_logs_project_idx on public.ai_call_logs (project_id);

-- ───────────────────────── 이미지 에셋 인덱스 ─────────────────────────

create table public.asset_images (
  id             uuid primary key default gen_random_uuid(),
  sha256         text not null unique,             -- 같은 내용은 한 번만 분석
  file_path      text not null,
  filename       text not null,
  width          integer,
  height         integer,
  format         text,
  bytes          integer,
  category       text,
  subjects       text[] not null default '{}',
  mood           text,
  usages         text[] not null default '{}',
  tags           text[] not null default '{}',
  is_usable      boolean,                          -- null = 아직 분석 안 함
  license_status text not null default 'unknown' check (license_status in ('unknown', 'confirmed', 'restricted')),
  analyzed_by    text,
  analyzed_at    timestamptz,
  created_at     timestamptz not null default now()
);
create index asset_images_tags_idx on public.asset_images using gin (tags);

-- ───────────────────────── 권한 · RLS ─────────────────────────

do $$
declare t text;
begin
  foreach t in array array[
    'curriculum_versions', 'curriculum_subjects', 'curriculum_subject_grades', 'curriculum_units',
    'achievement_standards', 'learning_elements', 'evaluation_guides', 'schools', 'school_events',
    'exam_materials', 'exam_questions', 'exam_analysis_runs', 'exam_analysis_results',
    'academy_programs', 'academy_curricula', 'academy_curriculum_standards', 'academy_school_targets',
    'content_topics', 'content_topic_standards', 'content_plans', 'content_plan_evidence',
    'ai_call_logs', 'asset_images'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;

  -- 공용 기준 데이터: 로그인 사용자 읽기 전용
  foreach t in array array[
    'curriculum_versions', 'curriculum_subjects', 'curriculum_subject_grades', 'curriculum_units',
    'achievement_standards', 'learning_elements', 'evaluation_guides', 'schools', 'school_events',
    'content_topics', 'content_topic_standards'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using (true)', t);
  end loop;

  -- 학원 데이터: 소속 학원만 읽고, 학원 관리자만 쓴다(학원 설정과 같은 기준)
  foreach t in array array['academy_programs', 'academy_curricula', 'academy_school_targets'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %1$s_select on public.%1$I for select using (public.is_member(tenant_id))', t);
    execute format('create policy %1$s_insert on public.%1$I for insert with check (public.is_tenant_admin(tenant_id))', t);
    execute format('create policy %1$s_update on public.%1$I for update using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id))', t);
    execute format('create policy %1$s_delete on public.%1$I for delete using (public.is_tenant_admin(tenant_id))', t);
  end loop;
end $$;

grant select, insert, delete on public.academy_curriculum_standards to authenticated;
create policy academy_curriculum_standards_select on public.academy_curriculum_standards for select
  using (exists (select 1 from academy_curricula c where c.id = academy_curriculum_id and public.is_member(c.tenant_id)));
create policy academy_curriculum_standards_insert on public.academy_curriculum_standards for insert
  with check (exists (select 1 from academy_curricula c where c.id = academy_curriculum_id and public.is_tenant_admin(c.tenant_id)));
create policy academy_curriculum_standards_delete on public.academy_curriculum_standards for delete
  using (exists (select 1 from academy_curricula c where c.id = academy_curriculum_id and public.is_tenant_admin(c.tenant_id)));

-- 시험 자료: 학원은 자기 학원 전용 자료만 등록·수정한다. 공개 전환·검증은 운영자(service_role)만.
grant select, insert, update, delete on public.exam_materials to authenticated;
revoke update on public.exam_materials from authenticated;
grant update (school_id, academic_year, grade, semester, exam_type, textbook, publisher, exam_scope,
              source_type, source_url, storage_path, retention_until) on public.exam_materials to authenticated;
create policy exam_materials_select on public.exam_materials for select using (public.exam_material_visible(id));
create policy exam_materials_insert on public.exam_materials for insert
  with check (visibility = 'TENANT_PRIVATE' and rights_status in ('academy_provided', 'unknown')
              and verified_at is null and public.is_tenant_admin(tenant_id));
create policy exam_materials_update on public.exam_materials for update
  using (visibility = 'TENANT_PRIVATE' and public.is_tenant_admin(tenant_id))
  with check (visibility = 'TENANT_PRIVATE' and public.is_tenant_admin(tenant_id));
create policy exam_materials_delete on public.exam_materials for delete
  using (visibility = 'TENANT_PRIVATE' and public.is_tenant_admin(tenant_id));

-- 문항·분석은 서버가 쓰고, 열람은 원본 자료를 볼 수 있는 사람만
grant select on public.exam_questions, public.exam_analysis_runs to authenticated;
grant select on public.exam_analysis_results to authenticated;
create policy exam_questions_select on public.exam_questions for select using (public.exam_material_visible(exam_material_id));
create policy exam_analysis_runs_select on public.exam_analysis_runs for select using (public.exam_material_visible(exam_material_id));
create policy exam_analysis_results_select on public.exam_analysis_results for select
  using (exists (select 1 from exam_analysis_runs r where r.id = exam_analysis_run_id and public.exam_material_visible(r.exam_material_id)));

-- 기획안: 프로젝트와 같은 기준(소속 학원 읽기·쓰기, 삭제는 관리자)
grant select, insert, update, delete on public.content_plans to authenticated;
create policy content_plans_select on public.content_plans for select using (public.is_member(tenant_id));
create policy content_plans_insert on public.content_plans for insert with check (public.is_member(tenant_id));
create policy content_plans_update on public.content_plans for update using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
create policy content_plans_delete on public.content_plans for delete using (public.is_tenant_admin(tenant_id));

grant select, insert, delete on public.content_plan_evidence to authenticated;
create policy content_plan_evidence_select on public.content_plan_evidence for select
  using (exists (select 1 from content_plans p where p.id = content_plan_id and public.is_member(p.tenant_id)));
create policy content_plan_evidence_insert on public.content_plan_evidence for insert
  with check (exists (select 1 from content_plans p where p.id = content_plan_id and public.is_member(p.tenant_id)));
create policy content_plan_evidence_delete on public.content_plan_evidence for delete
  using (exists (select 1 from content_plans p where p.id = content_plan_id and public.is_member(p.tenant_id)));

-- AI 호출 로그: 서버만 기록, 학원은 자기 기록 조회
grant select on public.ai_call_logs to authenticated;
create policy ai_call_logs_select on public.ai_call_logs for select
  using (public.is_member(tenant_id) or public.is_platform_admin());

-- 이미지 에셋: 라이선스 확인 + 사용 가능 판정된 것만 학원에 보인다
grant select on public.asset_images to authenticated;
create policy asset_images_select on public.asset_images for select
  using ((license_status = 'confirmed' and is_usable) or public.is_platform_admin());

grant execute on function public.exam_material_visible(uuid) to authenticated, service_role;

-- ===== 20261201000002_school_events_per_grade.sql =====
-- 같은 날 같은 행사가 학년마다 따로 있을 수 있다(예: 중1 자유학기는 지필평가 없음). 학년까지 넣어 중복을 막는다.
alter table public.school_events drop constraint if exists school_events_school_id_start_date_title_key;
alter table public.school_events add constraint school_events_unique_per_grade
  unique nulls not distinct (school_id, start_date, title, grade);

-- ===== 20261201000003_school_events_listening_test.sql =====
-- 영어듣기평가(시·도 교육청 주관)는 영어 학원 콘텐츠의 핵심 시기라 따로 저장한다.
alter table public.school_events drop constraint if exists school_events_event_type_check;
alter table public.school_events add constraint school_events_event_type_check
  check (event_type in ('midterm', 'final', 'listening_test', 'semester_start', 'vacation_start', 'vacation_end', 'other'));

-- ===== 20261202000001_content_topics_events.sql =====
-- 주제가 어떤 학사일정(시험·영어듣기평가·방학·개학)에 맞춰 추천되는지. 시드 재실행을 위해 제목은 중복 금지.
alter table public.content_topics
  add column if not exists event_types text[] not null default '{}'
    check (event_types <@ array['midterm', 'final', 'listening_test', 'semester_start', 'vacation_start', 'vacation_end']),
  add column if not exists source_note text not null default '뚝딱 편집 기획 데이터(공식 자료 아님)';
alter table public.content_topics add constraint content_topics_title_key unique (title);

-- ===== 20261202000002_asset_images_meta.sql =====
-- 이미지 에셋 인덱스 보강: 투명 배경 여부(컷아웃은 배경색 위에 얹어 쓴다), 원본 위치, 내용 설명(비전 분석 결과).
alter table public.asset_images
  add column if not exists has_alpha boolean not null default false,
  add column if not exists source_path text,     -- 원본 파일(옮기거나 지우지 않음)
  add column if not exists description text;    -- 비전 분석 한 줄 설명(한국어)

-- ===== 20261202000003_card_templates.sql =====
-- 카드뉴스 템플릿(디자인 에셋 슬라이드). 이미지 레이어는 그대로 그리고, 글자 레이어는 글 내용으로 채운다.
-- 라이선스: 사용자가 배포 가능으로 확인(2026-12-02). 쓰기는 서버(service_role)만.
create table public.card_templates (
  id          text primary key,                 -- '<덱>/<슬라이드 번호>'
  deck        text not null,
  slide_no    smallint not null,
  size        smallint not null default 1080,
  layers      jsonb not null,                   -- [{z,type:'image',url,box} | {z,type:'text',box,px,color,bold,align,role}]
  text_count  smallint not null,
  preview_url text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.card_templates enable row level security;
grant select on public.card_templates to authenticated;
grant all on public.card_templates to service_role;
create policy card_templates_select on public.card_templates for select to authenticated using (is_active);

-- ===== 20261202000004_recommendation_events.sql =====
-- MVP 지표: 추천 주제를 본 횟수·고른 횟수(추천 선택률). 본문·개인정보는 기록하지 않는다.
alter table public.product_events drop constraint if exists product_events_event_type_check;
alter table public.product_events add constraint product_events_event_type_check check (event_type in (
  'signup_completed', 'onboarding_started', 'onboarding_completed',
  'content_generation_started', 'content_generation_completed', 'image_generation_completed',
  'content_edited', 'content_copied', 'image_downloaded', 'package_downloaded',
  'naver_write_opened', 'publish_confirmed', 'pricing_viewed', 'purchase_clicked',
  'checkout_started', 'payment_completed',
  'recommendation_viewed', 'recommendation_picked'));

-- ===== 20261202000005_curriculum_course.sql =====
-- 고등학교는 같은 학년에 과목이 여러 개다(공통영어1·2, 기본영어1·2, 선택과목). 과목명을 따로 두고 중복 기준에 넣는다.
-- 초·중은 course_name 이 null(학년군 = 과목).
alter table public.curriculum_subjects add column if not exists course_name text;
alter table public.curriculum_subjects drop constraint if exists curriculum_subjects_curriculum_version_id_school_level_grad_key;
alter table public.curriculum_subjects add constraint curriculum_subjects_unique_course
  unique nulls not distinct (curriculum_version_id, school_level, grade_from, subject_name, course_name);

-- ===== 20261202000006_high_school_events.sql =====
-- 고등학교 학사일정: 학력평가·모의평가(mock_exam), 대학수학능력시험(csat)
alter table public.school_events drop constraint if exists school_events_event_type_check;
alter table public.school_events add constraint school_events_event_type_check
  check (event_type in ('midterm', 'final', 'listening_test', 'mock_exam', 'csat', 'semester_start', 'vacation_start', 'vacation_end', 'other'));
alter table public.content_topics drop constraint if exists content_topics_event_types_check;
alter table public.content_topics add constraint content_topics_event_types_check
  check (event_types <@ array['midterm', 'final', 'listening_test', 'mock_exam', 'csat', 'semester_start', 'vacation_start', 'vacation_end']);

-- ===== 20261202000007_high_school_app.sql =====
-- 앱에서 고등학교 지원: 학원 프로그램·커리큘럼·주제에 'high', 고등은 학년보다 과목(공통영어1, 영어Ⅰ…)으로 묶는다
alter table public.academy_programs drop constraint if exists academy_programs_school_level_check;
alter table public.academy_programs add constraint academy_programs_school_level_check
  check (school_level in ('elementary', 'middle', 'high'));
alter table public.academy_curricula drop constraint if exists academy_curricula_school_level_check;
alter table public.academy_curricula add constraint academy_curricula_school_level_check
  check (school_level in ('elementary', 'middle', 'high'));
alter table public.content_topics drop constraint if exists content_topics_school_level_check;
alter table public.content_topics add constraint content_topics_school_level_check
  check (school_level in ('elementary', 'middle', 'high', 'both'));
alter table public.academy_curricula add column if not exists course_name text;

-- ===== 20261202000008_topic_titles_plain.sql =====
-- 추천 주제 제목에서 교육과정 용어·수치·가운뎃점을 빼고 학부모가 읽기 쉬운 말로 바꾼다(시드와 같은 제목)
update public.content_topics t set title = v.new from (values
  ('{학교} {학년}학년 영어 {시험} 이후, 다음 시험까지 오답 정리법', '{학교} {학년}학년 영어 {시험} 끝나고, 오답은 이렇게 정리해요'),
  ('{학교} 영어듣기평가, 연음·축약 소리 알아듣는 연습법', '{학교} 영어듣기평가, 빠른 말소리 알아듣는 연습법'),
  ('중학교 영어 서술형, 감점되는 문법 실수와 고쳐 쓰는 법', '중학교 영어 서술형, 문법 실수로 감점되지 않으려면'),
  ('중학교 영어 교과서 본문, 외우기 전에 먼저 확인할 것', '중학교 영어 교과서 본문, 무작정 외우기 전에'),
  ('중학교 영어 수행평가, 말하기·쓰기 준비하는 방법', '중학교 영어 수행평가, 말하기와 쓰기 준비하는 법'),
  ('파닉스 다음 단계, 초등 영어 읽기 습관 만드는 법', '파닉스 다음엔 뭘 할까, 초등 영어 읽기 습관 만들기'),
  ('초등 5·6학년 영어 쓰기, 한 문장에서 짧은 글로', '초등 고학년 영어 쓰기, 한 문장에서 짧은 글까지'),
  ('초등 영어 말하기 자신감, 집에서 도와주는 방법', '영어로 말하기 부끄러워하는 아이, 집에서 도와주는 법'),
  ('중학교에서 배우는 영어 문법, 교육과정 권장 언어 형식으로 보기', '중학교 영어 문법, 3년 동안 무엇을 배울까'),
  ('중학생 영어 어휘, 교육과정 기준 1,500단어로 점검하기', '중학생 영어 단어, 지금 얼마나 알고 있을까'),
  ('2027년부터 중3도 2022 개정 교육과정, 영어 수업에서 달라지는 점', '2027년부터 중3도 새 교육과정, 영어 수업은 어떻게 바뀔까'),
  ('초3 영어 첫 시작, 알파벳과 소리 익히는 순서', '초3 영어 첫걸음, 알파벳과 소리부터 차근차근'),
  ('초등 영어 단어, 교육과정 권장 어휘로 우리 아이 수준 점검', '초등 영어 단어, 우리 아이는 어느 정도 알고 있을까'),
  ('중1 시험 없는 학기, 영어 실력은 이렇게 점검하세요', '시험 없는 중1 학기, 영어 실력은 이렇게 확인해요'),
  ('예비 중1 겨울방학, 초등과 중등 영어가 달라지는 지점', '예비 중1 겨울방학, 초등과 중등 영어는 무엇이 다를까'),
  ('초등 영어, 학교 수업만으로 충분할까? 학년별 목표 확인하기', '초등 영어, 학교 수업만으로 충분할까요'),
  ('{학교} {학년}학년 영어 {시험} 대비, 고등 내신 지금부터 할 일', '{학교} {학년}학년 영어 {시험}, 고등 내신은 지금부터'),
  ('{학교} {학년}학년 영어 {시험} 이후, 고등 내신 오답 정리법', '{학교} {학년}학년 영어 {시험} 끝나고, 고등 내신 오답 정리'),
  ('{학교} {학년}학년 {시험}, 영어 시험 전에 점검할 것', '{학교} {학년}학년 {시험} 앞두고, 영어는 이것만 점검하세요'),
  ('{학교} {학년}학년 {시험} 이후, 영어 결과로 다음 공부 정하기', '{학교} {학년}학년 {시험} 결과로 다음 영어 공부 정하기'),
  ('고1 공통영어, 중학교 영어와 달라지는 독해 방식', '고1 영어, 중학교 때와 달라지는 독해'),
  ('고등 영어 서술형, 요약하기와 고쳐 쓰기로 준비하는 법', '고등 영어 서술형, 요약하고 고쳐 쓰며 준비하기'),
  ('고교학점제 영어 선택과목, 영어Ⅰ·영어Ⅱ부터 진로·융합 선택까지', '고교학점제, 영어 선택과목은 어떻게 고를까'),
  ('2025 고1부터 내신 5등급, 영어 공부에서 달라지는 것', '내신 5등급제, 고등 영어 공부는 무엇이 달라질까'),
  ('예비 고1 겨울방학, 중학 영어에서 고등 영어로 넘어가기', '예비 고1 겨울방학, 고등 영어 미리 준비하기')
) as v(old, new) where t.title = v.old;

-- ===== 20261202000009_curate_study_assets.sql =====
-- 공부와 관계없는 디자인 에셋을 숨긴다(삭제하지 않음: 되돌리려면 같은 조건으로 true 로 바꾸면 된다).
-- 2026-12-02 사용자 요청: 학원 블로그에 어울리는 공부 관련·한 톤(톤온톤) 템플릿과 그림만 남긴다.

-- 템플릿 라인: 공부·학교 관련이고 색이 한 톤으로 맞는 라인만. untitled-16 은 1~4장(하늘색)만 — 5장부터 빨강·크림으로 바뀐다.
update public.card_templates set is_active = false
 where not (deck in ('untitled-1', 'untitled-7', 'untitled-9', 'untitled-13', 'untitled-14', 'untitled-15') or (deck = 'untitled-16' and slide_no <= 4));

-- 에셋 그림: 캠핑·반려견·소방·봉사·사무·요리 등 공부와 관계없는 것 47개
update public.asset_images set is_usable = false where id in (
  '19a7e1e5-f598-4267-8c17-19ed5ee2bcbe', -- 노인 두 명과 자원봉사자가 둥근 탁자에서 퍼즐을 맞추는 모습
  '87354375-22cd-4d18-b08c-e86833282133', -- 초록 조끼 남녀, 휠체어 여성, 교복 차림 학생, 노란 옷 아이가 팔을 
  '8cac383d-6126-4cea-958a-d983e3665626', -- 교복 입은 학생과 초록 조끼 여성이 나무 벤치에 나란히 앉아 손을 잡고 
  '6ffbf619-c5d5-4965-86d5-966cc3ce1cb6', -- 보라색 매트리스와 짙은 남색 헤드보드가 있는 침대 그림
  '4eee8987-2533-4632-91aa-1e8156a8966a', -- 밤하늘 초승달과 별, 창밖 도시 건물 실루엣이 보이는 창문 그림
  '352d3c78-a03e-4714-afce-cb99058cc4d6', -- 다양한 연령의 사람들이 함께 서 있고 뒤로 도시 건물과 꽃 덤불이 보이는
  'a18d8ab5-4afb-4060-9093-497c21f39df1', -- 다양한 연령의 사람들이 함께 서 있는 3D 캐릭터 일러스트
  'f7de0a3f-a6ad-4291-a0cc-2291981f4268', -- 노란 소방복을 입고 한 손을 펼쳐 설명하는 남성 캐릭터와 소방 헬멧이 보
  'e9458600-0441-4ee6-9f61-cafbff0db7a6', -- 초록 언덕과 풀밭 위에 텐트 두 개, 나무, 접이식 의자가 있는 캠핑 풍
  'd2b65876-d481-43f7-b8f5-3bcf26df5e3e', -- 텐트, 바비큐 그릴과 불, 아이스박스, 장작, 소화기가 있는 캠핑 장면
  '1a23ec2d-8430-4afc-96f8-5f040bfba1f6', -- 소방관 복장의 어른과 아이 세 명이 손을 들어 인사하는 일러스트
  '04e1cf5f-9ac0-4b15-a97a-d5a378b4bc60', -- 여자아이가 상추를 들고 어른이 냄비를 젓는 주방 장면
  '52b8d69d-6cd9-43ab-85b1-ce10f6d55846', -- 노란 스웨터의 남자가 전구 안의 새싹을 두 손으로 들고 미소 짓는 모습
  '5275a013-1840-4c44-a445-f78ce48197a4', -- 침대에 앉아 노트북을 보며 웃고 있는 남자 일러스트
  '5b9b8c03-6ea1-4806-abdb-89bfe6e71c6a', -- 소파에 앉아 태블릿을 보며 웃는 여성 일러스트
  'c161d425-e62d-49ee-a4ee-ce812daf7786', -- 캠핑장에 텐트, 나무, 언덕, 풀밭이 보이는 일러스트
  '4bdce29c-2adf-4222-9982-f9a652737e47', -- 텐트 안에서 난로를 만지는 사람과 난로 조절 패널 확대 그림
  '33b26b7a-21a4-46e7-ba8d-f4793c1f8d38', -- 후드티를 입은 남자가 집게로 그릴 위 고기를 굽고 있는 모습
  '55332313-e4ef-427a-be10-909bf27da6f7', -- 분홍 조끼 여성이 초록 텀블러 옆에 서 있고 위에 나무가 자람
  '79dd6f1f-59e9-4c8d-87a9-bb6f9f048848', -- 노란 옷의 남자가 새싹을 들고 옆에 초록 재활용 봉투가 서 있는 그림
  '8bff55f1-325e-40bf-9ba9-6516494ff36c', -- 위치 핀과 체크 버튼 '안심이' 글자가 있는 스마트폰을 든 손 일러스트
  'c8052703-0d61-48a5-b150-e090c9f40077', -- 노트북으로 작업하며 웃고 있는 남자 캐릭터, 민트색 스웨터 차림
  'd000c6e2-ede9-48d5-b7c4-dc025acc83fb', -- 파란 셔츠에 목걸이 줄을 건 사람이 클립보드를 들고 손을 흔드는 모습
  'eef1f985-5c61-40ae-9306-6da0f21bb614', -- 책방 간판이 있는 상가 거리 풍경, 가로등과 목줄 강아지가 보임
  'bb79bceb-7184-456c-a0d3-5a3465d143f1', -- 두 사람이 둥근 탁자에서 함께 식사하며 한 명이 엄지를 드는 모습
  'c2edc5ee-fe6c-499f-afc1-98d8be8af132', -- 물가에서 낚싯대를 들고 웃고 있는 남자아이와 물고기 그림
  'da2f84e9-3ff6-4dd1-a1a9-fb3bf2106dea', -- 흰색 둥근 몸체에 파란 눈을 가진 귀여운 로봇 캐릭터가 한 손을 들고 빈
  '092cc09a-207b-4d77-a937-d6012c9eee00', -- 노트북으로 작업하는 여성과 옆의 작은 로봇, 홀로그램 화면이 보임
  '0555884b-1e42-4778-be20-8e90e4d083f4', -- 노트북 앞에서 작업하는 여성과 옆의 둥근 AI 로봇 도우미
  '5a8d850a-886a-40c6-93a9-cb1e7c2bf6fb', -- 흰 모자와 하늘색 작업복을 입은 캐릭터가 윙크하며 손가락으로 가리키는 모
  '15b54787-b4dd-4033-b861-8a8d1bf87249', -- 귀를 막고 눈을 찡그린 채 찌푸린 표정을 짓는 주황색 옷의 캐릭터
  'd4529118-ab76-4b5e-9c1d-892f09e8bc62', -- 노란 텐트와 빨강·파랑·분홍·초록 삼각 깃발 장식이 보이는 일러스트
  '92aa99a1-aa8d-4e65-b7b8-956c1457445a', -- 투명 화면의 꺾은선·막대그래프와 AI 원형 도표를 펜으로 가리키는 손
  '3c5d66cf-2a49-43bd-8f7c-7b0ad64851b1', -- 카페에서 스마트폰을 들고 홀로그램 아이콘을 보는 사람의 손과 상체
  '466810ad-3e50-47b2-b12e-64474be843e4', -- 흰색 둥근 로봇 캐릭터가 검은 얼굴판과 청록색 눈을 빛내며 서 있음
  'c0701084-cb0b-41af-8ac4-87c38de6d3e6', -- 여성이 노트북과 모니터의 코드를 보며 AI 로봇 홀로그램과 마주한 장면
  'b624c49a-c8fc-40b4-8378-69d4307dc660', -- 바위산 정상에 건물과 송신탑이 있는 풍경 사진
  '99c10c45-6700-403d-95d2-7e8b91cfdea9', -- 흰 모자와 파란 셔츠, 흰 멜빵바지를 입고 한 팔을 번쩍 든 윙크하는 만
  'b0c528d7-9b94-4c5f-bc77-57dbb91cecae', -- 정원이 보이는 채광 좋은 방에서 초록 조끼를 입은 두 사람이 휠체어에 앉
  '9ca6b1da-1eed-4ca3-80bc-c8ca7f9639de', -- 노란 텐트 입구 안에 붉은 불빛의 히터가 놓여 있는 일러스트
  '0a71c754-fb3d-4b07-94c6-7e3d6f6d7b90', -- 모닥불 옆 캠핑 의자에 앉아 대화하고 커피를 든 두 사람 장면
  '0cf8ee16-2ac3-452c-ad02-37bb04e10ffd', -- 청록색 별 모양 캐릭터가 활짝 웃으며 팔을 벌린 3D 일러스트
  '3ec0f5cd-9270-433a-b401-9a269788d535', -- 태블릿 매출 그래프를 두 사람이 손으로 가리키며 보는 업무 장면
  '94eebe13-896b-4c24-afc0-055246651cd2', -- 안경 쓴 여성이 머그컵을 들고 돋보기를 든 일러스트
  '5421ac6e-ba56-441f-8950-06b630d7a384', -- 노란 옷을 입은 사람이 으르렁거리는 흰 개를 손으로 막는 모습
  '87c21ff7-e575-4883-9b4e-4a1576c4af15', -- 앞치마를 두른 여성이 한 손을 뻗어 가리키는 모습의 일러스트
  'f464c4ec-9d15-4cfa-8a3a-abd49ecf1d30' -- 소파에 누운 사람, 프로젝터, TV, 필름릴, 스탠드 조명이 보임
);

-- ===== 20261202000010_hide_offtopic_dokdo.sql =====
-- 학습·학원과 관계없는 템플릿 라인과 그림을 더 숨긴다(삭제하지 않음: 되돌리려면 같은 조건으로 true 로 바꾸면 된다).
-- 2026-12-02 사용자 요청: 독도·섬 등 교육 콘텐츠와 무관한 이미지는 제거.

-- untitled-9: 독도(하늘·꽃·섬) 라인, untitled-14: 어린이집 첫 등원 준비물 라인
update public.card_templates set is_active = false where deck in ('untitled-9', 'untitled-14');

update public.asset_images set is_usable = false where id in (
  'c98a3d85-c9a2-46ae-8015-3fc2b2b73883', -- 푸른 바다 위 바위섬 풍경
  '87e1994a-ac02-4d7b-a364-16f392487d8a', -- 바다 위 두 섬 일러스트
  '9227ee25-6da8-4dfe-97ad-f2a76d0979bb', -- 한복 남녀가 독도 모형을 든 일러스트
  '0f7320cf-729b-485e-a44c-0b64d16ffbd1', -- 태극기 무늬 종이를 든 소년
  'd3e0e0fa-61c5-4289-b5de-ed029228c6db'  -- 태극기 깃대를 든 소녀
);

-- ===== 20261203000001_subscriptions_basic_plus.sql =====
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

-- ===== 20261203000002_original_content.sql =====
-- AI 최초 생성 결과(본문 + 이미지)를 사용자 편집본(draft, image_items)과 따로 보관한다.
-- 한 번 채워지면 API 가 덮어쓰지 않는다(projects PUT 은 비어 있을 때만 쓴다).
alter table public.projects
  add column if not exists original_content jsonb;

-- ===== 20261208000001_drop_text_images.sql =====
-- 2026-12-08 사용자 요청: 글자가 그려져 있는 그림 레이어("마법의 시간여행" 제목 그림·책 표지·"생활안내" 띠 등)는 템플릿에서 뺀다.
-- 글자는 글 내용으로 채우는 글자 레이어만 쓴다. macOS Vision 문자 인식으로 찾고 눈으로 확인한 16개(Storage tpl/<sha256>.png).
-- 되살리려면 card_template_removed_layers 의 레이어를 layers 에 다시 넣는다.
create table if not exists public.card_template_removed_layers (
  template_id text not null,
  layer       jsonb not null,
  reason      text not null,
  removed_at  timestamptz not null default now()
);
alter table public.card_template_removed_layers enable row level security;
grant all on public.card_template_removed_layers to service_role;

create temp table _text_images (sha text primary key) on commit drop;
insert into _text_images values
  ('0a293dd2a602d41c3b94a0733169455b3b4a68d41789fd8aafd4eef9ba720b81'),
  ('0c136cee55e9644913c44b86ddd25e59147ab6642dfa2450eff58589a5f0b97e'),
  ('1a98435f31f2430d684e7e4397ac7e4e37bd6c0f96e5f2dbe62018e88ff95f3c'),
  ('2be9010d399ff059d517eb0b0b9102d05f92be70bb88bca6ddaf734ec4b7ddaa'),
  ('42ceb9a4a9ce752e239c821664ac237532a3bb1b48c4e0bb0baf6ee0de4040bd'),
  ('561462a24acd9cec5ce9fd65ca09bb63a4053e081f8906e958118c56f4b72f7a'),
  ('6b8262d65f031de6311e66eaf8eb9f9fdfacb8f843ea113c65620f9c331a342c'),
  ('7331c1f1be30be88b21d987c2f8741eed14f92dd7c12037ef09314ed6e8cb9d0'),
  ('873748d6ec9121ade3d6fb145b87567169da92ab6790c99bc9424d59cbc032ad'),
  ('8f7639d24ec366e19854e6b4624726250eddfd16245cffdb1dc98273b4d1146c'),
  ('9ca19677067d1093a81f3da751f63377b6d779c365dba709574d491ac9816f05'),
  ('9f582d367073ad70a5713b2b2eefbee9589f556cd1cde5ddf345ce294252dd89'),
  ('a0dbf00ffe231e0d2e8ad00e3ce7da4a0a67acf13187d8124f19d2f8ff8cc28e'),
  ('ad5a434080260673cdd9ae0e57f42fbc16dc180fe7d94a904e064763599d558a'),
  ('b28461d14c7d1a3974c58d1e9124df8af86b26c1dba83867d9b79f55ef19efd8'),
  ('65b145227610883ec043b1fb2599dbabc7d85770603a05598cd763506bfa6afe');

insert into public.card_template_removed_layers (template_id, layer, reason)
select t.id, e, '그림 안에 글자'
from public.card_templates t, jsonb_array_elements(t.layers) e
where e->>'type' = 'image' and substring(e->>'url' from 'tpl/([0-9a-f]{64})') in (select sha from _text_images);

update public.card_templates t set layers = (
  select jsonb_agg(e order by (e->>'z')::int)
  from jsonb_array_elements(t.layers) e
  where not (e->>'type' = 'image' and coalesce(substring(e->>'url' from 'tpl/([0-9a-f]{64})'), '') in (select sha from _text_images))
)
where exists (
  select 1 from jsonb_array_elements(t.layers) e
  where e->>'type' = 'image' and substring(e->>'url' from 'tpl/([0-9a-f]{64})') in (select sha from _text_images)
);

-- ===== 20261211000001_students.sql =====
-- 학원별 학생 명단. 결제 안내 문자·학부모 상담 관리가 이 명단을 쓴다.
-- 학원(tenants) 행을 지우면 학생 행도 같이 지워진다(on delete cascade).
-- 롤백: drop table public.students;

create table public.students (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 40),
  grade          text,                                      -- '중2' 처럼 자유 입력
  school_id      uuid references public.schools(id) on delete set null,
  parent_name    text,
  parent_phone   text check (parent_phone ~ '^01[016789][0-9]{7,8}$'),  -- 숫자만: 01012345678
  tuition_amount integer check (tuition_amount >= 0),       -- 원
  billing_day    smallint check (billing_day between 1 and 31),  -- 매달 결제 안내를 보낼 날
  sms_enabled    boolean not null default false,
  status         text not null default 'active' check (status in ('active', 'paused', 'left')),
  memo           text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index students_tenant_status_idx on public.students (tenant_id, status);

-- 학원 데이터: 소속 학원만 읽고, 학원 관리자만 쓴다(academy_programs 와 같은 기준)
alter table public.students enable row level security;
grant all on public.students to service_role;
grant select, insert, update, delete on public.students to authenticated;
create policy students_select on public.students for select using (public.is_member(tenant_id));
create policy students_insert on public.students for insert with check (public.is_tenant_admin(tenant_id));
create policy students_update on public.students for update using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));
create policy students_delete on public.students for delete using (public.is_tenant_admin(tenant_id));

-- ===== 20261211000002_tuition_sms.sql =====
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

-- ===== 20261211000003_consults.sql =====
-- 학부모 상담 관리: 상담 1건(녹음·업로드·메모) + 학생별 정리(원장이 확인·저장한 것만)
-- 음성 원본은 비공개 버킷 consult-audio/<tenant_id>/ 에 두고, 등록 30일 뒤 크론(/api/cron/billing)이 지운다(audio_path → null).
-- 롤백: drop table public.consult_notes, public.consults;

create table public.consults (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  consulted_at date not null default ((now() at time zone 'Asia/Seoul')::date),
  channel      text not null default 'visit' check (channel in ('visit', 'phone', 'other')),
  source       text not null check (source in ('recording', 'upload', 'memo')),
  audio_path   text,                                           -- consult-audio 버킷 안 경로. 지우면 null
  transcript   text,
  raw_memo     text check (char_length(raw_memo) <= 4000),
  status       text not null default 'draft' check (status in ('draft', 'confirmed')),
  created_at   timestamptz not null default now()
);
create index consults_tenant_created_idx on public.consults (tenant_id, created_at desc);
create index consults_audio_purge_idx on public.consults (created_at) where audio_path is not null;

create table public.consult_notes (
  id              uuid primary key default gen_random_uuid(),
  consult_id      uuid not null references public.consults(id) on delete cascade,
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  student_id      uuid not null references public.students(id) on delete cascade,
  summary         text not null check (char_length(summary) <= 2000),
  parent_concerns jsonb not null default '[]',                 -- ["단어 시험이 약함", ...]
  agreed_actions  jsonb not null default '[]',                 -- [{"what": "...", "due": "2026-12-20" | null}]
  follow_up_date  date,
  tags            text[] not null default '{}',
  created_at      timestamptz not null default now()
);
create index consult_notes_tenant_student_idx on public.consult_notes (tenant_id, student_id);
create index consult_notes_consult_idx on public.consult_notes (consult_id);

-- 학생 명단과 같은 기준: 소속 학원은 읽고, 학원 관리자만 쓴다
alter table public.consults      enable row level security;
alter table public.consult_notes enable row level security;
grant all on public.consults, public.consult_notes to service_role;
grant select, insert, update, delete on public.consults, public.consult_notes to authenticated;
create policy consults_select on public.consults for select using (public.is_member(tenant_id));
create policy consults_insert on public.consults for insert with check (public.is_tenant_admin(tenant_id));
create policy consults_update on public.consults for update using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));
create policy consults_delete on public.consults for delete using (public.is_tenant_admin(tenant_id));
create policy consult_notes_select on public.consult_notes for select using (public.is_member(tenant_id));
create policy consult_notes_insert on public.consult_notes for insert with check (public.is_tenant_admin(tenant_id));
create policy consult_notes_update on public.consult_notes for update using (public.is_tenant_admin(tenant_id)) with check (public.is_tenant_admin(tenant_id));
create policy consult_notes_delete on public.consult_notes for delete using (public.is_tenant_admin(tenant_id));

-- ===== 20261213000001_student_feature_keys.sql =====
-- 학생 관리 기능 키(student_crm: 학생 명단·학원비 안내 문자, consult_notes: 학부모 상담 정리)를
-- BASIC·PLUS 요금제와, 시작할 때 기능을 복사해 둔 구독·예약된 요금제 변경에 더한다. 관리자 > 요금제에서 끌 수 있다.
-- legacy 구독(entitlements = null)은 PLUS 값을 쓰므로 따로 고치지 않는다.
-- 롤백: 아래 세 update 에서 키를 빼는 식(array_remove / jsonb - )으로 되돌린다.

update public.plans
   set entitlements = array(select distinct unnest(entitlements || array['student_crm', 'consult_notes'])), updated_at = now()
 where id in ('basic', 'plus');

update public.subscriptions
   set entitlements = array(select distinct unnest(entitlements || array['student_crm', 'consult_notes']))
 where entitlements is not null and plan_id in ('basic', 'plus');

update public.subscriptions
   set next_plan = jsonb_set(next_plan, '{entitlements}',
         (select jsonb_agg(distinct x) from jsonb_array_elements_text(coalesce(next_plan->'entitlements', '[]') || '["student_crm", "consult_notes"]') x))
 where next_plan ? 'entitlements' and next_plan->>'plan_id' in ('basic', 'plus');

-- ===== 20261213000002_mail_log.sql =====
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

-- ===== 20261213000003_content_plans_server_insert.sql =====
-- 기획안(content_plans)은 서버(/api/content-plans, 주제 추천 권한 확인 후)만 만든다.
-- 전에는 로그인한 사용자가 Supabase 로 직접 insert 할 수 있어, 주제 추천이 없는 요금제도 기획안 경로로 글을 만들 수 있었다.
-- 조회·수정(검토·승인)·삭제 정책은 그대로 둔다.
-- 롤백: grant insert on public.content_plans to authenticated;
--       create policy content_plans_insert on public.content_plans for insert with check (public.is_member(tenant_id));
drop policy if exists content_plans_insert on public.content_plans;
revoke insert on public.content_plans from authenticated;

-- ===== 20261213000004_cron_runs.sql =====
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

-- ===== 20261213000005_content_plan_dates.sql =====
-- 월간 발행 계획(PLUS monthly_calendar): 기획안에 발행 예정일을 둔다. 비어 있으면 달력에 안 나온다.
-- 롤백: drop index content_plans_tenant_planned_idx; alter table public.content_plans drop column planned_date;
alter table public.content_plans add column if not exists planned_date date;
create index if not exists content_plans_tenant_planned_idx on public.content_plans (tenant_id, planned_date) where planned_date is not null;

-- ===== 20261213000006_template_dedupe_names.sql =====
-- 디자인 에셋 템플릿 정리(2026-12-13, 운영 목록 확인 후):
-- 1) 같은 디자인이 두 번 들어간 라인 중 예전 가져오기본(untitled-*)을 숨긴다(지우지 않음, 공개만 끔).
--    남기는 쪽: 151554(겨울방학 스마트폰), 146227(개학 준비물), 145073(교내 학사일정)
-- 2) 공개 라인에 표시 이름을 붙인다(표지 슬라이드 name). 화면의 라인 이름은 이 이름을 먼저 쓴다.
-- 롤백: update public.card_templates set is_active = true where deck in ('untitled-1','untitled-7','untitled-13');
--       update public.card_templates set name = null where deck in (아래 목록);
update public.card_templates set is_active = false where deck in ('untitled-1', 'untitled-7', 'untitled-13');

update public.card_templates t
set name = v.name
from (values
  ('151554', '겨울방학 스마트폰 지도'),
  ('146227', '개학 준비물 체크'),
  ('145073', '학사 일정 안내'),
  ('151556', '새해 달라지는 제도'),
  ('151555', '입학 준비 가이드'),
  ('145817', '즐거운 학교생활'),
  ('143172', '첫 등원 체크리스트'),
  ('143171', '첫 등원 준비 팁'),
  ('143170', '등원 준비 포스터'),
  ('143168', '특강반 개설 안내'),
  ('untitled-15', '수강생 모집'),
  ('145816', '이달의 추천 도서'),
  ('146570', '진로·체험 프로그램'),
  ('145072', '생활 정보 카드')
) as v(deck, name)
where t.deck = v.deck
  and t.slide_no = (select min(slide_no) from public.card_templates c where c.deck = v.deck);

-- ===== 20261214000001_plan_prices.sql =====
-- BASIC·PLUS 월 가격과 한도(2026-12-14 결정). 판매(active)는 켜지 않는다:
-- 토스 자동결제 live 키와 사업자 정보·약관이 준비되면 관리자 > 요금제에서 켠다
-- (지금 켜면 운영의 test 키로 결제 없이 구독할 수 있다).
-- 문자 한도는 20261211000002 의 값(100·500)을 그대로 둔다.
-- 롤백: update public.plans set price = null, content_limit = null, image_limit = null where id in ('basic', 'plus');
update public.plans set price = 24900, content_limit = 15, image_limit = 45, updated_at = now() where id = 'basic';
update public.plans set price = 44900, content_limit = 40, image_limit = 200, updated_at = now() where id = 'plus';

-- ===== 적용 기록 =====
create table if not exists public._bbolog_migrations (name text primary key, applied_at timestamptz not null default now());
alter table public._bbolog_migrations enable row level security;
grant select on public._bbolog_migrations to service_role;
insert into public._bbolog_migrations (name) values
  ('20261119000001_saas_core.sql'),
  ('20261120000001_app_fields.sql'),
  ('20261120000002_service_role_grants.sql'),
  ('20261120000003_table_grants.sql'),
  ('20261120000004_billing.sql'),
  ('20261120000005_tenant_create_lock.sql'),
  ('20261121000001_unique_tenant_and_audit.sql'),
  ('20261122000001_bank_transfer.sql'),
  ('20261123000001_trial_image_limit.sql'),
  ('20261124000001_profiles_phone_verification.sql'),
  ('20261124000002_generation_packs.sql'),
  ('20261125000001_rate_limits.sql'),
  ('20261126000001_tighten_tenant_writes.sql'),
  ('20261127000001_grade_levels.sql'),
  ('20261128000001_one_month_free_trial.sql'),
  ('20261128000002_trial_limit.sql'),
  ('20261128000003_multi_tenant_account.sql'),
  ('20261128000004_signup_email_only.sql'),
  ('20261201000001_tuktak_curriculum_school_exam.sql'),
  ('20261201000002_school_events_per_grade.sql'),
  ('20261201000003_school_events_listening_test.sql'),
  ('20261202000001_content_topics_events.sql'),
  ('20261202000002_asset_images_meta.sql'),
  ('20261202000003_card_templates.sql'),
  ('20261202000004_recommendation_events.sql'),
  ('20261202000005_curriculum_course.sql'),
  ('20261202000006_high_school_events.sql'),
  ('20261202000007_high_school_app.sql'),
  ('20261202000008_topic_titles_plain.sql'),
  ('20261202000009_curate_study_assets.sql'),
  ('20261202000010_hide_offtopic_dokdo.sql'),
  ('20261203000001_subscriptions_basic_plus.sql'),
  ('20261203000002_original_content.sql'),
  ('20261208000001_drop_text_images.sql'),
  ('20261211000001_students.sql'),
  ('20261211000002_tuition_sms.sql'),
  ('20261211000003_consults.sql'),
  ('20261213000001_student_feature_keys.sql'),
  ('20261213000002_mail_log.sql'),
  ('20261213000003_content_plans_server_insert.sql'),
  ('20261213000004_cron_runs.sql'),
  ('20261213000005_content_plan_dates.sql'),
  ('20261213000006_template_dedupe_names.sql'),
  ('20261214000001_plan_prices.sql')
on conflict do nothing;
commit;
