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
