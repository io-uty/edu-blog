-- 가입은 아이디·이메일·비밀번호만 받는다(전화번호 인증 제거). 구글 로그인 계정은 profiles 행이 없다.
alter table public.profiles alter column name drop not null, alter column phone drop not null;
