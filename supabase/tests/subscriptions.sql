-- BASIC/PLUS 구독 · 7일 체험 · 권한 · 우회 방지 테스트(로컬 PostgreSQL)
insert into auth.users values ('00000000-0000-0000-0000-0000000000e1'), ('00000000-0000-0000-0000-0000000000e2');
do $$
declare t uuid; t2 uuid; m uuid; sub uuid; e record; r record; ok boolean;
begin
  t := create_tenant_for_user('00000000-0000-0000-0000-0000000000e1', '구독테스트학원', '영어학원');
  select * into e from current_entitlement(t);
  assert not e.has_access and e.effective_status = 'none', '학원 등록만으로 이용 가능';

  insert into billing_methods (user_id, mode, billing_key_enc) values ('00000000-0000-0000-0000-0000000000e1', 'test', 'enc') returning id into m;

  -- 가격이 정해지지 않은(판매 꺼짐) 요금제는 체험 불가
  ok := false;
  begin perform start_trial('00000000-0000-0000-0000-0000000000e1', t, 'basic', m, 'test', '{}');
  exception when raise_exception then ok := true; end;
  assert ok, '가격 미정 요금제로 체험이 시작됨';

  update plans set price = 10000, content_limit = 2, image_limit = 3, active = true where id = 'basic';
  update plans set price = 20000, content_limit = 5, image_limit = 9, active = true where id = 'plus';

  -- 카드 없이 체험 불가
  ok := false;
  begin perform start_trial('00000000-0000-0000-0000-0000000000e1', t, 'basic', gen_random_uuid(), 'test', '{}');
  exception when raise_exception then ok := true; end;
  assert ok, '카드 없이 체험 시작';

  sub := start_trial('00000000-0000-0000-0000-0000000000e1', t, 'basic', m, 'test', '{"terms_version": "t"}');
  select * into e from current_entitlement(t);
  assert e.has_access and e.effective_status = 'trialing' and e.plan_id = 'basic', '체험 권한 없음';
  assert e.period_end between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour', '체험 기간이 7일이 아님';
  assert 'ai_blog' = any(e.entitlements) and not ('topic_recommend' = any(e.entitlements)), 'BASIC 기능 범위 오류';

  -- 체험은 계정당 한 번(학원을 추가해도 다시 못 받음)
  t2 := create_tenant_for_user('00000000-0000-0000-0000-0000000000e1', '두번째학원', '영어학원');
  ok := false;
  begin perform start_trial('00000000-0000-0000-0000-0000000000e1', t2, 'plus', m, 'test', '{}');
  exception when raise_exception then ok := true; end;
  assert ok, '체험을 두 번 받음';

  -- 사용량: 이번 기간 한도(2)까지만
  select * into r from consume_usage(t, null, 'content', 1, null, 'c1'); assert r.allowed;
  select * into r from consume_usage(t2, null, 'content', 1, null, 'c2'); assert r.allowed and r.used = 2, '계정 합산 아님';
  select * into r from consume_usage(t, null, 'content', 1, null, 'c3'); assert not r.allowed and r.usage_limit = 2, '한도 초과 허용';

  -- 관리자가 가격·한도를 바꿔도 진행 중인 구독은 그대로
  update plans set price = 99000, content_limit = 100 where id = 'basic';
  select * into e from current_entitlement(t);
  assert e.price = 10000 and e.content_limit = 2, '요금제 변경이 기존 구독에 반영됨';
  update plans set price = 10000, content_limit = 2 where id = 'basic';

  -- 체험 종료: 확정 전에는 결제·이용 없음(pending)
  update subscriptions set expires_at = now() - interval '1 minute' where id = sub;
  select * into e from current_entitlement(t);
  assert not e.has_access and e.effective_status = 'pending', '체험 종료 후에도 이용 가능';
  select * into r from consume_usage(t, null, 'content', 1, null, 'c4'); assert not r.allowed, '체험 종료 후 차감 허용';
  assert (select count(*) from claim_due_subscriptions('test')) = 0, '확정 안 한 체험이 자동결제 대상이 됨';
  -- 체험 중 확정했다면: 종료 직후 결제 작업 전에도 이용이 끊기지 않고, 결제 대상이 된다
  update subscriptions set convert_confirmed_at = now() where id = sub;
  select * into e from current_entitlement(t); assert e.has_access and e.effective_status = 'trialing', '확정한 체험이 결제 전에 끊김';
  assert (select count(*) from claim_due_subscriptions('test')) = 1, '확정한 체험이 결제 대상이 아님';
  update subscriptions set convert_confirmed_at = null, next_attempt_at = null where id = sub;

  -- 같은 트랜잭션 안에서는 now() 가 같으므로 체험 중 사용 기록을 과거로 옮긴다
  update usage_ledger set created_at = now() - interval '1 day' where tenant_id in (t, t2);
  -- 사용자가 확정 → 결제 승인 → 활성(새 기간, 사용량 초기화)
  insert into payments (tenant_id, plan_id, provider, mode, order_id, amount, status, subscription_id, kind)
    values (t, 'basic', 'toss', 'test', 's1', 10000, 'pending', sub, 'subscription');
  perform apply_subscription_payment('s1', 'pk1', '{}');
  perform apply_subscription_payment('s1', 'pk1', '{}');  -- 중복 호출
  select * into e from current_entitlement(t);
  assert e.has_access and e.effective_status = 'active', '결제 후 활성 아님';
  assert e.period_end between now() + interval '27 days' and now() + interval '32 days', '기간이 1개월이 아님';
  select * into r from consume_usage(t, null, 'content', 1, null, 'c5'); assert r.allowed and r.used = 1, '새 기간 사용량이 초기화되지 않음';

  -- 다음 결제일부터 PLUS: 신청 시점 값으로 바뀐다
  update subscriptions set next_plan = '{"plan_id": "plus", "price": 20000, "content_limit": 5, "image_limit": 9, "entitlements": ["ai_blog", "topic_recommend"]}' where id = sub;
  update subscriptions set expires_at = now() - interval '1 minute' where id = sub;
  select * into e from current_entitlement(t);
  assert e.has_access and e.effective_status = 'active', '갱신일 당일(결제 시도 전)에 이용이 끊김';
  update subscriptions set expires_at = now() - interval '25 hours' where id = sub;
  select * into e from current_entitlement(t);
  assert not e.has_access and e.effective_status = 'past_due', '갱신 하루 뒤 미납 상태 아님';
  assert (select count(*) from claim_due_subscriptions('test')) = 1, '갱신 대상 아님';
  assert (select count(*) from claim_due_subscriptions('test')) = 0, '같은 구독을 두 번 잡음';
  assert (select count(*) from claim_due_subscriptions('live')) = 0, '테스트 구독이 실결제 대상이 됨';
  insert into payments (tenant_id, plan_id, provider, mode, order_id, amount, status, subscription_id, kind)
    values (t, 'plus', 'toss', 'test', 's2', 20000, 'pending', sub, 'renewal');
  perform apply_subscription_payment('s2', 'pk2', '{}');
  select * into e from current_entitlement(t);
  assert e.plan_id = 'plus' and e.content_limit = 5 and 'topic_recommend' = any(e.entitlements) and e.price = 20000, '요금제 변경 반영 안 됨';

  -- 해지: 기간 끝까지 이용, 끝나면 만료
  update subscriptions set status = 'canceled', cancel_at_period_end = true where id = sub;
  select * into e from current_entitlement(t); assert e.has_access, '해지 즉시 이용 중단';
  assert (select count(*) from claim_due_subscriptions('test')) = 0;
  update subscriptions set expires_at = now() - interval '1 minute' where id = sub;
  select * into e from current_entitlement(t); assert not e.has_access and e.effective_status = 'expired', '해지 후 만료 안 됨';

  -- 다른 계정의 학원에는 체험을 걸 수 없다
  ok := false;
  begin perform start_trial('00000000-0000-0000-0000-0000000000e2', t, 'plus', m, 'test', '{}');
  exception when raise_exception then ok := true; end;
  assert ok, '남의 학원에 체험 시작';
  raise notice '구독 테스트 통과';
