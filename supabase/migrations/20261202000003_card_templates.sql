-- 카드뉴스 템플릿(디자인 에셋 슬라이드). 이미지 레이어는 그대로 그리고, 글자 레이어는 글 내용으로 채운다.
-- 라이선스: 사용자가 배포 가능으로 확인(2026-12-02). 쓰기는 서버(service_role)만.
create table public.card_templates (
  id          text primary key,                 -- '<덱>/<슬라이드 번호>'
  deck        text not null,
  slide_no    smallint not null,
  size        smallint not null default 1080,
  layers      jsonb not null,                   -- [{z,type:'image',url,box} | {z,type:'text',box,px,color,bold,align,role}]
  text_count  smallint not null,
  preview_url text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.card_templates enable row level security;
grant select on public.card_templates to authenticated;
grant all on public.card_templates to service_role;
create policy card_templates_select on public.card_templates for select to authenticated using (is_active);
