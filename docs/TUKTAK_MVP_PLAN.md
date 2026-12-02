# 뚝딱이 MVP 개편 — 기존 시스템 분석 및 구현 계획 (초·중등 영어 / 성동구 행당동)

작성일 2026-12-01 · 상태: **승인 대기** (아래 '결정 필요' 5건 확인 후 DB 마이그레이션·구현 시작)

---

## 1. 기존 프로젝트 분석 결과

### 1-1. 기술 스택
| 구분 | 현재 | 비고 |
|---|---|---|
| 프론트 | Next.js 15 (App Router) + React 19 + Tailwind 4, 단일 SPA `Studio.tsx`(해시 라우팅) | 화면: Compose / Editor / Publish / Settings / Onboarding / Admin |
| 백엔드 | Next.js API Routes (`src/app/api/*`, Node runtime) | 별도 서버 없음. **Spring Boot 도입은 권장하지 않음**(아래 5장) |
| DB | Supabase Postgres, 마이그레이션 `supabase/migrations/*.sql` + `scripts/db-migrate.sh` | RLS: `is_member(tenant_id)` / `is_tenant_admin` |
| AI | `@anthropic-ai/sdk`, 본문 `claude-sonnet-5-5`, 윤문 `claude-haiku-5-5` | 구조화 출력(zod), 프롬프트 캐시는 실측 적중 0으로 꺼 둠 |
| 테스트 | vitest, SQL 테스트(`supabase/tests`) | |

### 1-2. 스펙 용어 ↔ 기존 테이블 매핑 (재사용)
| 스펙 | 기존 | 재사용 방식 |
|---|---|---|
| academy / academy_id | `tenants` / `tenant_id` | 그대로 사용. 새 테이블도 `tenant_id` + 기존 RLS 함수 |
| 학원 기본정보(위치·학년·특징·강사·교재) | `tenants`, `tenant_content_settings`(grade_levels, courses, features, target_audience…) | 온보딩 값 재사용, 중복 입력 없음 |
| content | `projects` (draft/plan jsonb, status, published_confirmed_at) | 컬럼 추가만(근거·모델·토큰 요약) |
| 이미지/템플릿 | `project_images`, `projects.image_items`, Canvas 템플릿 `clip/folder/bubble` (`src/lib/imageRender.ts`) | 템플릿 슬롯 매핑에 그대로 사용 |
| 사용량 | `usage_ledger`, `product_events` | 생성권 차감은 그대로, AI 호출 로그는 신규 테이블 |

### 1-3. 현재 글 생성 흐름과 API 호출 수 (`/api/generate`)
1. `runBrief` — 분석+기획 1회(Sonnet). 사실 확인이 필요한 유형이면 **web_search 최대 2회**
2. `runDraft` — 본문 1회(Sonnet)
3. `runPolish` — 윤문 1회(Haiku) ← **별도 윤문 호출**
4. 이미지 문구 `/api/images/copy` — 이미지 카드 문구 1회 이상(LLM)

→ 글 1편당 LLM 3~4회 + 웹 검색 0~2회. 토큰은 `console.info`에만 남고 DB 기록 없음.

### 1-4. 에셋
- 프로젝트 안에 `getty-exports/` **없음**. `~/night-lab/assets/getty/`에 유사 자료 발견:
  - PPTX 21개 덱을 슬라이드 레이어로 분해한 것(`deck.json`, `slide-NN/layers.json` + `NN_img_Picture-N.png`)
  - 이미지 1,911장(png 1,551 / jpeg 360), 39MB, **내용 중복 303장**
  - 파일명이 `Picture-6` 수준이라 **파일명·경로로 분류 불가** → 메타데이터는 이미지 분석(비전) 1회가 필요
  - 레이어 조각(배경, 텍스트 바, 장식 컷아웃)이 섞여 있어 '블로그 이미지'로 쓸 수 있는 건 일부
- 학원 사진 보관함은 브라우저 IndexedDB 전용(`src/lib/photos.ts`)

---

## 2. 데이터 출처 조사 결과

