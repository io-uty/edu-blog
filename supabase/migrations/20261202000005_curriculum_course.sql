-- 고등학교는 같은 학년에 과목이 여러 개다(공통영어1·2, 기본영어1·2, 선택과목). 과목명을 따로 두고 중복 기준에 넣는다.
-- 초·중은 course_name 이 null(학년군 = 과목).
alter table public.curriculum_subjects add column if not exists course_name text;
alter table public.curriculum_subjects drop constraint if exists curriculum_subjects_curriculum_version_id_school_level_grad_key;
alter table public.curriculum_subjects add constraint curriculum_subjects_unique_course
  unique nulls not distinct (curriculum_version_id, school_level, grade_from, subject_name, course_name);
