# 뚝딱 백엔드 전환 사전 분석 보고서 (Next.js/Supabase → Spring Boot)

- 작성일: 2026-12-01 · 기준 커밋: `08a55a1` (브랜치 `feat/photo-images-expert-copy`)
- 범위: **분석만 했다.** 코드·DB·배포 설정은 아무것도 바꾸지 않았다.
- 근거: 저장소 코드, `supabase/migrations/*.sql` 18개, `docs/DB_SPEC.md`, `.env.local`(변수 이름만 봤고 값은 보지 않음).
- **검증하지 못한 것:** 운영 DB에 직접 붙어 보지 못했다. `.env.local`에 `SUPABASE_DB_URL`이 없다. 그래서 운영 스키마가 마이그레이션 파일과 같다는 것은 아직 가정이다. §4.8에 읽기 전용 확인 쿼리를 적어 두었고, 실제 구현은 그 결과를 본 뒤에 시작해야 한다.

> 용어: 요청서의 `academy_id`는 이 DB에 없다. 학원은 `public.tenants`이고, 모든 학원 데이터는 **`tenant_id`** 로 나뉜다. 이 보고서에서 API 이름은 `academyId`로 쓰지만 DB 컬럼은 `tenant_id`를 그대로 쓴다(이름 바꾸기 없음).

---

## 1. 현재 아키텍처 진단

### 1.1 한 줄 요약
Next.js 15 App Router 앱 하나가 **화면 + BFF(백엔드)** 를 같이 맡고 있다. Vercel에 배포되어 있고, Supabase는 Auth와 Postgres로만 쓴다(Storage는 쓰지 않음). **브라우저는 Supabase를 직접 부르지 않는다.** 모든 데이터 접근은 `/api/*` Route Handler를 거친다. 이 점 덕분에 백엔드를 옮기기가 크게 쉬워진다.

```
[브라우저: React(Studio.tsx 등)] ──fetch /api/*──▶ [Next.js Route Handler (Vercel, Node)]
        │  localStorage / IndexedDB (UI 설정, 일러스트·사진)          │
        │                                                             ├─ supabaseUser()  : 쿠키 세션, RLS 적용
[Chrome 확장] ◀─postMessage─ 앱 페이지                                 ├─ supabaseAdmin() : service_role, RLS 우회
        └─▶ blog.naver.com 자동 붙여넣기                               ├─ Anthropic SDK (Sonnet 5.5 / Haiku 5.5)
                                                                      ├─ OpenAI Images (fetch)
                                                                      └─ Toss Payments API (fetch)
```

### 1.2 디렉터리 구조 (의미 있는 것만)
```
src/
  app/
    api/            Route Handler 32개 (아래 1.4)
    auth/           callback, google, signout (Supabase OAuth/PKCE)
    admin/ checkout/ login/ signup/ privacy/  페이지
    page.tsx        → components/Studio.tsx (SPA형 메인 화면)
  components/       화면(Studio 886줄, AdminView 747, PublishView 650, SettingsView 624 …)
  lib/
    supabase/server.ts  사용자/관리자 클라이언트, getSession(현재 학원 결정)
    requestCtx.ts       AI 요청용 학원 정보 로딩(getCtx), requireUser
    tenantDb.ts         TenantProfile/Settings/DocRecord ↔ DB 행 변환
    usage.ts            consume/refund/summary/logEvent
    rateLimit.ts        hit_rate_limit RPC(실패하면 메모리로 셈)
    adminAuth.ts, adminStats.ts, bank.ts, payments.ts
    llm.ts, pipeline.ts, prompts.ts, prompt/{common,tenant,verticals}.ts, humanize.ts
    render.ts, assemble.ts, quality.ts, checks.ts, richtext.ts   (서버와 브라우저가 같이 씀)
    imageRender.ts(894줄, Canvas), imageCopy.ts, photos.ts, idb.ts
    siteReader.ts       홈페이지 읽기(SSRF 방어, robots.txt)
  middleware.ts         세션 쿠키 갱신, SITE_PASSWORD Basic 인증
  config/               rules.ts(금지 표현), imageStyle.ts
supabase/migrations/    18개 SQL (커스텀 테이블 _bbolog_migrations 로 적용 기록)
supabase/tests/         RLS 격리·결제·유니크 SQL 테스트
scripts/                db-migrate.sh, test-supabase-isolation.mjs …
extension/              Chrome 확장(MV3)
tests/                  vitest 단위 테스트 5개
.github/workflows/ci.yml lint·typecheck·test·build
```
Server Actions(`"use server"`)는 **하나도 없다.**

### 1.3 Supabase를 부르는 위치
| 위치 | 클라이언트 | 용도 |
|---|---|---|
| 브라우저(components) | **없음** | Supabase JS를 import하지 않는다 |
| `middleware.ts` | anon + 쿠키 | 매 요청 세션 갱신(`auth.getUser`) |
| `lib/supabase/server.ts` `getSession` | 사용자(RLS) | 로그인 확인, `tenant_members`, `ebs_tenant` 쿠키로 현재 학원 결정 |
| `lib/tenantDb.ts`, `requestCtx.ts`, `/api/projects*`, `/api/tenant*`, `/api/me`, `/api/generate`(저장) | 사용자(RLS) | 학원·설정·글 읽기/쓰기 |
| `lib/usage.ts`, `rateLimit.ts`, `adminAuth.ts`, `adminStats.ts`, `bank.ts`, `/api/checkout*`, `/api/usage`, `/api/admin/*`, `/api/auth/*` | **service_role** | 사용량 차감, 결제, 운영자 기능, 로그인 아이디 조회 |
| `app/auth/*` | 사용자 | OAuth 시작, code→세션 교환, 로그아웃 |

### 1.4 API Route 전체 목록 (32개 + auth 3개)
| 경로 | 메서드 | 인증 | 하는 일 | 외부 호출 |
|---|---|---|---|---|
| `/api/me` | GET | 세션 | 사용자·학원 목록·현재 학원 정보/설정 | – |
| `/api/tenant` | POST | 세션(수정은 owner/admin) | 학원 등록(`create_tenant_for_user`) 또는 정보 저장 | – |
| `/api/tenant` | PATCH | owner/admin | 블로그 설정 저장 | – |
| `/api/tenant/select` | POST | 세션+소속 | 현재 학원 쿠키 변경 | – |
| `/api/tenant/analyze-site` | POST | 세션, IP당 30회/일 | 홈페이지 읽고 정보 추출 | 외부 웹, Claude |
| `/api/tenant/analyze-style` | POST | 세션, IP당 30회/일 | 기존 글 문체 분석 | 외부 웹, Claude |
| `/api/projects` | GET/POST | 세션+학원 | 글 목록(최대 200, **본문 포함**) / 가져오기 | – |
| `/api/projects/[id]` | PUT/DELETE | 세션+학원 | 자동 저장·발행 확인 / 삭제 | – |
| `/api/generate` | POST | 세션+학원, **글 차감** | 3단계 생성, NDJSON 스트림, 최대 300초 | Claude(+web_search) |
| `/api/refine` | POST | 세션, 150회/일 | 선택 문장 다듬기 | Claude |
| `/api/images/copy` | POST | 세션, 100회/일 | 이미지 문구 생성 | Claude Haiku |
| `/api/images/illustration` | POST | 세션, **이미지 차감(학원이 있을 때만)** | 일러스트 생성 → dataURL 반환 | OpenAI Images |
| `/api/rerender` | POST | **없음** | 하위 호환: 렌더링·품질 검사 | – |
| `/api/usage` | GET | 세션 | 남은 생성권·요금제·결제 수단 | – |
| `/api/events` | POST | 세션 | 허용된 이벤트만 기록 | – |
| `/api/status` | GET | **없음** | 모드·모델, `?check=1`이면 Claude 핑 | Claude |
| `/api/checkout` | POST/GET | owner/admin / 주문 소유 학원 | 주문 생성·조회(계좌 정보) | – |
| `/api/checkout/depositor` | POST | 세션 | 입금자명 입력 | – |
| `/api/checkout/confirm` | POST | 세션+주문 소유 | 토스 승인 → `activate_subscription` | Toss |
| `/api/deposits/webhook` | POST | Bearer 비밀값(24자 이상) | 입금 알림 자동 매칭 | – |
| `/api/auth/login` | POST | IP 30회/15분, 아이디 10회/15분 | 아이디→이메일 조회 후 로그인 | Supabase Auth |
| `/api/auth/signup` | POST | IP 5회/시간 | 가입 + profiles 행 | Supabase Auth |
| `/api/admin/{me,stats,payments,payments/[orderId],tenants/[id],reset}` | GET/POST/DELETE | platform_admins + 메일 확인 + 같은 출처 | 통계·입금 처리·학원 삭제·**전체 초기화** | – |
| `/auth/google`, `/auth/callback`, `/auth/signout` | GET/GET/POST | – | OAuth PKCE, 세션 교환, 로그아웃 | Supabase Auth |

### 1.5 AI 호출 위치
| 파일 | 모델 | 설정 |
|---|---|---|
| `lib/llm.ts` `generateJson` | `ANTHROPIC_MODEL` 기본 `claude-sonnet-5-5`, 가벼운 단계 `claude-haiku-5-5` | `messages.parse` + zod 구조화 출력 → 실패(400)하면 텍스트 JSON으로 최대 2회 재시도. max_tokens 최소 16000, effort `LLM_EFFORT`(기본 medium) |
| `lib/pipeline.ts` | runBrief(분석+기획, 필요하면 `web_search_20260209` max 2) → runDraft → runPolish(Haiku, low) | 실패한 단계부터 다시 시작(resume) |
| `/api/refine`, `/api/images/copy`, `/api/tenant/analyze-*` | Sonnet / Haiku | 프롬프트가 각 route 안에 문자열로 들어 있다 |
| `/api/images/illustration` | OpenAI `IMAGE_MODEL`(기본 gpt-image-2), quality low | `fetch` 직접 호출, base64 반환 |
| `lib/llm.ts` `pingApi` | 메인 모델, max_tokens 1 | `/api/status?check=1` |

