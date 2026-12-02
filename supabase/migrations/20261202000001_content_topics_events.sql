-- 주제가 어떤 학사일정(시험·영어듣기평가·방학·개학)에 맞춰 추천되는지. 시드 재실행을 위해 제목은 중복 금지.
alter table public.content_topics
  add column if not exists event_types text[] not null default '{}'
    check (event_types <@ array['midterm', 'final', 'listening_test', 'semester_start', 'vacation_start', 'vacation_end']),
  add column if not exists source_note text not null default '뚝딱 편집 기획 데이터(공식 자료 아님)';
alter table public.content_topics add constraint content_topics_title_key unique (title);
