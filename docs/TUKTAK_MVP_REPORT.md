# 뚝딱 MVP 개편 — 완료 보고 (초·중등 영어 / 성동구)

작성일 2026-12-02 · 브랜치 `feat/photo-images-expert-copy` · 계획: [TUKTAK_MVP_PLAN.md](TUKTAK_MVP_PLAN.md)

> **한 줄 요약** — 교육과정·학교·학원 데이터를 DB에 쌓고, 그 DB만으로 주제를 추천하고(LLM 0회), 기획안 1회 + 본문 1회로 글을 만든다(웹 검색 0회). 데이터와 각 기능은 실제 Supabase·실제 API로 검증했지만, **로그인한 브라우저에서 새 흐름 전체(추천 → 기획안 → 본문 → 이미지 → 시험 자료)를 끝까지 돌려 본 기록은 아직 없다**(아래 15장).

---

## 1. 기존 프로젝트 분석 결과

| 구분 | 내용 |
|---|---|
| 프론트 | Next.js 15 App Router + React 19 + Tailwind 4, 단일 SPA(`Studio.tsx`, 해시 라우팅) |
| 백엔드 | Next.js API Routes(Node). 별도 서버 없음 → Spring Boot 는 도입하지 않고 기존 라우트를 확장 |
| DB | Supabase Postgres + RLS(`is_member`/`is_tenant_admin`), 마이그레이션은 `scripts/db-migrate.sh` |
| AI | `@anthropic-ai/sdk`, 본문 `claude-sonnet-5-5`, 윤문 `claude-haiku-5-5`, 구조화 출력(zod) |
| 기존 글 생성 | 분석·기획 1회(+웹 검색 최대 2회) → 본문 1회 → 윤문 1회 → 이미지 문구 1회 |

작업 중 발견·조치한 것
- 운영 DB에 마이그레이션 3개(1125 rate_limits, 1126 학원 설정 쓰기 제한, 1128_0004 가입 시 이름·전화 NULL 허용)가 빠져 있어 적용함. 특히 1128_0004 누락으로 현재 가입 코드가 실패할 수 있었음.
- 프로젝트가 iCloud 동기화 중인 바탕화면에 있어 `node_modules` 13,560개 파일이 클라우드 전용 상태 → dev 서버·테스트·lint 가 멈춤. `node_modules`/`.next` 를 `*.nosync` 로 옮기고 같은 이름으로 연결(iCloud 제외).

## 2. 기존 시스템에서 재사용한 것

`tenants`(학원)·`projects`(글)·사용량 차감·rate limit·RLS 함수, 시스템 프롬프트(`systemPrompt`)·본문 프롬프트(`draftPrompt`)·`verified_facts` 근거 규칙, 윤문 규칙(`COMMON_RULES` 안의 HUMANIZE)·`tidyDraft`·`assemble`·품질 검사, 이미지 문구 `fallbackCopy`, 카드 이미지 렌더러·일러스트 저장(IndexedDB) 경로, 편집기·발행 화면.

## 3. 신규·변경 DB 테이블

마이그레이션 6개(`20261201000001`~`20261202000003`). 기존 테이블은 `projects` 에 nullable 컬럼 2개(`content_plan_id`, `generation_meta`)만 추가.

| 영역 | 테이블 |
|---|---|
| 국가 교육과정 | `curriculum_versions`, `curriculum_subjects`, `curriculum_subject_grades`(학년별 적용일), `curriculum_units`, `achievement_standards`(원문 수정 불가 트리거), `learning_elements`, `evaluation_guides` |
| 학교 | `schools`, `school_events`(학년별, 영어듣기평가 포함) |
| 시험 자료 | `exam_materials`(PUBLIC/TENANT_PRIVATE/INTERNAL_ONLY, 이용 권한·보관 기한), `exam_questions`, `exam_analysis_runs`, `exam_analysis_results`(observed/inferred, VERIFIED/PARTIAL) |
| 학원 | `academy_programs`, `academy_curricula`, `academy_curriculum_standards`, `academy_school_targets` |
| 기획 | `content_topics`, `content_topic_standards`, `content_plans`, `content_plan_evidence` |
| 운영 | `ai_call_logs`(실제 응답 토큰·추정 비용·지연), `asset_images`, `card_templates` |