토큰 사용량은 `console.info("[llm:usage] …")` 로그로만 남는다. DB에 쌓이지 않는다.

### 1.6 환경변수·키 관리
- Vercel 환경변수와 `.env.local`. 비밀값은 서버 코드에서만 읽고 `NEXT_PUBLIC_` 접두사를 붙이지 않는다(`.env.example`에 규칙이 적혀 있음).
- 서버 비밀값: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TOSS_SECRET_KEY`, `DEPOSIT_WEBHOOK_SECRET`, `BANK_ACCOUNT`/`BANK_NAME`/`BANK_HOLDER`, `SITE_PASSWORD`.
- 공개해도 되는 값: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_EXTENSION_URL`, `TOSS_CLIENT_KEY`.
- 설정값: `ANTHROPIC_MODEL`, `ANTHROPIC_LIGHT_MODEL`, `LLM_EFFORT`, `LLM_MODE`, `IMAGE_MODEL`, `IMAGE_QUALITY`, `TOSS_API_BASE`(개발에서만).
- 키를 돌려 바꾸는(rotation) 절차나 비밀값 관리 도구는 없다.

### 1.7 인증·권한
- **Supabase Auth**: 이메일+비밀번호(메일 인증 필요)와 Google OAuth(PKCE). 아이디 로그인은 서버가 `profiles.login_id`로 이메일을 찾아 `signInWithPassword`를 부르는 방식이다.
- 세션은 `@supabase/ssr` 쿠키(`sb-<ref>-auth-token`)에 있고 미들웨어가 갱신한다.
- 권한은 세 겹이다.
  1. Route Handler가 `getSession()` → `tenant_members.role`(owner/admin/editor)을 확인한다.
  2. Postgres RLS의 `is_member` / `is_tenant_admin` / `is_platform_admin`(security definer).
  3. 쓰기 권한 자체를 막는 GRANT. 사용량·구독·결제는 클라이언트가 쓸 수 없다.
- 운영자는 `platform_admins`에 등록되어 있고 메일 인증을 마친 계정이다.
- **editor 역할은 스키마에만 있다.** 초대 흐름이 없어서 실제로는 모두 owner다.

### 1.8 학원별 데이터 분리
- 학원 데이터 테이블에는 모두 `tenant_id`(FK, `on delete cascade`)가 있고 RLS가 켜져 있다.
- **한 계정이 여러 학원**을 가질 수 있다(`20261128000003`). 현재 학원은 httpOnly 쿠키 `ebs_tenant`로 고르고, 서버가 소속을 다시 확인한다. 소속이 아니면 첫 학원으로 돌아간다.
- **생성권은 계정 단위로 묶인다.** `account_tenants()`가 같은 owner의 학원들을 모으고, 사용량과 한도를 합산한다.
- 격리 검증 수단이 있다: `supabase/tests/rls_isolation.sql`, `scripts/test-supabase-isolation.mjs`.

### 1.9 "교육과정" 데이터
**교육과정 테이블은 없다.** 관련 데이터는 두 곳에 나뉘어 있다.
1. **코드 상수** `lib/prompt/verticals.ts`: 학원 유형 8개마다 콘텐츠 유형, 사실 확인이 필요한 유형, 구성, SEO 패턴, 추천 주제가 들어 있다. 서버 프롬프트와 **브라우저 작성 화면이 같이 import한다.**
2. **학원별 값** `tenant_content_settings.courses / subjects / grade_levels / academy_types / seo_keywords` (`text[]`).

`curriculum` 도메인을 새로 만든다면 1번을 코드에서 데이터(JSON 리소스 → 나중에 테이블)로 옮기는 일이 된다.

### 1.10 콘텐츠 생성과 템플릿 변환
```
주제·유형·메모 → getCtx(DB에서 학원 정보 + 최근 발행 글 5개)
 → consume_usage('content') ─실패하면→ 402
 → runBrief(분석+기획, 사실이 중요한 유형은 웹 검색) → runDraft → runPolish(윤문, 실패해도 계속)
 → assemble(제목 지역 표기·해시태그, 코드로 처리) → checkQuality(규칙 검사)
 → projects insert(RLS) → NDJSON으로 result 전송   (중간 오류 → refund)
```
- 변환/렌더링 코드(`render.ts`의 renderHtml/renderPlainText, `quality.ts`, `richtext.ts`, `settings.ts`)는 **서버와 브라우저가 같이 쓰는 TS**다. 브라우저도 편집할 때마다 직접 다시 렌더링한다(`/api/rerender`는 하위 호환용으로만 남아 있다).
- 이미지: 문구는 Claude가 만든다. 글자·로고는 **브라우저 Canvas**(`imageRender.ts`)가 그린다. 사진은 OpenAI가 만든다.

### 1.11 파일·이미지 저장
| 무엇 | 어디 | 문제 |
|---|---|---|
| 생성 일러스트, 학원 사진 보관함 | **브라우저 IndexedDB**(`idb.ts`, `photos.ts`) | 다른 기기·브라우저에서는 이미지가 사라진다 |
| 이미지 카드 문구·레이아웃 | `projects.image_items` (jsonb) | 픽셀 데이터는 서버에 없다 |
| 로고 | `tenant_brands.image_design.logo` 안에 **dataURL(최대 약 400KB)** | 설정을 읽을 때마다 같이 실려 온다 |
| `project_images` 테이블, `tenant_brands.logo_url` | 스키마만 있고 코드는 안 쓴다 | – |
| Supabase Storage / GCS | 쓰지 않음 | – |

---

## 2. 기술 부채와 위험 요소

### 2.1 코드에서 찾은 실제 문제 (이전 전후와 상관없이 고칠 대상)
| # | 심각도 | 내용 | 근거 |
|---|---|---|---|
| R1 | **높음** | 로그인은 했지만 **학원을 아직 등록하지 않은 계정**은 `/api/images/illustration`을 **차감 없이 계속** 부를 수 있다. `requireUser()`는 통과하고 `session.tenantId`가 없으면 `consume`을 건너뛴다. 호출 횟수 제한도 없다. OpenAI 비용이 그대로 노출된다. | `src/app/api/images/illustration/route.ts:405-419` |
| R2 | 중간 | `/api/status?check=1`은 인증 없이 실제 Claude 호출(1토큰)을 한다. | `src/app/api/status/route.ts` |
| R3 | 중간 | `/api/admin/reset`이 운영 환경에서 **모든 학원·결제·계정을 지울 수 있다.** 운영자 권한과 확인 문구로 막혀 있긴 하다. | `src/app/api/admin/reset/route.ts` |
| R4 | 중간 | **스키마 드리프트.** `DB_SPEC.md`에는 `unlimited` 요금제가 있는데 어떤 마이그레이션에도 없다(DB에서 직접 넣은 것으로 보인다). `DB_SPEC.md`의 일부 내용도 낡았다(체험 2편/6장 → 실제 20편/50장, "회원 1명 = 학원 1곳" → 유니크 인덱스 삭제됨). | `docs/DB_SPEC.md`, `20261128000002/3` |
| R5 | 중간 | 이미지가 서버에 남지 않는다(1.11). 데이터를 잃는 구조다. | `lib/idb.ts` |
| R6 | 낮음 | `refine`, `images/copy`, `analyze-*`는 호출 횟수 제한만 있고 생성권 차감이 없다. 하루 비용 상한은 정해져 있다. | 각 route |
| R7 | 낮음 | `consume_usage`가 같은 키로 다시 불렸을 때 돌려주는 `used`가 기간 조건 없이 전체 누적값이다. 표시만 틀리고 차감에는 영향이 없다. | `20261128000003` L65 |
| R8 | 낮음 | RLS상 회원이 자기 JWT로 PostgREST를 직접 부르면 `product_events`에 이벤트를 넣을 수 있다. 통계가 오염될 수 있다. `projects` 직접 쓰기도 자기 학원 안에서는 가능하다. | `events_insert` 정책 |
| R9 | 낮음 | 인덱스가 없는 FK: `payments.tenant_id`, `subscriptions.plan_id`, `usage_ledger.project_id/user_id`, `product_events.user_id/project_id`, `projects.created_by`, `project_images.tenant_id/source_id`. 학원 삭제(cascade) 때 순차 스캔이 된다. 지금 데이터 양에서는 영향이 작다. | 마이그레이션 |
| R10 | 낮음 | 쓰지 않는 테이블: `phone_verifications`(가입 방식 변경 후), `user_consents`(쓰는 코드 없음), `project_images`. | grep 결과 |
| R11 | 낮음 | `/api/projects` 목록이 본문(`draft` jsonb)까지 200개를 한 번에 읽는다. | `api/projects/route.ts` |

