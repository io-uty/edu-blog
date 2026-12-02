-- 학습·학원과 관계없는 템플릿 라인과 그림을 더 숨긴다(삭제하지 않음: 되돌리려면 같은 조건으로 true 로 바꾸면 된다).
-- 2026-12-02 사용자 요청: 독도·섬 등 교육 콘텐츠와 무관한 이미지는 제거.

-- untitled-9: 독도(하늘·꽃·섬) 라인, untitled-14: 어린이집 첫 등원 준비물 라인
update public.card_templates set is_active = false where deck in ('untitled-9', 'untitled-14');

update public.asset_images set is_usable = false where id in (
  'c98a3d85-c9a2-46ae-8015-3fc2b2b73883', -- 푸른 바다 위 바위섬 풍경
  '87e1994a-ac02-4d7b-a364-16f392487d8a', -- 바다 위 두 섬 일러스트
  '9227ee25-6da8-4dfe-97ad-f2a76d0979bb', -- 한복 남녀가 독도 모형을 든 일러스트
  '0f7320cf-729b-485e-a44c-0b64d16ffbd1', -- 태극기 무늬 종이를 든 소년
  'd3e0e0fa-61c5-4289-b5de-ed029228c6db'  -- 태극기 깃대를 든 소녀
);
