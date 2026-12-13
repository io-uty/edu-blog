-- 학생 관리(학생 명단·안내 문자·상담) 학원 간 격리와 요금제 기능 키 테스트. 실패하면 예외로 중단된다.
-- 실행: psql -v ON_ERROR_STOP=1 -f _local_auth_stub.sql -f ../migrations/*.sql -f student_crm.sql

insert into auth.users values ('00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-0000000000c2');
insert into tenants (id, name, academy_type) values
  ('c1000000-0000-0000-0000-000000000000', 'C1학원', '영어학원'),
  ('c2000000-0000-0000-0000-000000000000', 'C2학원', '영어학원');
insert into tenant_members (tenant_id, user_id, role) values
  ('c1000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000c1', 'owner'),
  ('c2000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000c2', 'owner');
insert into students (id, tenant_id, name, parent_phone) values
  ('c1500000-0000-0000-0000-000000000000', 'c1000000-0000-0000-0000-000000000000', '가학생', '01011112222'),
  ('c2500000-0000-0000-0000-000000000000', 'c2000000-0000-0000-0000-000000000000', '나학생', '01033334444');
insert into tenant_sms_settings (tenant_id, template) values
  ('c1000000-0000-0000-0000-000000000000', 'A'), ('c2000000-0000-0000-0000-000000000000', 'B');
insert into sms_messages (tenant_id, student_id, phone, body, period) values
  ('c1000000-0000-0000-0000-000000000000', 'c1500000-0000-0000-0000-000000000000', '01011112222', 'a', '2026-12'),
  ('c2000000-0000-0000-0000-000000000000', 'c2500000-0000-0000-0000-000000000000', '01033334444', 'b', '2026-12');
insert into tuition_payments (tenant_id, student_id, period) values
  ('c2000000-0000-0000-0000-000000000000', 'c2500000-0000-0000-0000-000000000000', '2026-11');
insert into consults (id, tenant_id, source, raw_memo) values
  ('c1600000-0000-0000-0000-000000000000', 'c1000000-0000-0000-0000-000000000000', 'memo', 'a'),
  ('c2600000-0000-0000-0000-000000000000', 'c2000000-0000-0000-0000-000000000000', 'memo', 'b');
insert into consult_notes (consult_id, tenant_id, student_id, summary) values
  ('c2600000-0000-0000-0000-000000000000', 'c2000000-0000-0000-0000-000000000000', 'c2500000-0000-0000-0000-000000000000', 'b');

-- 요금제 기능 키: BASIC·PLUS 모두 학생 관리 포함(20261213000001)
do $$
declare n int;
begin
  select count(*) into n from plans where id in ('basic', 'plus') and entitlements @> array['student_crm', 'consult_notes'];
  assert n = 2, 'BASIC·PLUS 에 학생 관리 기능 키가 없음';
  raise notice '학생 관리 기능 키 테스트 통과';
end $$;

-- 구독이 없으면 문자 사용량을 차감할 수 없다
do $$
declare r record;
begin
  select * into r from consume_usage('c1000000-0000-0000-0000-000000000000', null, 'sms', 1, null, 'crm-sms-1');
  assert not r.allowed, '구독 없는 학원이 문자 사용량을 차감함';
  raise notice '문자 사용량 권한 테스트 통과';
end $$;

-- ── C1 원장으로 접속 ──
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';

do $$
declare n int; ok boolean;
begin
  select count(*) into n from students;            assert n = 1, '다른 학원 학생이 보임';
  select count(*) into n from tenant_sms_settings; assert n = 1, '다른 학원 문자 설정이 보임';
  select count(*) into n from sms_messages;        assert n = 1, '다른 학원 문자 기록이 보임';
  select count(*) into n from tuition_payments;    assert n = 0, '다른 학원 납부 표시가 보임';
  select count(*) into n from consults;            assert n = 1, '다른 학원 상담이 보임';
  select count(*) into n from consult_notes;       assert n = 0, '다른 학원 상담 정리가 보임';

  update students set name = '해킹' where tenant_id = 'c2000000-0000-0000-0000-000000000000';
  get diagnostics n = row_count;                   assert n = 0, '다른 학원 학생 수정됨';
  update consults set raw_memo = '해킹' where tenant_id = 'c2000000-0000-0000-0000-000000000000';
  get diagnostics n = row_count;                   assert n = 0, '다른 학원 상담 수정됨';
  delete from students where tenant_id = 'c2000000-0000-0000-0000-000000000000';
  get diagnostics n = row_count;                   assert n = 0, '다른 학원 학생 삭제됨';
  delete from tuition_payments where tenant_id = 'c2000000-0000-0000-0000-000000000000';
  get diagnostics n = row_count;                   assert n = 0, '다른 학원 납부 표시 삭제됨';

  ok := false;
  begin insert into students (tenant_id, name) values ('c2000000-0000-0000-0000-000000000000', '침입');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '다른 학원에 학생을 추가함';

  ok := false;
  begin insert into consult_notes (consult_id, tenant_id, student_id, summary)
        values ('c2600000-0000-0000-0000-000000000000', 'c2000000-0000-0000-0000-000000000000', 'c2500000-0000-0000-0000-000000000000', '침입');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '다른 학원 상담에 정리를 추가함';

  -- 문자 기록은 서버만 쓴다(발송 위조·중복 차단 우회 방지)
  ok := false;
  begin insert into sms_messages (tenant_id, student_id, phone, body, period)
        values ('c1000000-0000-0000-0000-000000000000', 'c1500000-0000-0000-0000-000000000000', '01011112222', 'x', '2026-11');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 문자 기록을 직접 만듦';

  -- 요금제·구독은 클라이언트가 못 바꾼다(기능 키 직접 추가 차단)
  ok := false;
  begin update plans set entitlements = '{}' where id = 'basic';
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 요금제 기능을 바꿈';
  raise notice '학생 관리 격리 테스트 통과';
end $$;
reset role;

-- 기획안은 서버만 만든다(20261213000003): 클라이언트 insert 차단
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000c1';
do $$
declare ok boolean := false;
begin
  begin insert into content_plans (tenant_id) values ('c1000000-0000-0000-0000-000000000000');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 기획안을 직접 만듦';
  raise notice '기획안 직접 생성 차단 테스트 통과';
end $$;
reset role;
