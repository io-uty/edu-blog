-- AI 최초 생성 결과(본문 + 이미지)를 사용자 편집본(draft, image_items)과 따로 보관한다.
-- 한 번 채워지면 API 가 덮어쓰지 않는다(projects PUT 은 비어 있을 때만 쓴다).
alter table public.projects
  add column if not exists original_content jsonb;
