#!/usr/bin/env bash
# supabase/migrations/*.sql 을 이름 순서대로 이어 붙여 supabase/setup_all.sql 을 다시 만든다(마이그레이션을 추가하면 실행).
# 마지막에 적용 기록(_bbolog_migrations)을 남겨, 뒤에 scripts/db-migrate.sh 를 돌려도 같은 파일을 다시 적용하지 않는다.
set -euo pipefail
cd "$(dirname "$0")/.."
# iCloud 충돌 사본("이름 2.sql")은 빼고, 진짜 마이그레이션 이름에는 공백이 없다
FILES=$(ls supabase/migrations/*.sql | grep -Ev ' [0-9]+\.sql$')
{
  echo "-- bbolog 전체 스키마(새 Supabase 프로젝트에 한 번만 실행). SQL Editor 에 전체를 붙여넣고 Run."
  echo "-- 직접 고치지 않는다: scripts/build-setup-all.sh 가 supabase/migrations/*.sql 로 만든다."
  echo "-- 이미 설치된 DB 는 scripts/db-migrate.sh 로 새 마이그레이션만 적용한다."
  echo "begin;"
  for f in $FILES; do
    printf '\n-- ===== %s =====\n' "$(basename "$f")"
    cat "$f"
  done
  printf '\n-- ===== 적용 기록 =====\n'
  echo "create table if not exists public._bbolog_migrations (name text primary key, applied_at timestamptz not null default now());"
  echo "alter table public._bbolog_migrations enable row level security;"
  echo "grant select on public._bbolog_migrations to service_role;"
  echo "insert into public._bbolog_migrations (name) values"
  printf '%s\n' $FILES | xargs -n1 basename | sed "s/.*/  ('&')/" | paste -sd, - | sed 's/,/,\n/g'
  echo "on conflict do nothing;"
  echo "commit;"
} > supabase/setup_all.sql
echo "supabase/setup_all.sql: $(printf '%s\n' $FILES | wc -l | tr -d ' ')개 마이그레이션"
