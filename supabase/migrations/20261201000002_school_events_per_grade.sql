-- 같은 날 같은 행사가 학년마다 따로 있을 수 있다(예: 중1 자유학기는 지필평가 없음). 학년까지 넣어 중복을 막는다.
alter table public.school_events drop constraint if exists school_events_school_id_start_date_title_key;
alter table public.school_events add constraint school_events_unique_per_grade
  unique nulls not distinct (school_id, start_date, title, grade);
