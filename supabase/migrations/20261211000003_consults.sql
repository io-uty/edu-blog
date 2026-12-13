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
