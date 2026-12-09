-- 2026-12-08 사용자 요청: 글자가 그려져 있는 그림 레이어("마법의 시간여행" 제목 그림·책 표지·"생활안내" 띠 등)는 템플릿에서 뺀다.
-- 글자는 글 내용으로 채우는 글자 레이어만 쓴다. macOS Vision 문자 인식으로 찾고 눈으로 확인한 16개(Storage tpl/<sha256>.png).
-- 되살리려면 card_template_removed_layers 의 레이어를 layers 에 다시 넣는다.
create table if not exists public.card_template_removed_layers (
  template_id text not null,
  layer       jsonb not null,
  reason      text not null,
  removed_at  timestamptz not null default now()
);
alter table public.card_template_removed_layers enable row level security;
grant all on public.card_template_removed_layers to service_role;

create temp table _text_images (sha text primary key) on commit drop;
insert into _text_images values
  ('0a293dd2a602d41c3b94a0733169455b3b4a68d41789fd8aafd4eef9ba720b81'),
  ('0c136cee55e9644913c44b86ddd25e59147ab6642dfa2450eff58589a5f0b97e'),
  ('1a98435f31f2430d684e7e4397ac7e4e37bd6c0f96e5f2dbe62018e88ff95f3c'),
  ('2be9010d399ff059d517eb0b0b9102d05f92be70bb88bca6ddaf734ec4b7ddaa'),
  ('42ceb9a4a9ce752e239c821664ac237532a3bb1b48c4e0bb0baf6ee0de4040bd'),
  ('561462a24acd9cec5ce9fd65ca09bb63a4053e081f8906e958118c56f4b72f7a'),
  ('6b8262d65f031de6311e66eaf8eb9f9fdfacb8f843ea113c65620f9c331a342c'),
  ('7331c1f1be30be88b21d987c2f8741eed14f92dd7c12037ef09314ed6e8cb9d0'),
  ('873748d6ec9121ade3d6fb145b87567169da92ab6790c99bc9424d59cbc032ad'),
  ('8f7639d24ec366e19854e6b4624726250eddfd16245cffdb1dc98273b4d1146c'),
  ('9ca19677067d1093a81f3da751f63377b6d779c365dba709574d491ac9816f05'),
  ('9f582d367073ad70a5713b2b2eefbee9589f556cd1cde5ddf345ce294252dd89'),
  ('a0dbf00ffe231e0d2e8ad00e3ce7da4a0a67acf13187d8124f19d2f8ff8cc28e'),
  ('ad5a434080260673cdd9ae0e57f42fbc16dc180fe7d94a904e064763599d558a'),
  ('b28461d14c7d1a3974c58d1e9124df8af86b26c1dba83867d9b79f55ef19efd8'),
  ('65b145227610883ec043b1fb2599dbabc7d85770603a05598cd763506bfa6afe');

insert into public.card_template_removed_layers (template_id, layer, reason)
select t.id, e, '그림 안에 글자'
from public.card_templates t, jsonb_array_elements(t.layers) e
where e->>'type' = 'image' and substring(e->>'url' from 'tpl/([0-9a-f]{64})') in (select sha from _text_images);

update public.card_templates t set layers = (
  select jsonb_agg(e order by (e->>'z')::int)
  from jsonb_array_elements(t.layers) e
  where not (e->>'type' = 'image' and coalesce(substring(e->>'url' from 'tpl/([0-9a-f]{64})'), '') in (select sha from _text_images))
)
where exists (
  select 1 from jsonb_array_elements(t.layers) e
  where e->>'type' = 'image' and substring(e->>'url' from 'tpl/([0-9a-f]{64})') in (select sha from _text_images)
);
