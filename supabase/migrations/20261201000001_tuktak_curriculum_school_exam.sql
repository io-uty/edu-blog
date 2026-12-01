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
