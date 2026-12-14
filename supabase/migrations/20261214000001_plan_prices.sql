-- BASIC·PLUS 월 가격과 한도(2026-12-14 결정). 판매(active)는 켜지 않는다:
-- 토스 자동결제 live 키와 사업자 정보·약관이 준비되면 관리자 > 요금제에서 켠다
-- (지금 켜면 운영의 test 키로 결제 없이 구독할 수 있다).
-- 문자 한도는 20261211000002 의 값(100·500)을 그대로 둔다.
-- 롤백: update public.plans set price = null, content_limit = null, image_limit = null where id in ('basic', 'plus');
update public.plans set price = 24900, content_limit = 15, image_limit = 45, updated_at = now() where id = 'basic';
update public.plans set price = 44900, content_limit = 40, image_limit = 200, updated_at = now() where id = 'plus';