### 2.2 이전 자체의 위험
1. **세션 전달.** 지금은 Vercel 도메인의 쿠키 세션이다. Cloud Run(다른 도메인)은 그 쿠키를 읽을 수 없다. → Bearer 토큰으로 전달하는 설계가 필요하다(§5.1).
2. **RLS 우회 위험.** Spring이 `postgres` 계정으로 JDBC 접속하면 RLS가 전부 꺼진다. 그러면 테넌트 격리를 전부 애플리케이션 코드에만 맡기게 된다(§4.6).
3. **비즈니스 로직이 PL/pgSQL에 있다.** 사용량 잠금·합산, 결제 반영, 학원 생성. Java로 다시 짜다가 동시성 보장이 깨질 수 있다. → 함수를 그대로 호출한다.
4. **서버와 브라우저가 같이 쓰는 TS 로직**(render/quality/settings migrate/verticals). Java로 복제하면 두 구현이 서로 달라지는 버그가 생긴다.
5. **긴 스트리밍 요청**(최대 300초 NDJSON). Cloud Run의 요청 타임아웃, 동시성, 비용 설정에 영향을 준다.
6. **마이그레이션 도구가 둘이 된다**(`db-migrate.sh`+`_bbolog_migrations` vs Flyway).
7. 실제 사용자(테스트 학원)가 있다. 결제 경로가 잘못되면 돈 문제가 된다.

---

## 3. 백엔드 이전 대상 분류

우선순위: **P0** 기반, **P1** 먼저(위험 낮음), **P2** 핵심 가치, **P3** 마지막(위험 높음).

### A. 프론트엔드(Next.js/Vercel)에 남길 기능
| 기능 | 남기는 이유 |
|---|---|
| 모든 화면·편집기(DocEditor), 미리보기 렌더링(`render.ts`, `quality.ts`) | 편집할 때마다 브라우저가 즉시 다시 계산한다. 서버로 옮기면 지연이 생긴다 |
| 이미지 Canvas 렌더링(`imageRender.ts`), zip·GIF 내보내기 | 브라우저 API에 의존한다 |
| Chrome 확장 연동(postMessage), 네이버 글쓰기 열기 | 브라우저에서만 할 수 있다 |
| **로그인·가입·OAuth 콜백·로그아웃**(`/auth/*`, `/api/auth/*`), 미들웨어 세션 갱신 | Supabase SSR 쿠키 흐름이 Next와 묶여 있다. 옮겨서 얻는 것이 없다 |
| `SITE_PASSWORD` 게이트, 보안 헤더 | 화면 앞단에서 처리할 일이다 |
| UI 설정 localStorage, (당분간) IndexedDB 사진 보관함 | 사용자별 편의 기능이다. Storage를 도입한 뒤 옮긴다 |
| **BFF 프록시 Route Handler**(이전 기간 중) | 쿠키 세션 → Bearer로 바꿔 Spring에 전달한다. 롤백 스위치 역할도 한다(§5.1) |

### B. Spring Boot로 옮길 기능
| 기능 | 옮기는 이유 | 우선순위 |
|---|---|---|
| JWT 검증, 현재 사용자·학원 권한 확인 | 모든 API의 기반 | P0 |
| 헬스체크, 상태(`/api/status` 대체) | 운영 기반. R2도 같이 해결 | P0 |
| `GET /me`, 학원 목록·선택, 요금제·사용량 조회 | 읽기 전용이라 위험이 낮다. 전환 경로를 검증하는 첫 단계 | P1 |
| 글(projects) CRUD, 목록 페이지 처리 | 단순 CRUD이고 R11 개선 효과가 있다 | P1 |
| 학원 등록·정보·블로그 설정 저장 | `create_tenant_for_user` 호출, 역할 검사 | P1 |
| 이벤트 기록, 호출 횟수 제한 | 공통 기능 | P1 |
| **AI 생성 파이프라인**(generate·refine·image copy·illustration) | 실행 시간이 길다(Vercel 300초 제한). 비용 통제·재시도·관측을 한곳에서 하려는 것이 이전의 핵심 목적. R1·R6 해결 | P2 |
| 홈페이지·문체 분석(SSRF 방어 포함) | 외부 HTTP를 다룬다. 보안 경계를 한곳에 모은다 | P2 |
| 결제(주문·토스 승인·입금자명), 입금 웹훅 | 돈이 걸려 있다. 다른 기능이 안정된 다음 마지막에 | P3 |
| 운영자 API(통계·입금 처리·학원 삭제) | 운영자 화면 전용. `reset`은 **운영 환경에서 끈다**(R3) | P3 |
| (신규) 이미지 서버 저장(Storage 업로드·서명 URL) | R5 해결. 이전과 같이 설계한다 | P2~P3 |

### C. Supabase에 남길 기능
| 기능 | 남기는 이유 |
|---|---|
| **Auth**(사용자, JWT 발급, Google OAuth, 메일 인증) | 목표 아키텍처의 결정 사항. Spring은 검증만 한다 |
| **PostgreSQL 데이터 전체** | 데이터 이동 없음 |
| **RLS 정책** | Spring 쪽 검사가 빠졌을 때 막아 주는 두 번째 방어선(§4.6). PostgREST로 들어오는 직접 접근도 계속 막는다 |
| **PL/pgSQL 함수**(`consume_usage`, `activate_subscription`, `create_tenant_for_user`, `account_tenants`, `hit_rate_limit`) | 잠금과 원자성이 이미 검증되어 있다. Java로 다시 짜면 위험만 커진다 |
| 자동 백업/PITR | 관리형 기능 |
| (권장) Storage: 비공개 버킷 `tenant/<tenant_id>/…` | 스키마 주석(`logo_url`, `storage_path`)이 이미 이 구조를 전제로 한다. RLS와 같은 권한 모델을 쓸 수 있다 |

---

## 4. DB 구조와 ERD

### 4.1 ERD (마이그레이션 기준, `auth.users`는 Supabase 소유)
```mermaid
erDiagram
  auth_users ||--o| profiles : "1:1"
  auth_users ||--o| platform_admins : "1:1"
  auth_users ||--o| user_consents : "1:1"
  auth_users ||--o{ tenant_members : "N"
  tenants ||--o{ tenant_members : "N (owner/admin/editor)"
  tenants ||--|| tenant_brands : "1:1"
  tenants ||--|| tenant_content_settings : "1:1"
  tenants ||--o{ tenant_sources : "N"
  tenants ||--o{ projects : "N"
  projects ||--o{ project_images : "N (미사용)"
  tenant_sources |o--o{ project_images : "source_id"
  tenants ||--o{ subscriptions : "N"
  plans ||--o{ subscriptions : ""
  tenants ||--o{ payments : "N"
  plans ||--o{ payments : ""
  tenants ||--o{ usage_ledger : "N (append-only)"
  projects |o--o{ usage_ledger : "set null"
  tenants |o--o{ product_events : "N"
  projects |o--o{ product_events : "set null"
  payments |o..o{ deposit_events : "order_id(text, FK 없음)"

  tenants { uuid id PK; text name; text academy_type; text branch_name; text name_key UK "generated"; smallint onboarding_step; timestamptz onboarded_at; text subscription_status "표시용" }
  tenant_members { uuid id PK; uuid tenant_id FK; uuid user_id FK; text role; "UK(tenant_id,user_id)" }
  projects { uuid id PK; uuid tenant_id FK; uuid created_by FK; text topic; text content_type; jsonb draft; jsonb plan; jsonb image_items; text status; bool is_mock }
  subscriptions { uuid id PK; uuid tenant_id FK; text plan_id FK; text status; timestamptz started_at; timestamptz expires_at }
  payments { uuid id PK; uuid tenant_id FK; text plan_id FK; text order_id UK; int amount; text status; text provider; text deposit_tx_id UK }
  usage_ledger { uuid id PK; uuid tenant_id FK; text usage_type; int quantity; text idempotency_key "UK(tenant,type,key)" }
  plans { text id PK; int price; int content_limit "null=무제한"; int image_limit; int period_days; bool is_trial; bool active }
```
FK 관계가 없는 운영용 테이블: `deposit_events`, `admin_audit`, `rate_limits`, `phone_verifications`, `_bbolog_migrations`.

### 4.2 테이블별 역할
| 그룹 | 테이블 | 역할 | 쓰는 주체 |
|---|---|---|---|
| 계정 | `profiles` | 아이디·이메일(아이디로 가입한 회원만. 구글 가입자는 행 없음) | service_role |
| | `platform_admins` | 운영자 | DB 직접 |
| | `user_consents` | 분석 수집 동의(**쓰는 코드 없음**) | – |
| | `phone_verifications` | 휴대폰 인증(**사용 중단**) | – |
| 학원 | `tenants` | 학원. `name_key`(학원명+지점명) 유니크 | service_role 생성 / admin 일부 컬럼 수정 |
| | `tenant_members` | 회원↔학원, 역할 | service_role |
| | `tenant_brands` | 소개·SNS·강사 + `brand_guidelines`·`format_template`·`image_design`(jsonb) | owner/admin |
| | `tenant_content_settings` | 말투·독자·강좌·주제·SEO·금지 표현·문체 프로필·학년·유형 | owner/admin |
| | `tenant_sources` | 정보 출처, robots·동의 기록 | owner/admin |
| 콘텐츠 | `projects` | 글(본문은 jsonb 하나) | member |
| | `project_images` | AI 이미지 파이프라인용(**미사용**) | – |
| 과금 | `plans` | 체험·생성권 묶음·(운영) 무제한 | DB 직접 |
| | `subscriptions` | 학원이 가진 이용권. 여러 개가 쌓인다 | DB 함수 |
| | `payments` | 주문(토스/계좌이체) | service_role, DB 함수 |
| | `deposit_events` | 입금 알림(tx_id 유니크) | service_role |
| | `usage_ledger` | 사용 원장(+1/-1, 멱등 키) | DB 함수, service_role(환불) |
| 운영 | `product_events` | 제품 이벤트(dedupe_key) | service_role, (RLS상) 본인 |
| | `admin_audit` | 운영자 작업 기록 | service_role |
| | `rate_limits` | 호출 횟수 창 | DB 함수 |