## 4. DB 관계(ERD)

```mermaid
erDiagram
  curriculum_versions ||--o{ curriculum_subjects : has
  curriculum_subjects ||--o{ curriculum_subject_grades : rollout
  curriculum_subjects ||--o{ curriculum_units : has
  curriculum_units ||--o{ achievement_standards : has
  curriculum_subjects ||--o{ learning_elements : has
  curriculum_subjects ||--o{ evaluation_guides : has
  schools ||--o{ school_events : has
  schools ||--o{ exam_materials : for
  tenants ||--o{ exam_materials : provides
  exam_materials ||--o{ exam_questions : has
  exam_materials ||--o{ exam_analysis_runs : analyzed
  exam_analysis_runs ||--o{ exam_analysis_results : produces
  exam_questions }o--o| achievement_standards : relates
  tenants ||--o{ academy_programs : runs
  tenants ||--o{ academy_curricula : teaches
  academy_curricula }o--o{ achievement_standards : academy_curriculum_standards
  tenants ||--o{ academy_school_targets : targets
  schools ||--o{ academy_school_targets : targeted
  content_topics }o--o{ achievement_standards : content_topic_standards
  tenants ||--o{ content_plans : plans
  content_topics ||--o{ content_plans : from
  content_plans ||--o{ content_plan_evidence : cites
  content_plans |o--o| projects : produces
  tenants ||--o{ ai_call_logs : logs
```

## 5. 수집한 교육과정 데이터

- 원문: 교육부 고시 제2022-33호 [별책 14] 영어과 교육과정(**국가교육위원회 고시 제2024-3호 일부개정 포함**, NCIC 배포 HWP·PDF). 초3~중3 부분은 2022 원본과 띄어쓰기 외 차이 없음을 대조.
- 범위: 초3~4·초5~6·중1~3 학년군 **성취기준 61**, 성취기준 해설 29, 적용 시 고려사항 58, 교수·학습·평가 지침 48(×3 학년군), **기본 어휘** 초등 800·중등 1,200, **권장 언어 형식** 초등 73·중등 193 예문, 학년군 학습 어휘 수.
- 학년별 적용일(고시 제2024-3호 부칙): 초3·4·중1 2025-03-01, 초5·6·중2 2026-03-01, **중3 2027-03-01**.
- 원문은 HWP 문단에서 그대로 가져왔고(PDF 줄바꿈 띄어쓰기 손실 방지), 61개 성취기준·해설이 PDF 와 일치하는지 자동 대조. 수정 시도는 DB 트리거가 막는다.
- 재현: `scripts/curriculum/english_2022.py`, 시드 `supabase/seed/curriculum/kr2022_english.{json,sql}`.

## 6. 등록한 학교 데이터

- NEIS 교육정보 개방 포털: **성동구 초 21·중 11 = 32곳**, 2026학년도 학사일정 → 중간고사 31·기말고사 38·**영어듣기평가 6**·방학식 36·개학 42·입학/시업 122건(학년별).
- 공백: 경수중(NEIS 학사일정 없음), 경일중(시험 일정 미등록). 초등은 지필평가 없음(정상).
- 재현: `node --env-file=.env.local scripts/schools/neis_sync.mjs --year 2026`.

## 7. 확보한 시험 데이터

- **실제 학교 시험지: 0건.** 업로드·분석·확인 기능은 구현했고, 학원이 올린 자료가 들어오면 쓰인다.
- 기능 검증은 직접 만든 **가상 예시 시험지**(`tests/fixtures/sample_exam_fictional.pdf`, 모든 쪽에 "실제 시험 아님" 표기)로만 했다 → 형식 12/12 정답, 비율 75%/25% 일치(문법 50% vs 정답 41.7%).

## 8. 출처·이용 권한

