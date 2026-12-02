-- 이미지 에셋 인덱스 보강: 투명 배경 여부(컷아웃은 배경색 위에 얹어 쓴다), 원본 위치, 내용 설명(비전 분석 결과).
alter table public.asset_images
  add column if not exists has_alpha boolean not null default false,
  add column if not exists source_path text,     -- 원본 파일(옮기거나 지우지 않음)
  add column if not exists description text;    -- 비전 분석 한 줄 설명(한국어)