### 4.3 tenant_id 기반 분리 상태
- `tenant_id`가 있고 RLS로 분리되는 테이블: `tenant_*`, `projects`, `project_images`, `subscriptions`, `payments`, `usage_ledger`, `product_events`.
- 전역 테이블: `plans`, `deposit_events`, `admin_audit`, `rate_limits`, `profiles`, `platform_admins`.
- **계정 단위로 합산되는 것:** 사용량·한도(`account_tenants`). Spring에서 "학원 권한"과 "계정 생성권"을 헷갈리면 안 된다.

### 4.4 인덱스와 외래키
- 있음: `tenant_members(user_id)`, `(tenant_id,user_id)` 유니크, `tenants(name_key)` 유니크, `tenant_sources(tenant_id,source_type)`, `projects(tenant_id,updated_at desc)`, `project_images(project_id)`, `subscriptions(tenant_id,started_at desc)`, `usage_ledger(tenant_id,usage_type,created_at)` + 멱등 유니크, `product_events(event_type,occurred_at)`, `(tenant_id,occurred_at)`, `payments(order_id)`, `payments(deposit_tx_id) partial unique`, `deposit_events(status,created_at)`.
- 없음: R9 목록. 그리고 최근 발행 글 조회(`projects where tenant_id, status='published_confirmed', is_mock=false order by published_confirmed_at`)를 받쳐 줄 인덱스. 지금 데이터 양에서는 급하지 않다. Flyway 도입 후 첫 번째 "추가만 하는" 마이그레이션 후보다(`create index concurrently`).
- 삭제 동작: 학원을 지우면 거의 모든 것이 cascade로 지워진다. `auth.users`를 지우면 멤버·프로필이 cascade로 지워지고, 작성자·사용자 FK는 set null이 된다.

### 4.5 RLS 정책과 보안 점검
| 테이블 | select | insert/update | delete | 평가 |
|---|---|---|---|---|
| tenants | member/platform admin | **컬럼 단위 GRANT** + admin | – | 좋음(구독 상태는 직접 못 바꾼다) |
| tenant_members | member | 없음(서버만) | – | 좋음 |
| tenant_brands/content_settings/sources | member | **owner/admin** | owner/admin | 좋음(`20261126` 이후) |
| projects/project_images | member | member | owner/admin | 의도대로. editor는 삭제 불가 |
| subscriptions/usage_ledger | member | 없음 | – | 좋음 |
| payments | owner/admin | 없음 | – | 좋음 |
| product_events | platform admin | 본인 user_id + 소속 | – | **R8**(통계 오염 가능) |
| plans | active이면 anon도 | 없음 | – | 좋음 |
| profiles/phone/deposit/admin_audit/rate_limits | GRANT 회수(서버만) | 〃 | 〃 | 좋음 |

추가 확인 사항:
- 모든 security definer 함수에 `set search_path = public`이 걸려 있다. 좋다.
- 서버 전용 함수는 `revoke … from public, anon, authenticated`로 막혀 있다. 좋다.
- `_bbolog_migrations`는 RLS가 켜져 있고 정책이 없다. API로 노출되지 않는다.
- **운영 DB에 실제로 적용된 정책은 §4.8 쿼리로 확인해야 한다.** 대시보드에서 직접 고친 내용이 있을 수 있다.

### 4.6 Spring에서 RLS를 어떻게 다룰지 (중요 결정)
| 선택지 | 내용 | 판단 |
|---|---|---|
| ① `postgres`/service_role 권한으로 접속, 앱에서만 검사 | 가장 단순하다. 대신 코드의 `where tenant_id` 하나만 빠져도 다른 학원 데이터가 샌다 | 비권장 |
| ② **전용 역할(BYPASSRLS 없음)로 접속하고, 트랜잭션마다 `set local role authenticated` + `set_config('request.jwt.claims', <JWT claims>, true)`** | PostgREST와 같은 방식이다. `auth.uid()`와 기존 RLS 정책이 그대로 동작한다. **앱 검사와 RLS의 이중 방어** | **권장(사용자 요청 경로)** |
| ③ 시스템 작업만 별도 커넥션(서버 권한) | 사용량 차감·결제·웹훅·운영자처럼 지금도 service_role이 하는 일 | ②와 같이 쓴다 |

구현 메모:
- Hibernate에서는 `@Transactional` 시작 시점의 커넥션 콜백(또는 AOP)으로 `set local`을 실행한다. 트랜잭션 밖에서 쿼리가 나가지 않게 OSIV는 끄고 `@Transactional(readOnly=true)`를 기본으로 둔다.
- Supavisor **transaction 모드**에서는 `set local`이 트랜잭션 안에서만 유효하므로 안전하다. 세션 수준 `set`은 쓰면 안 된다.
- `authenticated` 역할에는 지금 `grant`된 권한만 있다. 따라서 Spring 사용자 경로도 지금 PostgREST와 **같은 권한 범위**를 갖는다.

### 4.7 Spring Data JPA Entity 설계 시 주의사항
1. **`auth.users`는 엔티티로 만들지 않는다.** `UUID userId` 값만 들고 있는다. 사용자 정보가 필요하면 JWT claims를 쓴다.
2. **PK**: DB 기본값 `gen_random_uuid()`. `@Id @GeneratedValue(strategy = GenerationType.UUID)`(앱에서 생성)나 DB 생성 중 하나로 통일한다. `plans.id`는 `String`이다.
3. **`text[]`**: Hibernate 6의 `@JdbcTypeCode(SqlTypes.ARRAY) List<String>`. 기본값 `'{}'`가 있으니 null 대신 빈 리스트를 쓴다.
4. **`jsonb`**(`draft`, `plan`, `image_items`, `brand_guidelines` 등): `@JdbcTypeCode(SqlTypes.JSON)`. 구조가 프론트 TS 타입(`Draft`, `Settings`)에 묶여 있으므로 **처음에는 `JsonNode`로 그대로 통과시킨다.** 타입 레코드로 바꾸는 것은 나중에 한다(필드 하나라도 빠지면 데이터가 사라진다).
5. **생성 컬럼 `tenants.name_key`**: `@Column(insertable=false, updatable=false)`.
6. **check 제약 문자열**(`'published_confirmed'`, `'bank_transfer'` 등): 소문자·스네이크 형식이라 `@Enumerated(STRING)` 대신 `AttributeConverter`를 쓴다. 새 값을 추가할 때는 마이그레이션의 check와 같이 바꾼다.
7. **시간**: `timestamptz` → `OffsetDateTime`/`Instant`, `hibernate.jdbc.time_zone=UTC`. 프론트는 epoch ms를 쓰므로(`rowToDoc`) 변환을 DTO에서 한다.
8. **cascade는 DB에 맡긴다.** JPA `CascadeType.REMOVE`와 `orphanRemoval`은 쓰지 않는다. 양방향 컬렉션(`Tenant.projects`)도 만들지 않는다. 필요한 것만 단방향 `@ManyToOne(fetch=LAZY)`나 ID 필드로 둔다.
9. **`usage_ledger`, `admin_audit`, `deposit_events`, `payments` 이력은 `@Immutable`이나 insert 전용**으로 둔다. 수정 API를 만들지 않는다.
10. **비즈니스 함수는 그대로 호출한다**: `consume_usage`, `activate_subscription`, `create_tenant_for_user`, `account_tenants`, `hit_rate_limit` → `JdbcTemplate`/`SimpleJdbcCall`. 함수 결과가 `returns table`이므로 RowMapper를 쓴다.
11. **`ddl-auto=validate`**(운영은 `none`도 가능). `update`/`create`는 **절대 쓰지 않는다.**
12. 목록 조회는 projection(DTO)으로 `draft`를 빼고 읽는다(R11).
13. **pgJDBC + Supavisor transaction 모드**: `prepareThreshold=0`으로 서버 측 prepared statement를 끈다.

### 4.8 운영 스키마 확인 (읽기 전용 · 구현 전에 반드시 실행)
DB를 바꾸지 않는 조회만이다. 읽기 전용 계정이나 대시보드 SQL Editor에서 실행한다.
```sql
-- 1) 마이그레이션 적용 기록
select name, applied_at from public._bbolog_migrations order by name;
-- 2) 테이블·컬럼 (마이그레이션 파일과 비교)
select table_name, column_name, data_type, is_nullable, column_default
  from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position;
-- 3) RLS 정책
select tablename, policyname, cmd, roles, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2;
-- 4) 함수 정의 (마이그레이션과 같은지)
select p.proname, pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f';
-- 5) 요금제 행 (unlimited 등 수동으로 넣은 값)
select * from public.plans order by id;
-- 6) 인덱스
select indexname, indexdef from pg_indexes where schemaname = 'public' order by 1;
-- 7) 테이블 권한
select grantee, table_name, privilege_type from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon','authenticated','service_role') order by 2, 1;
```
또는 `pg_dump --schema-only --schema=public --no-owner` (읽기 전용. 스키마만 받는다).