### 2-1. 국가 교육과정 (2022 개정)
| 항목 | 결과 |
|---|---|
| 원문 | 교육부 고시 제2022-33호 [별책 14] 영어과 교육과정 (NCIC 배포 PDF) |
| 제공 형식 | PDF 다운로드(`ncic.re.kr/inv/org/download.do?year=2022&seq=…`). **공개 API 없음**. 목록은 JS로 로딩되어 영어과 seq를 자동으로 찾지 못함(수학과 별책 8은 내려받아 텍스트 추출·파싱 가능함을 확인) |
| 구조 | 학년군(초3~4, 초5~6, 중1~3) → 영역(이해/표현) → 성취기준 `[4영01-01]` + 성취기준 해설 + 적용 시 고려 사항 + 기본 어휘표 |
| 적용 시기 | 초3·4, 중1: 2025-03-01 / 초5·6, 중2: 2026-03-01 / **중3: 2027-03-01** (2026학년도 중3은 아직 2015 개정) |
| 권리 | 고시 본문은 저작권법 제7조(법령·고시 = 비보호저작물). 단, PDF에 공공누리 표시 없음, **NCIC 이용약관 제15·17조는 사이트 자료의 상업적 이용·복제를 사전 승인 사항으로 규정** → 결정 필요 ③ |

학교급 주의: 국가 교육과정은 **중학교 1~3학년을 한 학년군**으로 제시합니다. 학년별(중1/중2/중3) 배치는 교과서(출판사)마다 다르므로, 학년 연결은 '교과서 단원' 데이터로만 하고 공식 원문처럼 표시하지 않습니다.

### 2-2. 학교 데이터
| 항목 | 출처 | 상태 |
|---|---|---|
| 학교 기본정보 | NEIS 교육정보 개방 포털 `schoolInfo` | **실제 조회 확인**: 서울행당초(7134113), 행당중(7134142) 등 |
| 학사일정(지필평가 기간) | NEIS `SchoolSchedule` | 키 없이 5건 샘플만 반환 → **인증키 필요**(무료, 사용자가 발급) |
| 교과별 평가계획(반영 비율·서술형 비율) | 학교알리미 공시 / 학교 홈페이지 | 학교마다 형식이 달라 수동 등록 |
| 시험 범위 | 학교 홈페이지 가정통신문 | 수동 등록, 출처 URL 필수 |
| **기출 시험지·문항** | 공개 출처 없음. 저작권은 학교·출제 교사 | **파일럿 학원이 제공한 자료만, `TENANT_PRIVATE`로** |

→ 학교 시험 분석형 추천은 실제 자료가 들어오기 전까지 `UNVERIFIED`로 표시하고, AI가 출제 경향을 만들어 쓰지 않도록 프롬프트에서 막습니다.

---

## 3. DB 구조 (신규 테이블 — 기존 테이블은 컬럼 추가만, 삭제·변경 없음)

```
curriculum_versions ─< curriculum_subjects ─< curriculum_units ─< achievement_standards
   (개정·적용시기·출처·수집일·data_version)  (학교급·학년군·과목·학년별 적용일)   (영역·단원)       (code, original_text[수정 불가 트리거], official_commentary, ai_explanation, source_url, source_page)
                                                     └─< learning_elements (기본 어휘·언어 형식 등)
                                                     └─< evaluation_guides (적용 시 고려 사항·평가 유의점, kind 구분)

schools (NEIS 코드, 학교급, 주소, 홈페이지) ─< school_events (학년도·학기·지필평가 기간, source_url)
   └─< exam_materials (tenant_id nullable, 학년도·학년·학기·시험종류, textbook/publisher, exam_scope,
                       source_type, storage_path, rights_status, visibility PUBLIC|TENANT_PRIVATE|INTERNAL_ONLY,
                       retention_until, verified_at)
          ├─< exam_questions (번호, 형식, 영역 태그 text[], 난이도, related_standard_id, analysis_status)
          └─< exam_analysis_runs (model, analysis_version, status) ─< exam_analysis_results
                 (비율·분포·반복유형, 항목별 evidence: OBSERVED(자료에서 확인) / INFERRED(AI 추론), evidence_status)

tenants ─< academy_programs (프로그램·대상학년·강점, 학원 입력값만)
        ─< academy_curricula (학교급·학년·교재·단계·목표·수업방식)
        ─< academy_school_targets (school_id, target_grade, priority)
        academy_curricula >─< achievement_standards  (academy_curriculum_standards)

content_topics (유형·학년범위·학부모 관심사·마케팅 목적·권장 구성·권장 시기[월 배열]) >─< achievement_standards
content_plans (tenant_id, topic_id, school_id, exam_analysis_result_id, 점수 S/C/T/P/M, 추천 이유,
               evidence_summary, evidence_status, 제목·키워드·구성, status draft|approved|used, project_id)
   >─< 근거 연결 content_plan_evidence (kind: standard|exam_result|school_event|academy_curriculum, ref_id)

ai_call_logs (tenant_id, project_id, plan_id, request_type, model, input/output/cache 토큰, total, estimated_cost,
              latency_ms, web_search_requests, created_at)
projects + 컬럼: content_plan_id, generation_meta jsonb(사용한 근거 id 목록, 모델, 토큰 합계)

asset_images (sha256, file_path, width/height/format, category/subject/mood/usage[], tags[],
              is_usable, analyzed_by, analyzed_at) — 인덱스 1회 구축, 변경 파일만 재분석
```