| 자료 | 출처 | 권한 판단 |
|---|---|---|
| 교육과정 원문 | NCIC 배포 고시 원문 | 고시는 저작권법 제7조 비보호저작물. 행마다 출처 URL 저장. NCIC 이용약관(상업적 이용 사전 승인 조항)은 별도 확인 권장 |
| 학교·학사일정 | NEIS 오픈 API(인증키) | 공공데이터, 요청 URL 저장 |
| 시험지 | 학원 업로드만 | 학원이 이용 권한 확인 체크, **학원 전용(RLS)**, 비공개 버킷, 1년 보관, 삭제 시 원본·분석 함께 삭제. 공개 전환은 운영자만 |
| 디자인 에셋 | `~/night-lab/assets/getty` | 사용자가 배포 가능 라이선스로 확인(2026-12-02) |
| 콘텐츠 주제 21개 | 뚝딱 편집 데이터 | 공식 자료 아님으로 표시 |

## 9. 학원 커리큘럼 연결

설정 > 커리큘럼/대상 학교: 대상 학교(성동구 학교 + 학년), 프로그램(강점), 학년별 커리큘럼(교재·단계·목표·수업 방식) + **국가 성취기준 체크로 연결**(`academy_curriculum_standards`). 온보딩의 과정명은 이름 후보로만 쓰고 설명은 지어내지 않는다. 편집자 권한은 읽기만.

## 10. 콘텐츠 추천 로직 (`src/lib/recommend.ts`, LLM 0회)

`Score = 0.30S + 0.25C + 0.20T + 0.15P + 0.10M`
- S: 대상 학교의 해당 학년 시험이 45일 안(≤14일 100, ≤30일 85, 그 외 65), 시험 후 21일 안 90, 방학·개학 80, 확인된 시험지 분석 +15. 학교 데이터가 필요한 주제는 데이터가 없으면 **추천하지 않음**.
- C: 학원 커리큘럼(+50)·성취기준 겹침(+30/+50)·프로그램(+20). T: 권장 월. P: 학원이 가르치는 학년. M: 선택한 목적.
- 근거 상태 VERIFIED/PARTIAL(필요한 학원 정보 없음, 상한 70)/UNVERIFIED(상한 40). 추천 이유·발행 권장일은 DB 값으로 조립.

## 11. 글 생성 시 데이터 조회

추천 카드 키 → 서버가 같은 추천을 DB 에서 다시 계산(클라이언트 근거 불신) → 해당 학교급·학년의 성취기준, 그 학교·학년 학사일정 1건, 주제에 필요한 교육과정 요소만(문법 주제: 권장 언어 형식 6개, 어휘 주제: 학습 어휘 수, 교육과정 주제: 적용일, 수행평가 주제: 평가 지침 2개), 확인된 시험지 분석(비율·시험지에서 직접 센 반복 유형), 학원 입력값 → **근거 스냅숏을 기획안에 저장** → 본문은 같은 스냅숏으로 생성.

## 12. AI 프롬프트에 넘기는 데이터

- 기획안: 시스템 프롬프트(학원 브랜드·업종·문체) + 주제·대상·목적·학부모 관심사·권장 구성 + `[DB에서 확인된 자료]`(사실·출처·표시) + `[학원이 입력한 정보]` + `[자료가 없는 것]`(시험 범위·경향은 쓰지 않음, 웹 검색 없음).
- 본문: 기존 `draftPrompt` + 승인한 기획안 + 근거를 `verified_facts` 로 1번만 전달 + 추가 출력(요약·키워드·이미지 태그·근거 표시).
- 교육과정 전체·다른 학년·다른 학교·시험지 원문은 넣지 않는다.

## 13. 외부 검색·API 호출 변화 (추천 주제 경로)

| | 기존 | 변경 후 |
|---|---|---|
| 주제 정하기 | 사람 | DB 추천(LLM 0) |
| 기획 | 1회 + 웹 검색 0~2 | 1회(effort low), **웹 검색 0** |
| 본문 | 1회 + 윤문 1회 | **1회**(윤문은 규칙 기반 정리) |
| 이미지 문구 | LLM 1회 | **0회**(본문 구조 재사용) |
| 이미지 그림 | AI 생성 | 에셋 매칭·템플릿(LLM 0) |

직접 입력 경로는 기존 그대로.

## 14. 토큰 사용량·비용 (실제 API 응답 기준, 2026-12-02, 표본 1회씩)