### 4.9 Flyway baseline 전략
1. **현재 상태를 기록한다.** 4.8의 dump를 `db/baseline/2026-12-public-schema.sql`로 저장하고 `supabase/migrations` 18개를 순서대로 적용한 결과와 diff한다. 차이(예: `unlimited` 행)는 문서로 남기고, **필요하면 V2 이후 마이그레이션으로 코드화한다.** 운영 DB는 건드리지 않는다.
2. **`V1__baseline.sql`** = 확인된 public 스키마 + 시드(plans). **새 환경(로컬/스테이징/CI) 전용**이다. `auth` 스키마는 넣지 않는다(Supabase 소유).
3. **운영 DB에는 V1을 실행하지 않는다.** `baselineVersion=1`, `baselineOnMigrate=true`로 첫 실행 때 `flyway_schema_history`에 "baseline"만 기록한다. **DDL은 실행되지 않는다.** 히스토리 테이블은 PostgREST에 노출되지 않도록 **별도 스키마**(`flyway.defaultSchema=flyway_meta` 또는 `flyway.table`을 별도 스키마로)에 둔다. 이 한 번의 기록조차 운영 DB에 쓰는 일이므로, 실행 전에 백업을 확인하고 승인을 받는다.
4. 그 뒤로는 **V2부터 "추가만 하는" 변경**(expand/contract)만 한다. 컬럼 삭제와 이름 변경은 프론트·Spring이 모두 새 구조로 옮긴 뒤 별도 단계로 한다.
5. **도구는 하나만 쓴다.** 전환한 날부터 `scripts/db-migrate.sh`와 `supabase/migrations/`는 동결한다(읽기 전용 기록으로 보관). `_bbolog_migrations`는 지우지 않는다.
6. Flyway는 **앱 실행 시 자동으로 돌리지 않는다**(`spring.flyway.enabled=false`). CI의 별도 단계에서 마이그레이션 전용 역할로 실행하고, 운영 실행은 수동 승인을 거친다.
7. 함수 변경(`create or replace function`)은 반복 적용 가능한 `R__` 대신 **버전 파일**로 관리한다. 함수가 돈 계산에 쓰이므로 이력이 분명해야 한다.

---

## 5. REST API 설계안

### 5.1 공통 규칙
- 경로: `https://api.<도메인>/api/v1/...`. 시간은 ISO-8601 UTC 문자열로 주고받는다. 오류는 RFC 9457 `ProblemDetail` + 현재 앱이 쓰는 `code`(`QUOTA_EXCEEDED`, `DUPLICATE_TENANT`, `PAYMENT_UNAVAILABLE`)를 유지한다. 한국어 `error` 문구도 지금처럼 응답에 담는다(프론트 호환).
- **인증**: `Authorization: Bearer <Supabase access token>`. Spring Security OAuth2 Resource Server로 검증한다.
  - 서명 키: 새 Supabase 프로젝트는 **비대칭 키(JWKS: `https://<ref>.supabase.co/auth/v1/.well-known/jwks.json`)**, 예전 프로젝트는 **HS256 공유 비밀**이다. **어느 쪽인지 대시보드에서 확인한 뒤 정한다.** JWKS를 권장한다(Spring에 비밀값을 둘 필요가 없다).
  - 검증 항목: `iss = https://<ref>.supabase.co/auth/v1`, `aud = authenticated`, `exp`, `role = authenticated`. `sub`가 user_id다.
  - 주의: 지금 운영자 판별은 `email_confirmed_at`을 보는데, 이 값은 JWT에 없다. → 운영자 API는 Supabase Admin API(`/auth/v1/admin/users/{id}`)로 확인하거나, 운영자 등록 시점에 확인하는 것으로 정책을 바꾼다. **결정이 필요하다.**
- **학원 권한 검사**: 경로의 `{academyId}`(= `tenants.id`)마다 인터셉터가 `select role from tenant_members where tenant_id=? and user_id=?`를 실행하고, 결과를 요청 범위 `AcademyContext`에 담는다. 없으면 **404**(다른 학원이 있는지 알려 주지 않는다). 관리자가 필요하면 `@RequireRole(ADMIN)`으로 owner/admin만 허용한다. 이어서 같은 트랜잭션에서 RLS(§4.6)가 한 번 더 막는다.
- **프론트 연결(전환 기간)**: **기존 Next `/api/*` 경로를 그대로 둔다.** Route Handler 안에서만 "Spring으로 전달"로 바꾼다(`getSession()`으로 access token을 꺼내 Bearer로 붙이고, `BACKEND_ROUTES` 플래그로 경로마다 켜고 끈다). 이렇게 하면 화면 컴포넌트는 바꾸지 않아도 되고 CORS도 필요 없다. 플래그를 끄면 즉시 롤백된다. 안정된 뒤에 브라우저가 Spring을 직접 부르는 방식(CORS 허용 목록)은 선택 사항이다.
- 현재 학원 쿠키 `ebs_tenant`는 Next가 계속 관리한다. 프록시가 그 값을 경로의 `{academyId}`로 넣는다.

### 5.2 엔드포인트
표기: 🔓 공개, 🔑 로그인, 👥 학원 멤버, 🛡 학원 owner/admin, 👑 운영자, 🪝 웹훅 비밀값

**auth / me**
| Method | Endpoint | Request DTO | Response DTO | 권한 | 지금 대응하는 경로 |
|---|---|---|---|---|---|
| GET | `/api/v1/me` | – | `MeResponse{user{id,email}, academies[{id,name,role}]}` | 🔑 | `/api/me`(학원 상세는 아래로 분리) |

**academy**
| Method | Endpoint | Request | Response | 권한 | 지금 |
|---|---|---|---|---|---|
| POST | `/api/v1/academies` | `CreateAcademyRequest{profile: AcademyProfileDto, settings: BlogSettingsDto}` | `201 AcademyResponse{id}` / 409 `DUPLICATE_TENANT` | 🔑 | `/api/tenant` POST(create) |
| GET | `/api/v1/academies/{academyId}` | – | `AcademyDetailResponse{profile, settings, role}` | 👥 | `/api/me`의 tenant·settings |
| PUT | `/api/v1/academies/{academyId}/profile` | `AcademyProfileDto` (=TenantProfileSchema) | `204` | 🛡 | `/api/tenant` POST |
| PUT | `/api/v1/academies/{academyId}/settings` | `BlogSettingsDto` (=SettingsInputSchema) | `204` | 🛡 | `/api/tenant` PATCH |
| POST | `/api/v1/academies/{academyId}/site-analyses` | `SiteAnalysisRequest{url, consent:true}` | `SiteAnalysisResponse{checkedAt, robots, pages[], items[{field,value,evidence,url}]}` | 🛡 + 횟수 제한 | `/api/tenant/analyze-site` |
| POST | `/api/v1/academies/{academyId}/style-analyses` | `StyleAnalysisRequest{samples[≤3], urls[≤3]}` | `StyleAnalysisResponse{profile, excerpts[], read[], failed[]}` | 🛡 + 횟수 제한 | `/api/tenant/analyze-style` |

**curriculum**
| GET | `/api/v1/curriculum/verticals` / `/{academyType}` | – | `VerticalResponse{contentTypes[], factSensitiveTypes[], defaultTopics[], exampleTopics[] …}` | 🔓 | (지금은 TS 상수 import) |
|---|---|---|---|---|---|

**content**
| Method | Endpoint | Request | Response | 권한 | 지금 |
|---|---|---|---|---|---|
| GET | `/api/v1/academies/{academyId}/projects?status=&page=&size=` | – | `Page<ProjectSummary{id,title,topic,contentType,status,mock,publishedAt,updatedAt}>` | 👥 | `/api/projects` GET (**본문 빼고**) |
| GET | `/api/v1/academies/{academyId}/projects/{projectId}` | – | `ProjectDetail{…, plan, draft, images, regionIndex}` | 👥 | (신규. 지금은 목록에 본문까지 들어 있다) |
| POST | `/api/v1/academies/{academyId}/projects:import` | `ImportProjectsRequest{docs[≤200]: DocInput}` | `ProjectDetail[]` | 👥 | `/api/projects` POST |
| PATCH | `/api/v1/academies/{academyId}/projects/{projectId}` | `ProjectPatch{title?, draft?, plan?, images?[≤12], status?}` | `ProjectDetail` | 👥 | `/api/projects/[id]` PUT |
| DELETE | `/api/v1/academies/{academyId}/projects/{projectId}` | – | `204` | 🛡 (지금 RLS와 같음) | `/api/projects/[id]` DELETE |

**ai**
| Method | Endpoint | Request | Response | 권한 | 지금 |
|---|---|---|---|---|---|
| POST | `/api/v1/academies/{academyId}/generations` | `GenerateRequest{topic(2~200), contentType, memo?(≤500), resume?{analysis,plan}, regionIndex?}` | **`application/x-ndjson`** 스트림: `meta` / `stage` / `result{projectId, draft, plan, regionIndex, quality}` / `error{stage,message}`. 402 `QUOTA_EXCEEDED` | 👥 + 글 차감 | `/api/generate` |
| POST | `/api/v1/academies/{academyId}/refinements` | `RefineRequest{action, text(≤3000)}` | `{text, mock}` | 👥 + 150회/일 | `/api/refine` |
| POST | `/api/v1/academies/{academyId}/image-copies` | `ImageCopyRequest{topic, contentType, draft, targets?, auto?}` | `{mock, items[{kind, sectionIndex, copy}]}` | 👥 + 100회/일 | `/api/images/copy` |
| POST | `/api/v1/academies/{academyId}/illustrations` | `IllustrationRequest{scene, style, note, composition, colors[]}` | 1단계: `{dataUrl}` / Storage 도입 후: `{imageId, url(서명)}` | 👥 + **이미지 차감 필수**(R1 해결) | `/api/images/illustration` |

> `result`에서 `plainText`·`html`을 빼는 것을 권장한다. 렌더링은 지금도 브라우저가 다시 하므로 Java에 렌더러를 복제하지 않아도 된다. 다만 품질 검사(`quality`)는 서버 결과가 저장 상태에 쓰이는지 확인한 뒤 정한다. 처음에는 TS 응답과 같은 모양을 유지하고, 프록시가 Next에서 `renderHtml`로 채워 넣는 방법도 가능하다.