end $$;

-- 클라이언트(로그인 사용자) 권한으로 우회 시도
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
do $$
declare ok boolean; n int;
begin
  ok := false;
  begin update subscriptions set expires_at = now() + interval '1 year', status = 'active';
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 구독(체험 기간·상태)을 바꿈';
  ok := false;
  begin update tenants set subscription_status = 'active';
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 학원 구독 상태를 바꿈';
  ok := false;
  begin update plans set price = 0;
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 요금제를 바꿈';
  ok := false;
  begin perform start_trial('00000000-0000-0000-0000-0000000000e1', gen_random_uuid(), 'plus', gen_random_uuid(), 'test', '{}');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 체험 함수를 직접 호출';
  ok := false;
  begin perform current_entitlement(gen_random_uuid());
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 권한 함수를 직접 호출';
  ok := false;
  begin perform 1 from billing_methods;
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 빌링키 테이블을 읽음';
  ok := false;
  begin perform 1 from app_settings;
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 서비스 설정을 직접 읽음';
  ok := false;
  begin insert into security_events (kind) values ('x');
  exception when insufficient_privilege then ok := true; end;
  assert ok, '클라이언트가 보안 기록을 씀';
  raise notice '클라이언트 우회 방지 테스트 통과';
end $$;
reset role;
