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