| 호출 | 모델 | 입력 | 출력 | 비용 |
|---|---|---|---|---|
| 기존: 분석·기획 / 본문 / 윤문 | Sonnet / Sonnet / Haiku | 13,167 / 10,219 / 4,824 | 2,043 / 2,528 / 2,106 | **합 $0.094** |
| 신규: 기획안(low) / 본문 | Sonnet / Sonnet | 8,962 / 13,068 | 3,011 / 3,273 | **합 $0.107** |
| 시험지 분석(PDF 2쪽) | Sonnet | 6,336 | 1,680 | $0.030 |
| 에셋 분류(1회성: 시험 5장 + 243장 + 재분류 80장) | Haiku | 589,925 | 60,417 | $0.089 |

- 호출 수는 3→2로 줄었지만 **비용은 표본에서 약 14% 늘었다**: 기존 표본에서 모델이 웹 검색을 쓰지 않았고, 제거한 윤문은 Haiku(약 $0.0015)였으며, 신규 기획안·본문 출력이 더 풍부하다. 근거 중복 전송 제거(본문 입력 16.1K→13.1K)·언어 형식 12→6개·기획안 effort low 로 $0.121→$0.107까지 줄였다.
- 프롬프트 캐싱: 기획안·본문의 출력 스키마가 달라 접두부가 달라져 실측 cache_read 0 → 끔.
- 모든 호출은 `ai_call_logs` 에 남는다(기존 경로 포함). **현재 로그 0건** — 로깅 추가 이후 로그인 상태 생성이 없었다.

## 15. 테스트 결과

| 종류 | 결과 |
|---|---|
| 단위 테스트(vitest) | 59 통과(추천·매칭·템플릿 채우기·시험 분석 집계·NEIS 일정 등) |
| 실측 테스트(`tests/live`, LIVE=1) | 기획안·본문 경로 비교, 에셋 매칭, 가상 시험지 분석 — 통과 |
| SQL(RLS·제약) | rls_isolation·unique·tuktak_domain 통과. billing 은 이번 작업 전부터 실패(체험 구독 기대값, 무관) |
| typecheck / lint | 통과 / 0 오류·0 경고 |
| 운영 DB 쓰기 경로 | 학원 커리큘럼·기획안·시험 자료 쓰기를 롤백 트랜잭션으로 검증 |
| 템플릿 렌더링 | 실제 템플릿 2개를 브라우저 캔버스에 그려 확인(레이어 실패 0, CORS 내보내기 가능, 기울임 반영) |
| **브라우저 전체 흐름(로그인)** | **미검증** — dev 서버 로그상 새 API 호출 기록 없음 |

## 16. 미구현·남은 데이터

- 실제 학교 시험지 0건, 공개(PUBLIC) 전환·검수용 운영자 화면 없음.
- 중3 은 2027-02까지 2015 개정 적용 — 2015 개정 데이터 없음.
- 별표 2(의사소통 기능 예시문)·내용 체계 표 미수집, 고등·타 과목 제외(범위 밖).
- 학부모용 AI 쉬운 설명(`ai_explanation`) 비어 있음.
- 학원 커리큘럼은 수정 대신 삭제 후 재등록. 성동구 외 학교 선택 불가.
- 디자인 에셋 템플릿: 글자 레이어 12개 초과 슬라이드 24개 제외, 원래 글꼴 대신 Pretendard, "라벨+설명" 짝 구조는 항목이 짝 맞춰 들어가지 않을 수 있음.
- 콘텐츠 주제 21개는 초기값 — 실제 선택률을 보고 늘려야 함.
- 학원별 템플릿 사용 기록·주제 선택률 등 MVP 지표 수집 미구현.

## 17. 다음 개발 우선순위

1. **로그인 상태 전체 흐름 점검**(학원 1곳: 대상 학교·커리큘럼 → 추천 → 기획안 → 본문 → 템플릿 → 발행)과 발견 버그 수정.
2. 파일럿 학원 시험지 2~3건으로 분석 정확도 확인, 운영자 검수 화면.
3. MVP 지표: 추천 선택률·기획안 수정률·생성 글 채택률·글당 AI 비용(`ai_call_logs` 집계) 대시보드.
4. 기획안·본문 비용: 기획안을 규칙 기반(주제 권장 구성+DB 근거)으로 바꿔 LLM 1회로 줄이는 실험.
5. 중3 대상 2015 개정 데이터, 주제 추가.
