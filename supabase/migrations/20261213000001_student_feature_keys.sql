-- 학생 관리 기능 키(student_crm: 학생 명단·학원비 안내 문자, consult_notes: 학부모 상담 정리)를
-- BASIC·PLUS 요금제와, 시작할 때 기능을 복사해 둔 구독·예약된 요금제 변경에 더한다. 관리자 > 요금제에서 끌 수 있다.
-- legacy 구독(entitlements = null)은 PLUS 값을 쓰므로 따로 고치지 않는다.
-- 롤백: 아래 세 update 에서 키를 빼는 식(array_remove / jsonb - )으로 되돌린다.

update public.plans
   set entitlements = array(select distinct unnest(entitlements || array['student_crm', 'consult_notes'])), updated_at = now()
 where id in ('basic', 'plus');

update public.subscriptions
   set entitlements = array(select distinct unnest(entitlements || array['student_crm', 'consult_notes']))
 where entitlements is not null and plan_id in ('basic', 'plus');

update public.subscriptions
   set next_plan = jsonb_set(next_plan, '{entitlements}',
         (select jsonb_agg(distinct x) from jsonb_array_elements_text(coalesce(next_plan->'entitlements', '[]') || '["student_crm", "consult_notes"]') x))
 where next_plan ? 'entitlements' and next_plan->>'plan_id' in ('basic', 'plus');