RLS: 국가 교육과정·학교·`visibility=PUBLIC` 자료는 로그인 사용자 읽기 전용, 쓰기는 플랫폼 관리자.
`TENANT_PRIVATE` 시험 자료·분석·학원 커리큘럼·기획안은 `is_member(tenant_id)`만. 원본 파일은 Storage `tenant_id/` 폴더, 메타데이터와 분리. 삭제 요청 시 원본+문항+분석 cascade.

마이그레이션 영향: 신규 테이블 16개 + `projects` 컬럼 2개 추가(nullable). 기존 데이터·API 변경 없음. 롤백은 신규 테이블 drop으로 가능.

---

## 4. 추천 엔진 (규칙 기반, LLM 호출 없음)

`Score = 0.30S + 0.25C + 0.20T + 0.15P + 0.10M` (각 0~100)
- **S** 학교·시험: 대상 학교의 다가오는 지필평가(school_events) 45일 이내 +, 검증된 시험 분석 있으면 +. 자료 없으면 0(근거 없이 점수 안 줌)
- **C** 학원 커리큘럼: 주제 성취기준과 `academy_curriculum_standards` 겹침, 대상 학년 일치
- **T** 시즌: 현재 월 ∈ `recommended_months`, 시험 4주 전/직후, 방학 전 등
- **P** 학부모 관심사: 주제의 관심사 태그 × 학원 대상 학년의 관심사
- **M** 마케팅 목적: 사용자가 고른 목적과 일치

evidence_status: 근거가 모두 DB에서 확인되면 VERIFIED, 일부면 PARTIAL, 없으면 UNVERIFIED. 추천 이유 문장은 **코드가 DB 값으로 조립**(AI 작성 아님).

---

## 5. API (기존 Next.js 라우트 확장 — 신규 서버 도입 안 함)

Spring Boot는 인증(Supabase 세션)·사용량 차감·RLS·배포(Vercel)를 모두 이중화하게 되어 MVP 범위를 넘습니다. 스펙의 도메인 구분은 `src/lib/{curriculum,school,exam,marketing}.ts` 모듈로 유지합니다.

| 신규/변경 | 경로 |
|---|---|
| 신규 | `GET /api/curriculum/standards?level&grade&domain` |
| 신규 | `GET /api/schools`, `GET /api/schools/[id]` (events·exams 포함) |
| 신규 | `POST/GET /api/exam-materials`, `POST /api/exam-materials/[id]/analyze` |
| 신규 | `GET/POST /api/academy/curricula`, `/api/academy/programs`, `/api/academy/schools` |
| 신규 | `GET /api/content/recommendations`, `POST/PATCH /api/content-plans`, `POST /api/content-plans/[id]/approve` |
| 변경 | `POST /api/generate` — `planId`가 오면 DB 근거로 본문 1회 생성 |
| 변경 | `GET /api/usage` — 토큰·비용 집계 추가 |
| 관리자 | `/admin`에 교육과정 버전·학교·시험자료 수동 등록·검증 |

---

## 6. 생성 흐름과 호출 수 (변경 후)

