-- 영어듣기평가(시·도 교육청 주관)는 영어 학원 콘텐츠의 핵심 시기라 따로 저장한다.
alter table public.school_events drop constraint if exists school_events_event_type_check;
alter table public.school_events add constraint school_events_event_type_check
  check (event_type in ('midterm', 'final', 'listening_test', 'semester_start', 'vacation_start', 'vacation_end', 'other'));
