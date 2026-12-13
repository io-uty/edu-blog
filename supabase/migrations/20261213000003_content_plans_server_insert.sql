-- 기획안(content_plans)은 서버(/api/content-plans, 주제 추천 권한 확인 후)만 만든다.
-- 전에는 로그인한 사용자가 Supabase 로 직접 insert 할 수 있어, 주제 추천이 없는 요금제도 기획안 경로로 글을 만들 수 있었다.
-- 조회·수정(검토·승인)·삭제 정책은 그대로 둔다.
-- 롤백: grant insert on public.content_plans to authenticated;
--       create policy content_plans_insert on public.content_plans for insert with check (public.is_member(tenant_id));
drop policy if exists content_plans_insert on public.content_plans;
revoke insert on public.content_plans from authenticated;