**usage / billing**
| Method | Endpoint | Request | Response | 권한 | 지금 |
|---|---|---|---|---|---|
| GET | `/api/v1/plans` | – | `PlanResponse[]`(활성, 체험 제외) | 🔓 | `/api/usage`의 plans |
| GET | `/api/v1/academies/{academyId}/usage` | – | `UsageSummary{plan, status, expiresAt, content{used,limit}, image{used,limit}}` | 👥 | `/api/usage` |
| GET | `/api/v1/payment-methods` | – | `{available, test, method: bank|card}` | 🔑 | `/api/usage`의 payment |
| POST | `/api/v1/academies/{academyId}/orders` | `CreateOrderRequest{planId}` | `{orderId, checkoutUrl}` (금액은 서버가 정함) | 🛡 | `/api/checkout` POST |
| GET | `/api/v1/orders/{orderId}` | – | `OrderResponse{…, bank?, depositorName, expiresAt, expired}` | 🔑 + 주문 학원 소속 | `/api/checkout` GET |
| PUT | `/api/v1/orders/{orderId}/depositor` | `{depositorName}` | `204` | 🛡 | `/api/checkout/depositor` |
| POST | `/api/v1/orders/{orderId}/confirm` | `{paymentKey, amount}` | `{ok, already?}` / 202 `pending` | 🔑 + 주문 학원 소속 | `/api/checkout/confirm` |
| POST | `/api/v1/webhooks/deposits` | `{txId, amount, depositorName, occurredAt?}` | `DepositResult` | 🪝 (JWT 없음, timing-safe 비교) | `/api/deposits/webhook` |
| POST | `/api/v1/events` | `{type(허용 목록), plan?, kind?}` | `{ok}` | 🔑 | `/api/events` |

**admin** (`/api/v1/admin/**`, 👑)
`GET /me`, `GET /stats?days=`, `GET /payments`, `POST /payments/{orderId}:confirm|:cancel`, `GET /academies/{id}`, `DELETE /academies/{id}`(확인 문구 + 감사 기록). **`reset`은 운영 프로필에서 엔드포인트를 등록하지 않는다.**

**ops**
`GET /actuator/health/liveness`, `/actuator/health/readiness`(DB 포함). `/actuator/**`의 나머지는 외부에 노출하지 않는다. OpenAPI는 `springdoc-openapi`로 `/v3/api-docs`와 `/swagger-ui`를 만들되 **운영 환경에서는 끈다**(또는 운영자 인증 뒤에 둔다).

### 5.3 스트리밍 구현 메모
- Java 21 **가상 스레드**(`spring.threads.virtual.enabled=true`)와 `StreamingResponseBody`(NDJSON)를 쓴다. 지금 프론트 파서를 그대로 쓸 수 있다.
- 요청 하나가 Claude를 최대 3번 부르고 최대 약 5분 걸린다. Cloud Run 타임아웃은 360초 이상으로 잡는다.
- 클라이언트가 연결을 끊어도 생성을 끝까지 진행할지, 중단하고 환불할지 정한다. 지금 동작은 `catch → refund`이고 연결이 끊겨도 서버 작업은 계속된다.

---

## 6. Spring Boot 프로젝트 구조 (Modular Monolith)

Gradle 단일 모듈, **도메인별 패키지**로 나눈다. 모듈 경계는 Spring Modulith(`@ApplicationModule`)나 ArchUnit 테스트로 강제한다. 마이크로서비스로는 나누지 않는다.

```
ddookddak-api/
  build.gradle.kts            (Java 21, Spring Boot 3.x, spring-boot-starter-{web,security,oauth2-resource-server,data-jpa,actuator,validation},
                               flyway-core + flyway-database-postgresql, postgresql, springdoc-openapi, sentry-spring-boot-starter-jakarta,
                               com.anthropic:anthropic-java, testcontainers-postgresql)
  src/main/java/com/ddookddak/
    DdookddakApplication.java
    common/        web(ProblemDetail 핸들러, 페이지), persistence(RLS 트랜잭션 설정, JSON/배열 타입), config, time
    auth/          JWT → CurrentUser, SecurityFilterChain, 운영자 판별(PlatformAdmin), 횟수 제한 키
    academy/       api/ application/ domain/(Tenant, TenantMember, TenantBrand, TenantContentSettings, TenantSource) infra/(SiteReader: SSRF 방어·robots)
    curriculum/    verticals(JSON 리소스 → VerticalCatalog), 콘텐츠 유형·사실 확인 유형 판단
    content/       api/ application/ domain/(Project, ProjectImage) — 글 CRUD, assemble(제목·해시태그), 저장
    ai/            infra/(AnthropicClient 래퍼, OpenAiImageClient), prompt/(템플릿), pipeline/(Brief→Draft→Polish), 구조화 출력 검증·재시도, 비용 로그
    usage/         consume/refund/summary(DB 함수 호출), product_events, rate_limits
    billing/       plans, orders(payments), TossClient, 입금 매칭(deposit_events), 웹훅, 운영자 입금 처리
  src/main/resources/
    application.yml, application-{local,staging,prod}.yml
    db/migration/  V1__baseline.sql, V2__…
    curriculum/verticals.json
    prompts/       (TS에서 옮긴 프롬프트 원문)
```

| 도메인 | 책임 | 의존해도 되는 도메인 |
|---|---|---|
| **auth** | 토큰 검증, 현재 사용자, 학원 역할 확인(AcademyContext), 운영자 확인 | – |
| **academy** | 학원 생성(`create_tenant_for_user`)·조회·수정, 블로그 설정, 출처 기록, 홈페이지·문체 분석(분석 자체는 ai 호출) | auth, ai, usage(횟수 제한) |
| **curriculum** | 학원 유형별 콘텐츠 팩(유형·구성·사실 확인 규칙·SEO), 학원별 과목·학년 조회 | – |
| **content** | 글 저장·조회·발행 확인, 생성 결과 조립·저장, (나중에) 이미지 메타·Storage | auth, academy(읽기), usage |
| **ai** | 모델 호출, 프롬프트, 3단계 파이프라인, JSON 스키마 검증, 재시도·타임아웃, 토큰·비용 기록. **DB를 직접 모른다** | curriculum |
| **usage** | 생성권 차감·환불·요약(계정 단위 합산), 이벤트 기록, 호출 횟수 제한 | – |
| **billing** | 요금제, 주문, 토스 승인, 계좌이체 매칭·웹훅, `activate_subscription` | usage(요약 조회만), auth |

생성 요청의 흐름: `content.GenerationController` → `usage.consume` → `academy.loadContext` → `ai.pipeline.run` → `content.save` → (오류) `usage.refund`. 이 orchestration은 content가 맡는다. 다른 도메인끼리는 공개 서비스 인터페이스로만 부르고 리포지토리를 직접 쓰지 않는다.

**AI SDK**: 공식 Java SDK `com.anthropic:anthropic-java`. 지금 TS 코드에서 쓰는 기능이 모두 Java SDK에 있다.
- 구조화 출력: `.outputConfig(MyRecord.class)` → `StructuredMessageCreateParams`
- effort: `OutputConfig.builder().effort(OutputConfig.Effort.MEDIUM)`
- 웹 검색: `WebSearchTool20260209`
- 프롬프트 캐시: `CacheControlEphemeral`

zod 스키마는 Java record + Jackson + Bean Validation으로 옮긴다. "구조화 출력 실패 → 텍스트 JSON 재시도" 흐름은 그대로 유지한다. 모델 ID·effort는 지금처럼 환경변수로 받는다(`claude-sonnet-5-5`/`claude-haiku-5-5`).

---

## 7. 클라우드 배포 구조 (Google Cloud Run)

### 7.1 전체 그림
```
사용자 ─▶ Vercel(Next.js: 화면 + 로그인 + BFF 프록시) ──Bearer JWT──▶ Cloud Run: ddookddak-api (asia-northeast3)
                                                                      │  Secret Manager(키) · Cloud Logging · Sentry
                                                                      ├─▶ Supabase Postgres (Supavisor pooler)
                                                                      ├─▶ Supabase Auth JWKS (공개키 캐시)
                                                                      ├─▶ Anthropic / OpenAI / Toss
은행 알림 서비스 ─▶ /api/v1/webhooks/deposits (Cloud Run)
```
- **리전**: Supabase 프로젝트 리전과 같은 곳으로 한다. 서울(ap-northeast-2)이면 `asia-northeast3`이다. **대시보드에서 확인이 필요하다.** 리전이 다르면 쿼리마다 왕복 지연이 생긴다.

### 7.2 Docker
```dockerfile
FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
COPY . .
RUN ./gradlew --no-daemon bootJar -x test

FROM eclipse-temurin:21-jre
RUN useradd -r -u 10001 app
WORKDIR /app
COPY --from=build /src/build/libs/*.jar app.jar
USER app
ENV JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75 -XX:+UseG1GC"
EXPOSE 8080
ENTRYPOINT ["java","-jar","/app/app.jar"]
```
- Cloud Run 설정(시작점):
  - 메모리 1GiB, CPU 1
  - **요청 타임아웃 360초**
  - 동시성 40(I/O 위주 + 가상 스레드)
  - 최소 인스턴스: 운영 1(JVM 콜드스타트 회피), 스테이징 0
  - **최대 인스턴스는 DB 커넥션 예산으로 정한다**(7.5)
  - 시작 프로브 `/actuator/health/readiness`, liveness 프로브 `/actuator/health/liveness`