| 단계 | 기존 | 변경 후(추천 주제 경로) |
|---|---|---|
| 주제 정하기 | 사용자가 직접 입력 | DB 규칙 추천(LLM 0회) |
| 기획안 | 분석+기획 1회 + 웹 검색 0~2회 | 기획안 1회, **웹 검색 0회**(DB 근거만 전달). 사용자가 확인·수정 |
| 본문 | 본문 1회 + 윤문 1회 | 본문 1회(윤문 규칙을 본문 프롬프트에 통합, title·sections·summary·keywords·image_tags·template_data·evidence_references 한 JSON) |
| 이미지 문구 | `/api/images/copy` LLM | 본문의 `template_data`를 재사용(LLM 0회) |
| 합계 | LLM 3~4회 + 검색 0~2회 | **LLM 2회 + 검색 0회** |

직접 입력 경로는 기존 그대로 둡니다(품질 회귀 방지). 모든 호출은 `ai_call_logs`에 실제 응답 usage로 기록합니다.

프롬프트에 넣는 데이터: 선택 학년군의 관련 성취기준 2~5개(원문+코드+출처), 해당 학교 시험 분석 요약(검증 상태 포함, 원본 문항 원문 미포함), 학원 커리큘럼·프로그램 1~3개, 주제의 권장 구성. 교육과정 전체·무관 단원은 넣지 않습니다.

---

## 7. 이미지 에셋 매칭

1. 스캔: 파일 경로·크기·포맷·sha256 → 중복 제거(303장), 너무 작은 조각(예: 짧은 변 < 300px)·텍스트 바 제외 후보 표시
2. 메타데이터: 남은 이미지에 비전 모델 1회(저가 모델, 저해상도 썸네일) → category/subject/mood/usage/tags. 결과는 `asset_images`에 저장, sha256이 같으면 재분석 안 함
3. 매칭: 본문 `image_tags` + 콘텐츠 유형 + 학교급 + 소제목 키워드로 태그 겹침 점수 → 슬롯별 후보 3개. 점수가 기준 미만이면 자동 삽입하지 않고 선택 UI
4. 템플릿: 기존 `clip/folder/bubble` 캔버스 템플릿의 슬롯(배경 사진·제목·요점·항목)에 `template_data`를 필드 매핑. 이미지 로드 실패 시 기존 배경 그대로 렌더(깨진 이미지 없음)

---

## 8. 결정 필요 (구현 전)

1. **Getty 에셋 라이선스**: `~/night-lab/assets/getty`가 스펙의 `getty-exports/`가 맞는지, 그리고 여러 학원에 배포되는 SaaS에서 블로그 이미지로 재사용할 수 있는 라이선스인지. Getty 스톡은 보통 구매 계정·용도에 묶여 있어, 확인 전에는 서비스에 넣지 않는 것을 권합니다.
2. **시험 자료**: 파일럿 학원이 제공할 실제 시험지·시험 범위 자료가 있는지(학교·학년·학기, 이용 동의 범위). 없으면 학교 시험 분석 데이터는 0건으로 시작합니다.
3. **교육과정 원문 이용**: 고시 본문(비보호저작물)으로 보고 원문 저장·인용(출처 표기)하는 방식으로 갈지, NCIC/평가원 사전 확인 후 진행할지.
4. **NEIS 인증키**: open.neis.go.kr에서 무료 발급 후 `.env.local`에 `NEIS_API_KEY`로 넣어 주세요(학사일정 전체 조회용).
5. **DB 접속**: `.env.local`에 `SUPABASE_DB_URL`이 없어 마이그레이션을 실행할 수 없습니다. 넣어 주시거나, 생성한 SQL을 SQL Editor에서 직접 실행해 주셔야 합니다.

## 9. 구현 순서 (승인 후)

1. 마이그레이션(신규 테이블·RLS) + SQL 테스트
2. 영어과 원문 수집·파싱 → 성취기준 시드(초3~4·5~6·중1~3), 기본 어휘표
3. 성동구 대상 학교 등록(NEIS) + 학사일정 지필평가 기간
4. 학원 커리큘럼·프로그램·대상 학교 입력 UI(온보딩 값 재사용)
5. 콘텐츠 주제 시드 + 추천 API + 추천 화면
6. 기획안 생성·수정·승인 → 본문 1회 생성, 근거·토큰 저장
7. 에셋 인덱스(라이선스 확인 후) + 템플릿 매핑
8. 시험 자료 등록·분석(자료 확보 후)
9. 전체 테스트, 토큰·비용 측정, 완료 보고
