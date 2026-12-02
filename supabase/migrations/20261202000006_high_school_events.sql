-- 고등학교 학사일정: 학력평가·모의평가(mock_exam), 대학수학능력시험(csat)
alter table public.school_events drop constraint if exists school_events_event_type_check;
alter table public.school_events add constraint school_events_event_type_check
  check (event_type in ('midterm', 'final', 'listening_test', 'mock_exam', 'csat', 'semester_start', 'vacation_start', 'vacation_end', 'other'));
alter table public.content_topics drop constraint if exists content_topics_event_types_check;
alter table public.content_topics add constraint content_topics_event_types_check
  check (event_types <@ array['midterm', 'final', 'listening_test', 'mock_exam', 'csat', 'semester_start', 'vacation_start', 'vacation_end']);