- 콜드스타트를 더 줄여야 하면 Spring AOT/CDS를 검토한다(지금은 필요 없음).

### 7.3 GitHub Actions CI/CD
GCP 인증은 **Workload Identity Federation**으로 한다(서비스 계정 JSON 키를 쓰지 않는다).
```yaml
# .github/workflows/api.yml (스케치)
on: { push: { branches: [main], paths: ["api/**"] }, pull_request: { paths: ["api/**"] } }
jobs:
  test:      # Gradle test: Testcontainers Postgres + V1 baseline + RLS 격리 테스트(지금 rls_isolation.sql 이식)
  build:     # main만: docker build → Artifact Registry (태그 = git sha)
    needs: test
  migrate-staging:   # flyway migrate (스테이징 DB, 마이그레이션 전용 역할)
  deploy-staging:    # gcloud run deploy --image …:sha --no-traffic → 스모크 테스트 → 트래픽 100%
  migrate-prod:      # environment: production (수동 승인) · 실행 전 백업 확인 단계
  deploy-prod:       # --no-traffic 배포 → 스모크 → 10% → 100% (gcloud run services update-traffic)
```
- 이미지는 한 번만 빌드하고, 같은 sha를 스테이징 → 운영으로 승격한다.
- 지금 있는 `ci.yml`(Next)은 그대로 둔다.

### 7.4 환경 분리
| | local | staging | prod |
|---|---|---|---|
| Spring | `bootRun` + `.env` | Cloud Run `ddookddak-api-stg` | Cloud Run `ddookddak-api` |
| DB | Supabase CLI 로컬 또는 Testcontainers + V1 | **새 Supabase 프로젝트**(V1 baseline으로 생성, 가짜 데이터) | 기존 Supabase |
| 프론트 | `next dev` | Vercel Preview(`BACKEND_URL=stg`) | Vercel Production |
| 결제 | mock | 토스 test 키, 웹훅 비밀값 별도 | live |
| AI | `LLM_MODE=mock` 기본 | 실제 키(하루 한도가 낮은 별도 워크스페이스·키) | 실제 키 |
| GCP | – | 프로젝트 `ddookddak-nonprod` | 프로젝트 `ddookddak-prod`(IAM·비밀값 격리) |

지금은 Supabase 프로젝트가 하나다(테스트 학원이 운영 DB에 있다). **스테이징 Supabase를 만드는 일이 선행 조건이다.**

### 7.5 Supabase 연결과 커넥션 풀
- **Cloud Run → Supabase 직접 연결(`db.<ref>.supabase.co`)은 IPv6 전용**이다. Cloud Run에서 IPv6로 나가려면 Direct VPC egress와 듀얼스택 서브넷 설정이 필요하다. → **Supavisor pooler(IPv4)를 쓴다.**
  - 앱 런타임: **transaction 모드(6543)**. `prepareThreshold=0`. RLS 설정은 `set local`만 쓴다.
  - Flyway: **session 모드(5432)** 또는 직접 연결(DDL과 잠금에 필요).
- HikariCP: `maximumPoolSize=5`, `minimumIdle=1`, `connectionTimeout=5s`, `maxLifetime=10m`(pooler 유휴 종료보다 짧게).
  - 앱 연결 문자열에 `options=-c statement_timeout=15000`. 사용량 함수는 잠금을 쓰므로 짧게 둔다.
  - AI 호출 중에는 커넥션을 잡고 있지 않는다. **차감 트랜잭션 → 커밋 → AI 호출(트랜잭션 밖) → 저장 트랜잭션**으로 나눈다.
- 예산: `최대 인스턴스 × 5 ≤ pooler 클라이언트 한도 - Next(Vercel)가 쓰는 몫`. 한도는 Supabase 요금제(컴퓨트 크기)마다 다르므로 대시보드 Database Settings에서 확인한다. 예: 최대 인스턴스 10 → 50 커넥션.
- DB 역할:
  - `api_user`: 로그인 가능, BYPASSRLS 없음, `grant authenticated to api_user`, 서버 함수 실행 권한.
  - `api_system`: 지금 service_role이 하던 시스템 작업 전용. 필요한 테이블과 함수에만 권한을 준다.
  - `migrator`: DDL 전용.
  - **새 역할을 만드는 것 자체가 운영 DB 변경**이므로 승인을 받고 V2 마이그레이션으로 기록한다.

### 7.6 Secret Manager
| Secret | 사용처 | 비고 |
|---|---|---|
| `db-api-url`, `db-api-password` | 앱 런타임 | 사용자 경로(`api_user`) |
| `db-system-password` | 앱 런타임 | 시스템 경로 |
| `db-migrator-url` | CI 마이그레이션 단계만 | Cloud Run에는 주지 않는다 |
| `anthropic-api-key`, `openai-api-key` | ai | 환경마다 다른 키 |
| `toss-secret-key`, `deposit-webhook-secret`, `bank-account` | billing | |
| `sentry-dsn` | 공통 | |
| `supabase-jwt-secret` | auth | **HS256 프로젝트일 때만.** JWKS면 필요 없다 |
| `supabase-service-role-key` | (가능하면 쓰지 않음) | Auth Admin API(회원 삭제 등)가 Spring에 필요할 때만 |

- 연결: `gcloud run deploy --set-secrets=ANTHROPIC_API_KEY=anthropic-api-key:latest,...`. 운영에서는 `:latest` 대신 **버전 번호를 고정**하고, 키를 바꿀 때 새 리비전으로 배포한다.
- Cloud Run 서비스 계정에는 해당 비밀값에만 `roles/secretmanager.secretAccessor`를 준다.

### 7.7 헬스체크·로그·모니터링
- Actuator: liveness(프로세스), readiness(DB `select 1` + JWKS 캐시 로딩). 외부에는 `health`만 연다.
- 로그: **JSON 구조화 로그**(Spring Boot structured logging 또는 logstash encoder)를 stdout으로 내보내면 Cloud Logging이 읽는다. 필드는 `severity`, `traceId`, `userId`, `academyId`, `route`, `latencyMs`.
  - **본문·프롬프트·개인정보는 로그에 넣지 않는다**(지금 원칙 유지).
  - 지금 쓰는 `[llm:usage]`는 구조화 필드(model, effort, in/out/cache 토큰, 웹 검색 횟수)로 옮긴다.
- Sentry: `sentry-spring-boot-starter-jakarta`, `send-default-pii=false`, 요청 본문은 수집하지 않는다. 학원 ID는 태그로 단다.
- 알림(Cloud Monitoring): 5xx 비율, p95 지연, `QUOTA_EXCEEDED` 급증, AI 오류율, 웹훅 401 급증, DB 커넥션 대기.

### 7.8 장애 대응
| 상황 | 대응 |
|---|---|
| 새 리비전 오류 | `gcloud run services update-traffic --to-revisions=<이전>=100` (1분 안에) |
| Spring 전체 장애 | Next 프록시 플래그 `BACKEND_ROUTES`를 끄면 **기존 Next Route Handler로 즉시 복귀**. 이전 기간 동안 기존 핸들러를 지우지 않는 이유가 이것이다 |
| AI 제공자 장애·429 | SDK 재시도(기본 2회) + 단계별 타임아웃 → 실패 단계를 resume할 수 있게 응답 → **차감 환불**(지금 로직 유지). 오류율이 일정 이상이면 생성 버튼에 안내 표시 |
| DB(Supabase) 장애 | readiness 실패 → 트래픽 차단. 상태 페이지 확인. 차감·결제는 DB 함수가 원자적이므로 부분 반영이 없다 |
| 결제 반영 지연 | 지금처럼 202 `pending` + 재호출로 멱등 반영. 운영자 화면에서 수동 확인 |
| 웹훅 비밀값 유출 | 비밀값 교체 → 새 리비전 → 알림 서비스 설정 갱신. `deposit_events`로 의심 거래 확인 |
| 잘못된 마이그레이션 | forward-only로 복구 마이그레이션(V+1). 데이터 손상이면 PITR/백업 복원(아래) |

### 7.9 DB 백업과 복구
1. **Supabase 자동 백업**: 요금제마다 보존 기간과 PITR 지원 여부가 다르다. 대시보드에서 확인한다. 유료 학원을 받기 시작하면 PITR 애드온을 권장한다.
2. **추가 논리 백업**: 매일 GitHub Actions(또는 Cloud Run Job)에서 **읽기 전용 역할**로 `pg_dump --schema=public -Fc`를 실행하고, GCS 버킷(버전 관리·보존 30일·CMEK 선택)에 저장한다. `auth` 스키마는 Supabase 백업에 맡긴다.
3. **운영 마이그레이션 직전**: 수동 백업(대시보드) 또는 dump 확인을 CI 승인 조건으로 둔다.
4. **복구 연습**: 분기마다 백업을 스테이징 프로젝트에 복원하고 RLS 격리 테스트를 돌려 본다.
5. 원장류(`usage_ledger`, `payments`, `admin_audit`)는 지금처럼 고치지 않고 "보정 행 추가"로만 바로잡는다.

---

## 8. 단계별 마이그레이션 순서 (Strangler 방식)

각 단계는 **혼자 롤백할 수 있어야 한다.** 다음 단계로 넘어가는 기준은 "스테이징 검증 + 운영 1주 무사고"다.

