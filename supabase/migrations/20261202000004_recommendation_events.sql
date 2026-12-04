-- MVP 지표: 추천 주제를 본 횟수·고른 횟수(추천 선택률). 본문·개인정보는 기록하지 않는다.
alter table public.product_events drop constraint if exists product_events_event_type_check;
alter table public.product_events add constraint product_events_event_type_check check (event_type in (
  'signup_completed', 'onboarding_started', 'onboarding_completed',
  'content_generation_started', 'content_generation_completed', 'image_generation_completed',
  'content_edited', 'content_copied', 'image_downloaded', 'package_downloaded',
  'naver_write_opened', 'publish_confirmed', 'pricing_viewed', 'purchase_clicked',
  'checkout_started', 'payment_completed',
  'recommendation_viewed', 'recommendation_picked'));
