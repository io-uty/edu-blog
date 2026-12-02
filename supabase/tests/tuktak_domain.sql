-- 뚝딱이 교육과정·학교·시험·기획 테이블 권한 테스트. 실패하면 예외로 중단된다.
-- 실행: psql -v ON_ERROR_STOP=1 -f _local_auth_stub.sql -f ../migrations/*.sql -f tuktak_domain.sql

-- 준비(관리자 권한): 학원 A(owner a, editor e), B(owner b), 공용 기준 데이터
insert into auth.users values
  ('00000000-0000-0000-0000-0000000000a1'), ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000b1');
insert into tenants (id, name, academy_type) values
  ('aaaaaaaa-1111-0000-0000-000000000000', 'A영어', '영어학원'),
  ('bbbbbbbb-1111-0000-0000-000000000000', 'B영어', '영어학원');
insert into tenant_members (tenant_id, user_id, role) values
  ('aaaaaaaa-1111-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000a1', 'owner'),
  ('aaaaaaaa-1111-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000e1', 'editor'),
  ('bbbbbbbb-1111-0000-0000-000000000000', '00000000-0000-0000-0000-0000000000b1', 'owner');

insert into curriculum_versions (id, code, name, revision_year, source_url, collected_at)
  values ('c0000000-0000-0000-0000-000000000001', 'KR-2022', '2022 개정 교육과정', 2022, 'https://ncic.re.kr', now());
insert into curriculum_subjects (id, curriculum_version_id, school_level, grade_from, grade_to, subject_name, source_url)
  values ('c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'middle', 1, 3, '영어', 'https://ncic.re.kr');
insert into curriculum_subject_grades values ('c0000000-0000-0000-0000-000000000002', 3, '2027-03-01', null, 'https://ncic.re.kr');
insert into curriculum_units (id, subject_id, domain, unit_name)
  values ('c0000000-0000-0000-0000-000000000003', 'c0000000-0000-0000-0000-000000000002', '이해', '듣기·읽기');
insert into achievement_standards (id, unit_id, standard_code, original_text, source_url)
  values ('c0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000003', '[9영01-01]', '원문', 'https://ncic.re.kr');
insert into schools (id, neis_code, name, school_type, region_sigungu) values
  ('5c000000-0000-0000-0000-000000000001', '7134142', '행당중학교', 'middle', '성동구');
insert into exam_materials (id, school_id, tenant_id, academic_year, grade, exam_type, source_type, rights_status, visibility) values
  ('e0000000-0000-0000-0000-00000000000a', '5c000000-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000000', 2026, 2, 'midterm', 'academy_upload', 'academy_provided', 'TENANT_PRIVATE'),
  ('e0000000-0000-0000-0000-00000000000b', '5c000000-0000-0000-0000-000000000001', 'bbbbbbbb-1111-0000-0000-000000000000', 2026, 2, 'midterm', 'academy_upload', 'academy_provided', 'TENANT_PRIVATE'),
  ('e0000000-0000-0000-0000-00000000000c', '5c000000-0000-0000-0000-000000000001', null, 2026, 2, 'final', 'school_homepage', 'confirmed', 'PUBLIC'),
  ('e0000000-0000-0000-0000-00000000000d', '5c000000-0000-0000-0000-000000000001', null, 2026, 2, 'final', 'admin', 'unknown', 'INTERNAL_ONLY');
insert into exam_questions (exam_material_id, question_number) values
  ('e0000000-0000-0000-0000-00000000000a', 1), ('e0000000-0000-0000-0000-00000000000b', 1), ('e0000000-0000-0000-0000-00000000000d', 1);
insert into academy_curricula (id, tenant_id, school_level, grade) values
  ('ac000000-0000-0000-0000-00000000000b', 'bbbbbbbb-1111-0000-0000-000000000000', 'middle', 2);
insert into content_plans (id, tenant_id, content_type) values
  ('9c000000-0000-0000-0000-00000000000b', 'bbbbbbbb-1111-0000-0000-000000000000', 'school_exam');
insert into ai_call_logs (tenant_id, request_type, model_name, input_tokens, output_tokens) values
  ('aaaaaaaa-1111-0000-0000-000000000000', 'draft', 'm', 100, 50),
  ('bbbbbbbb-1111-0000-0000-000000000000', 'draft', 'm', 1, 1);
insert into asset_images (sha256, file_path, filename, license_status, is_usable) values
  ('x1', 'a.png', 'a.png', 'unknown', true), ('x2', 'b.png', 'b.png', 'confirmed', true);

-- 제약: 공식 원문 수정 불가, 권한 미확인 자료는 공개 불가, 학원 전용은 학원 필수, 생성 컬럼
do $$
declare ok boolean; n int;
begin
  ok := false;
  begin update achievement_standards set original_text = '바꿈' where id = 'c0000000-0000-0000-0000-000000000004';
  exception when raise_exception then ok := true; end;
  assert ok, '공식 원문이 수정됨';
  update achievement_standards set ai_explanation = 'AI 설명' where id = 'c0000000-0000-0000-0000-000000000004'; -- AI 설명은 허용

  ok := false;
  begin insert into exam_materials (school_id, academic_year, grade, exam_type, source_type, rights_status, visibility)
    values ('5c000000-0000-0000-0000-000000000001', 2026, 1, 'final', 'admin', 'unknown', 'PUBLIC');
  exception when check_violation then ok := true; end;
  assert ok, '권한 미확인 자료가 PUBLIC 으로 등록됨';

  ok := false;
  begin insert into exam_materials (school_id, academic_year, grade, exam_type, source_type)
    values ('5c000000-0000-0000-0000-000000000001', 2026, 1, 'final', 'admin');
  exception when check_violation then ok := true; end;
  assert ok, '학원 없는 TENANT_PRIVATE 자료가 등록됨';

  select total_tokens into n from ai_call_logs where tenant_id = 'aaaaaaaa-1111-0000-0000-000000000000';
  assert n = 150, 'total_tokens 계산 오류';
end $$;

-- ── 학원 A owner ──
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';

do $$
declare n int; ok boolean;
begin
  -- 공용 기준 데이터는 읽기만
  select count(*) into n from achievement_standards;  assert n = 1, '성취기준이 안 보임';
  select count(*) into n from schools;                assert n = 1, '학교가 안 보임';
  ok := false;
  begin insert into schools (name, school_type) values ('가짜', 'middle');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '학원이 학교 데이터를 등록함';
  ok := false;
  begin update achievement_standards set ai_explanation = 'x';
  exception when insufficient_privilege then ok := true; end;
  assert ok, '학원이 교육과정을 수정함';

  -- 시험 자료: 자기 학원 + 공개만. B 학원 전용·내부용은 안 보임
  select count(*) into n from exam_materials;         assert n = 2, format('시험 자료 노출 오류: %s건', n);
  select count(*) into n from exam_materials where tenant_id = 'bbbbbbbb-1111-0000-0000-000000000000';
                                                      assert n = 0, 'B 학원 시험 자료가 보임';
  select count(*) into n from exam_questions;         assert n = 1, format('문항 노출 오류: %s건', n);

  -- 자기 학원 전용 자료 등록은 가능, 공개·검증 상태로는 불가
  insert into exam_materials (school_id, tenant_id, academic_year, grade, exam_type, source_type, rights_status)
    values ('5c000000-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000000', 2026, 1, 'final', 'academy_upload', 'academy_provided');
  ok := false;
  begin insert into exam_materials (school_id, tenant_id, academic_year, grade, exam_type, source_type, rights_status, visibility)
    values ('5c000000-0000-0000-0000-000000000001', 'aaaaaaaa-1111-0000-0000-000000000000', 2026, 1, 'final', 'academy_upload', 'confirmed', 'PUBLIC');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '학원이 자료를 PUBLIC 으로 등록함';
  ok := false;
  begin insert into exam_materials (school_id, tenant_id, academic_year, grade, exam_type, source_type, rights_status)
    values ('5c000000-0000-0000-0000-000000000001', 'bbbbbbbb-1111-0000-0000-000000000000', 2026, 1, 'final', 'academy_upload', 'academy_provided');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B 학원 이름으로 자료가 등록됨';
  ok := false;
  begin update exam_materials set visibility = 'PUBLIC' where id = 'e0000000-0000-0000-0000-00000000000a';
  exception when insufficient_privilege then ok := true; end;
  assert ok, '학원이 자료를 공개로 바꿈';
  update exam_materials set exam_scope = 'Lesson 1~3' where id = 'e0000000-0000-0000-0000-00000000000b';
  get diagnostics n = row_count;                      assert n = 0, 'B 학원 자료가 수정됨';
  ok := false;
  begin insert into exam_questions (exam_material_id, question_number) values ('e0000000-0000-0000-0000-00000000000a', 2);
  exception when insufficient_privilege then ok := true; end;
  assert ok, '학원이 분석 문항을 직접 씀';

  -- 학원 커리큘럼·기획안 격리
  insert into academy_curricula (tenant_id, school_level, grade, textbook) values ('aaaaaaaa-1111-0000-0000-000000000000', 'middle', 2, '동아(윤정미)');
  select count(*) into n from academy_curricula;      assert n = 1, 'B 학원 커리큘럼이 보임';
  ok := false;
  begin insert into academy_curriculum_standards values ('ac000000-0000-0000-0000-00000000000b', 'c0000000-0000-0000-0000-000000000004');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B 학원 커리큘럼에 성취기준이 연결됨';
  select count(*) into n from content_plans;          assert n = 0, 'B 학원 기획안이 보임';
  ok := false;
  begin insert into content_plans (tenant_id, content_type) values ('bbbbbbbb-1111-0000-0000-000000000000', 'x');
  exception when insufficient_privilege then ok := true; end;
  assert ok, 'B 학원에 기획안이 생성됨';
  insert into content_plans (tenant_id, content_type) values ('aaaaaaaa-1111-0000-0000-000000000000', 'learning_strategy');

  -- AI 로그: 자기 학원만 보고, 직접 쓸 수 없음
  select count(*) into n from ai_call_logs;           assert n = 1, 'B 학원 AI 로그가 보임';
  ok := false;
  begin insert into ai_call_logs (tenant_id, request_type, model_name) values ('aaaaaaaa-1111-0000-0000-000000000000', 'x', 'x');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 AI 로그를 씀';

  -- 에셋: 라이선스 확인된 것만
  select count(*) into n from asset_images;           assert n = 1, '라이선스 미확인 에셋이 보임';
end $$;

-- ── 학원 A editor: 기획안은 만들 수 있지만 학원 커리큘럼·시험 자료는 관리자만 ──
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
do $$
declare ok boolean;
begin
  insert into content_plans (tenant_id, content_type) values ('aaaaaaaa-1111-0000-0000-000000000000', 'parent_guide');
  ok := false;
  begin insert into academy_curricula (tenant_id, school_level, grade) values ('aaaaaaaa-1111-0000-0000-000000000000', 'middle', 1);
  exception when insufficient_privilege then ok := true; end;
  assert ok, '편집자가 학원 커리큘럼을 씀';
end $$;

reset role;
select 'tuktak_domain: ok' as result;