| 단계 | 내용 | 운영 DB 변경 | 롤백 |
|---|---|---|---|
| **0. 준비** | §4.8 읽기 전용 스키마 확인, 드리프트 기록, JWT 키 방식 확인, Supabase 리전·요금제 확인, 스테이징 Supabase 생성, (현재 앱) R1·R2·R3 수정 결정 | 없음 | – |
| **1. 뼈대** | Spring 프로젝트, Security(JWT), health, OpenAPI, Sentry, Docker, CI/CD, 스테이징 배포. V1 baseline으로 스테이징 DB 생성 + RLS 격리 테스트 통과 | 없음 | 배포 중지 |
| **2. Flyway 기준선** | 운영에 baseline만 기록(DDL 없음). 필요하면 DB 역할 생성(V2, 승인 후) | 히스토리 테이블·역할 추가만 | 사용하지 않으면 영향 없음 |
| **3. 읽기 API** | me, academy 상세, plans, usage, projects 목록·상세. Next 프록시로 경로별로 켠다. **그림자 비교**(같은 요청을 두 번 보내 응답 diff, 로그만) | 없음 | 플래그 off |
| **4. 쓰기 API** | projects PATCH/DELETE/import, academy 생성·수정, events | 없음(기존 테이블) | 플래그 off |
| **5. AI** | generate(스트림), refine, image-copies, illustrations(**차감 필수**), site/style 분석. 프롬프트를 옮긴 뒤 **같은 입력의 출력 구조·규칙 검사 결과**를 TS 구현과 비교(mock 모드 골든 테스트 + 소량 실호출) | 없음 | 플래그 off |
| **6. 결제** | orders, confirm(토스 test 키로 스테이징 끝까지 검증), depositor, **웹훅 URL 전환**(알림 서비스 설정 변경, 한동안 기존 Next 엔드포인트도 유지) | 없음 | 플래그 off / 웹훅 URL 되돌리기 |
| **7. 운영자** | admin API(통계·입금·학원 삭제). reset은 이전하지 않는다 | 없음 | 플래그 off |
| **8. 정리** | 2~4주 안정 후 Next Route Handler를 프록시로만 남기고 로직 삭제, `service_role` 키를 Vercel에서 제거(로그인 아이디 조회만 남으면 그것도 Spring으로), `db-migrate.sh` 동결 | 없음 | git revert |
| **9. 개선(선택)** | Storage 이미지 저장(R5), 쓰지 않는 테이블 정리(expand/contract), 인덱스 추가(R9), curriculum 테이블화 | 추가 위주 | 마이그레이션 V+1 |

---

## 9. 예상되는 문제와 해결책

| 문제 | 해결 |
|---|---|
| 쿠키 세션을 Cloud Run이 읽지 못함 | Next BFF가 access token을 Bearer로 전달(§5.1). 토큰 만료는 미들웨어가 지금처럼 갱신 |
| JWT 서명 방식(HS256/JWKS)이 다름 | 시작 전에 확인. JWKS면 `jwk-set-uri`, HS256이면 Secret Manager 비밀값 + `NimbusJwtDecoder.withSecretKey` |
| 운영자 판별에 쓰던 `email_confirmed_at`이 JWT에 없음 | Auth Admin API로 확인, 또는 운영자 등록 정책으로 대체(결정 필요) |
| Spring이 RLS를 우회해 데이터 노출 | §4.6 ② 방식 + 학원 경로 인터셉터 + 격리 통합 테스트(학원 A 토큰으로 B 자원 → 404) |
| Supavisor transaction 모드에서 prepared statement 오류 | `prepareThreshold=0`. 세션 변수 대신 `set local` |
| IPv6 직접 연결 불가 | pooler 사용, 또는 Direct VPC egress 듀얼스택 |
| 커넥션 고갈(Cloud Run 스케일 아웃) | 최대 인스턴스 × 풀 크기 상한, AI 호출 중 커넥션 반납 |
| 300초 스트림이 끊김 | Cloud Run 타임아웃 360초, 프론트는 지금의 resume(완료 단계 재사용)으로 다시 시도 |
| PL/pgSQL 로직을 Java로 다시 짜다가 동시성 버그 | 다시 짜지 않고 함수 호출 |
| TS·Java 두 구현이 서로 달라짐(render/quality/verticals) | 렌더·품질은 프론트에 둔다. verticals는 Spring의 JSON을 하나뿐인 원본으로 두고 프론트가 API로 받는다(5단계 이후) |
| `draft` jsonb 구조를 Java가 바꿔 저장 | `JsonNode`로 그대로 통과 + 왕복 테스트(TS가 쓴 행을 Java가 읽고 다시 써도 바이트 단위로 같은 의미인지) |
| 프롬프트 이전 후 글 품질 저하 | 프롬프트 원문을 리소스로 그대로 옮기고, 골든 테스트·규칙 검사 통과율을 비교. 모델·effort 값 유지 |
| 스키마 드리프트로 Flyway 검증 실패 | §4.9 1단계에서 운영 dump 기준으로 V1 작성, Hibernate `validate`로 시작 시 확인 |
| Flyway 히스토리가 API로 노출 | 별도 스키마에 히스토리 테이블 |
| 비용 폭주(R1류) | 모든 비용 발생 API에 "차감 또는 일일 한도" 필수 규칙 + 테스트 |
| 웹훅 전환 중 입금 누락 | 전환 기간 동안 두 엔드포인트 모두 운영(같은 tx_id는 DB 유니크로 한 번만 처리) |
| 운영 데이터 실수 삭제 | `reset`을 운영에 올리지 않음, 삭제 API에 확인 문구·감사 기록 유지, 백업 |

---

## 10. 실제 구현을 시작하기 위한 작업 목록

**결정이 필요한 것 (사용자)**
- [ ] JWT 검증 방식 확인(대시보드 → Auth → JWT Keys: JWKS/HS256)
- [ ] 운영자 판별에서 이메일 인증 확인을 어떻게 할지
- [ ] Spring DB 접속 방식: §4.6 ②(RLS 유지) 채택 여부, DB 역할 생성 승인
- [ ] 스테이징 Supabase 프로젝트 생성, GCP 프로젝트 2개(nonprod/prod) 생성
- [ ] Supabase 리전·요금제(커넥션 한도, 백업·PITR) 확인 → Cloud Run 리전과 최대 인스턴스 결정
- [ ] 이미지 저장소: Supabase Storage(권장) vs GCS

**0단계 (현재 서비스 보호, 코드 수정 필요 · 별도 승인 후)**
- [ ] R1: `/api/images/illustration`에서 학원이 없는 계정 차단(또는 차감 필수)
- [ ] R2: `/api/status?check=1`을 운영자 전용으로
- [ ] R3: 운영 환경에서 `/api/admin/reset` 비활성화 플래그
- [ ] `docs/DB_SPEC.md` 낡은 내용 갱신(체험 한도, 멤버 유니크, unlimited 행 출처)

**스키마 확인 (읽기 전용)**
- [ ] §4.8 쿼리 실행 → 결과를 `docs/db/prod-schema-2026-12.sql`로 보관
- [ ] 마이그레이션 18개 적용 결과와 diff → 드리프트 목록 작성
- [ ] `V1__baseline.sql` 작성, 빈 Postgres(Testcontainers)에서 V1 + `supabase/tests/*.sql` 통과 확인

**Spring 뼈대**
- [ ] `api/` 디렉터리(또는 별도 저장소) 결정, Gradle 프로젝트 생성(Java 21, Boot 3.x)
- [ ] 패키지 7개 + common, ArchUnit/Modulith 경계 테스트
- [ ] Security: resource server, `CurrentUser`, `AcademyContext` 인터셉터, 404 정책
- [ ] RLS 트랜잭션 설정(`set local role` + claims) + 격리 통합 테스트
- [ ] JPA 엔티티: tenants, tenant_members, tenant_brands, tenant_content_settings, tenant_sources, projects, plans, subscriptions, payments(읽기), usage_ledger(읽기)
- [ ] DB 함수 호출 래퍼: consume/refund/summary/account_tenants/create_tenant/activate/hit_rate_limit
- [ ] ProblemDetail 오류 형식(기존 `code`·`error` 유지)
- [ ] Actuator, 구조화 로그, Sentry, springdoc(운영 비활성)

**배포**
- [ ] Dockerfile, Artifact Registry, Cloud Run 서비스 2개(stg/prod), 서비스 계정
- [ ] Secret Manager 비밀값 등록(환경별), Workload Identity Federation
- [ ] GitHub Actions: test → build → migrate(stg) → deploy(stg) → 승인 → migrate(prod) → deploy(prod, 점진 트래픽)
- [ ] 일일 `pg_dump` → GCS 작업, 복구 연습 절차서

**전환**
- [ ] Next에 `BACKEND_URL`, `BACKEND_ROUTES` 플래그와 공통 프록시 함수 추가(경로별 전환)
- [ ] 3단계 읽기 API + 그림자 비교 로그
- [ ] 4단계 쓰기 API
- [ ] 5단계 AI: 프롬프트 리소스 이전, Java SDK 구조화 출력·effort·web_search, NDJSON 스트림, 차감·환불, 골든 테스트
- [ ] 6단계 결제: 토스 test 키로 스테이징 끝까지 검증, 웹훅 이중 운영 후 전환
- [ ] 7단계 운영자 API
- [ ] 8단계 정리: Next 핸들러 로직 제거, Vercel에서 service_role 제거, `db-migrate.sh` 동결

---
### 부록: 이번 분석에서 하지 않은 것
- 운영 DB 접속·조회, Supabase 대시보드 설정(JWT 키, 리전, 요금제, Auth 설정) 확인
- 실제 트래픽·비용 수치 측정(로그 `[llm:usage]` 집계)
- 컴포넌트 단위 정밀 검토(화면 쪽은 API 호출 위치만 확인)
