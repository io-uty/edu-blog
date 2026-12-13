-- 디자인 에셋 템플릿 정리(2026-12-13, 운영 목록 확인 후):
-- 1) 같은 디자인이 두 번 들어간 라인 중 예전 가져오기본(untitled-*)을 숨긴다(지우지 않음, 공개만 끔).
--    남기는 쪽: 151554(겨울방학 스마트폰), 146227(개학 준비물), 145073(교내 학사일정)
-- 2) 공개 라인에 표시 이름을 붙인다(표지 슬라이드 name). 화면의 라인 이름은 이 이름을 먼저 쓴다.
-- 롤백: update public.card_templates set is_active = true where deck in ('untitled-1','untitled-7','untitled-13');
--       update public.card_templates set name = null where deck in (아래 목록);
update public.card_templates set is_active = false where deck in ('untitled-1', 'untitled-7', 'untitled-13');

update public.card_templates t
set name = v.name
from (values
  ('151554', '겨울방학 스마트폰 지도'),
  ('146227', '개학 준비물 체크'),
  ('145073', '학사 일정 안내'),
  ('151556', '새해 달라지는 제도'),
  ('151555', '입학 준비 가이드'),
  ('145817', '즐거운 학교생활'),
  ('143172', '첫 등원 체크리스트'),
  ('143171', '첫 등원 준비 팁'),
  ('143170', '등원 준비 포스터'),
  ('143168', '특강반 개설 안내'),
  ('untitled-15', '수강생 모집'),
  ('145816', '이달의 추천 도서'),
  ('146570', '진로·체험 프로그램'),
  ('145072', '생활 정보 카드')
) as v(deck, name)
where t.deck = v.deck
  and t.slide_no = (select min(slide_no) from public.card_templates c where c.deck = v.deck);
