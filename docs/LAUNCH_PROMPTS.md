# 뚝딱 12/18 출시: 남은 일과 구현 프롬프트

작성 2026-12-13. 출시 문서 `docs/LAUNCH_20261218.md`와 지금 코드를 대조해 남은 일을 정리했다.
각 프롬프트는 Claude Code **새 세션**에 그대로 붙여 넣어 쓴다. 코드로 할 수 없는 일(계약·입력·법률 검토)은 0장에 따로 모았다.

---

## 0. 사람이 직접 할 일 (코드 아님, 오래 걸리는 것부터)

| # | 할 일 | 막히는 것 | 오늘 시작 |
|---|---|---|---|
| H1 | 토스페이먼츠 **자동결제(빌링) 별도 계약** 신청 | 실결제 전부 | ✅ 심사 기간이 있음 |
| H2 | 솔라피 가입, **발신번호 등록**(서류), API 키 발급 | 결제 안내 문자 실제 발송 | ✅ |
| H3 | 법률 검토: 이용약관·구독결제 약관·환불 기준·개인정보 처리방침 개정본, 처리방침 개정 공지 기간 | 약관 게시, 처리방침 시행일 | ✅ |
| H4 | 통신판매업 신고번호, 사업자 정보, 개인정보 보호책임자, 고객센터 연락처 확정 | 정책 페이지 하단 표기 | ✅ |
| H5 | BASIC/PLUS 가격(부가세 포함 여부)·월 한도, 문자 요금(요금제 포함 건수 또는 건당 차감) 결정 | 판매 열기 | |
| H6 | Vercel 환경변수 입력: `BILLING_KEY_SECRET`(32자 이상, **한 번 정하면 바꾸지 않음**), `CRON_SECRET`(16자 이상), `TOSS_CLIENT_KEY`·`TOSS_SECRET_KEY`, `SMS_API_KEY`·`SMS_API_SECRET`·`SMS_SENDER`, `BANK_*`, `DEPOSIT_WEBHOOK_SECRET` | 결제·크론·문자 | |
| H7 | Supabase Pro 일일 백업/PITR 켜기 | 장애 복구 | |
| H8 | 관리자 화면에 H3·H4·H5 값 입력 → 판매 켜기 | 출시 | 프롬프트 7 이후 |
| H9 | 토스 웹훅 등록 `https://<도메인>/api/billing/webhook`, live 키로 교체, 실결제 1건 + 환불 1건 | 출시 | 마지막 |

## 1. 시작 전에 정할 것 (프롬프트에 반영됨)

1. **학생 관리(학생 명단·결제 안내 문자·학부모 상담)를 어느 요금제에 열지.** 프롬프트 2는 "BASIC부터 모두 쓸 수 있고, 문자는 요금제 한도로 차감"을 기본값으로 썼다. 다르게 정했으면 프롬프트 2의 해당 줄을 고친다.
2. **PLUS 기능 6개를 출시일까지 다 만들지.** 프롬프트 6은 규모가 크다. 18일까지 못 끝나면 요금제 화면에서 해당 기능 키를 끄고(관리자 > 요금제) 출시 뒤 이어서 만든다.
3. **체험 종료 안내 메일 발송 업체.** 지금 메일 발송 수단이 없다(Supabase 로그인 메일만 있음). 프롬프트 5는 Resend(REST, 패키지 추가 없이 `fetch`)를 기본값으로 썼다.

## 2. 순서와 동시 진행

```
프롬프트 1(저장소 정리) ─┬─ 2(학생 관리 마무리) ─┐
                        ├─ 3(약관·처리방침)     ├─ 7(출시 점검 화면) ─ 8(최종 점검)
                        ├─ 4(결제 시나리오)     │
                        ├─ 5(체험 종료 메일)    │
                        └─ 6(PLUS 기능, 출시 뒤로 밀 수 있음)
```

- **1번을 먼저 끝내고 커밋한다.** 지금 작업 폴더에 커밋 안 된 학생 관리 작업이 섞여 있어서, 다른 세션이 동시에 손대면 엉킨다.
- 2~6은 서로 다른 파일을 주로 건드려서 각자 다른 worktree(브랜치)에서 동시에 돌릴 수 있다. 단, **2와 6은 둘 다 `src/lib/plans.ts`를 고친다**. 동시에 돌렸으면 합칠 때 충돌을 확인한다.
- 7은 2~5가 합쳐진 뒤 돌린다. 8은 맨 마지막.

---

## 프롬프트 1: 저장소 정리와 지금 작업 커밋

```
edu-blog-studio 저장소를 출시 전에 정리해 줘. 코드 기능은 바꾸지 않는다.

배경
- iCloud 동기화 때문에 "파일명 2.ts", "파일명 3.png" 같은 사본이 170개 넘게 생겼다. 대부분 git에 안 올라갔지만 docs/manual/img 아래 15개는 이미 커밋됐다.
- src/lib/gifenc.d 2.ts 때문에 `npx tsc --noEmit`과 `next build`가 "Duplicate identifier 'Palette'"로 실패한다.
- 루트에 node_modules 2, vercel 2.json, tsconfig.nodup.tmp.tsbuildinfo 도 있다.
- 학생 명단·결제 안내 문자·학부모 상담 기능이 커밋되지 않은 채 작업 폴더에 있다(src/app/api/students, sms, consults, cron/sms, src/lib/students.ts, sms.ts, consults.ts, consultRun.ts, cronAuth.ts, tenantRoute.ts, tuitionNotice.ts, StudentsView/ConsultsView, supabase/migrations/20261211000001~3, tests/students·tuitionSms·consults, 그리고 수정된 11개 파일).

할 일
1. 이름이 " <숫자>.<확장자>" 또는 " <숫자>"로 끝나는 사본을 모두 찾는다. 원본이 있고 내용이 같으면(cmp) 지운다. 원본과 내용이 다르거나 원본이 없는 사본은 지우지 말고 목록으로 보여 준다(지금 알기로는 vercel 2.json, accountDelete 2.ts, HomeView 2.tsx, privacy/page 2.tsx, cron/billing/route 2.ts 가 다르다. 대부분 수정 전 사본이라 원본이 최신일 것이다. 확인 후 알려 주고 내 답을 기다린다).
2. 이미 커밋된 사본(docs/manual/img/* 2.png 등)은 원본과 같으면 git rm 한다.
3. node_modules 2 는 지우기 전에 크기를 알려 주고 확인받는다.
4. .gitignore 에 "* [0-9].*" 와 "* [0-9]" 패턴을 넣어 다시 생겨도 안 올라가게 한다. 정상 파일명에 걸리지 않는지 git status 로 확인한다.
5. `npx tsc --noEmit`, `npm run lint`, `npm test`, `npx next build`가 모두 통과하는지 확인한다.
6. 브랜치를 새로 만들어 정리 커밋과 학생 관리 작업 커밋을 나눠서 커밋한다(푸시는 하지 않음).

완료 기준: 사본 0개, 네 가지 검사 통과, 커밋 2개.
```

## 프롬프트 2: 학생 관리 기능 마무리(요금제 연결·보안·검증)

```
edu-blog-studio의 학생 관리 기능(학생 명단 #/students, 결제 안내 문자, 학부모 상담 #/consults)을 출시할 수 있게 마무리해 줘.
설계 문서: docs/STUDENT_CRM_PROMPTS.md. 기능 코드는 이미 있다. 이번엔 빠진 연결과 점검만 한다.

지금 빠진 것
1. 요금제·구독 검사가 없다. /api/consults 의 받아쓰기(OpenAI)·요약(Anthropic)은 호출 횟수 제한(rateLimit)만 있고 requireFeature 가 없어서, 구독이 끝난(expired·pending) 학원도 비용이 드는 API를 쓸 수 있다. /api/sms/send 와 /api/cron/sms 도 구독 상태를 확인하는지 확인한다.
   - src/lib/plans.ts FEATURES 에 student_crm("학생 명단·결제 안내 문자"), consult_notes("학부모 상담 정리") 키를 추가한다.
   - 기본값: BASIC·PLUS 모두 포함. 기존 요금제 행(plans.entitlements)에 두 키를 넣는 마이그레이션을 새로 만든다. 관리자 > 요금제에서 끌 수 있어야 한다.
   - 비용이 드는 API(받아쓰기, 요약, 문자 발송, 문자 크론)는 src/lib/entitlements.ts requireFeature 로 막는다. 기존 /api/generate 가 하는 방식을 그대로 따른다. 조회·명단 편집은 모든 상태에서 허용(기존 원칙: 이미 만든 데이터는 볼 수 있다).
   - 크론은 사용자 세션이 없으니 학원별로 current_entitlement 를 확인해 대상에서 뺀다.
2. 문자 한도: consume(…, "sms", …) 를 쓰고 있다. DB consume_usage 함수와 plans 테이블이 'sms' 사용량 종류와 월 한도를 실제로 지원하는지 supabase/migrations 를 읽고 확인한다. 없으면 마이그레이션을 추가하고, 관리자 > 요금제 화면에 문자 월 한도 입력칸을 기존 글·이미지 한도와 같은 방식으로 단다. 한도가 비어 있으면 발송을 막는다(임의 값 넣지 않음).
3. 학원 삭제·회원 탈퇴 시 학생·학부모 전화번호·상담 녹음(저장소 파일 포함)·문자 기록이 지워지는지 src/lib/accountDelete.ts 와 deleteTenantData 를 따라가 확인한다. 저장소 파일이 남으면 고친다.
4. RLS: 다른 학원의 students, consults, sms_messages, 상담 녹음 버킷 파일을 읽거나 쓸 수 없는지 supabase/tests/rls_isolation.sql 패턴으로 테스트를 추가한다.
5. supabase/setup_all.sql 이 새 마이그레이션을 모두 포함하는지 확인한다.
6. SMS 키가 없으면 MOCK 으로 콘솔에만 찍힌다(src/lib/sms.ts IS_MOCK). 운영 빌드(NODE_ENV=production)에서 MOCK 이면 "발송된 것처럼" 기록되지 않게, 발송을 막고 화면에 "문자 발송 준비 중"을 보여 준다.

검증: npm test, tsc, next build 통과. 새 로직(권한 차단, 크론 대상 제외, 한도 0/없음)마다 테스트 하나씩.
완료 기준: 구독 없는 학원이 비용 API를 못 부르고, 학원 간 데이터 격리 테스트가 통과한다. 커밋까지(푸시 안 함).
```

## 프롬프트 3: 개인정보 처리방침·약관 시행일 정리

```
edu-blog-studio의 정책 페이지를 출시일 기준으로 정리해 줘.

배경
- src/app/privacy/page.tsx 의 SINCE 가 "2026년 12월 11일"로 이미 지난 날짜이고, 학생·학부모 정보와 상담 녹음 항목이 들어가 있다.
- 이용약관·결제약관·환불 기준은 관리자 > 서비스 설정 > 약관(app_settings.legal)에 붙여 넣는 구조다(src/components/LegalDoc.tsx, src/lib/appSettings.ts).
- 법률 검토 본문은 내가 따로 붙여 넣는다. 너는 구조와 빠진 항목만 맞춘다. 법률 문구를 지어내지 않는다.

할 일
1. privacy 페이지를 실제로 출시하는 기능 기준으로 다시 맞춘다. 처리 항목(가입 정보, 결제 키, 보안 기록 IP, 학생·학부모 정보, 상담 녹음), 처리 위탁·국외 이전(Anthropic, OpenAI, 토스페이먼츠, 솔라피, Supabase, Vercel, 메일 발송 업체), 보관 기간(녹음 원본 30일 — consultRun.ts purgeOldAudio 와 일치하는지 확인)이 코드와 일치하는지 대조한다. 코드에 없는 처리는 쓰지 않고, 코드에 있는데 빠진 처리는 표시해서 알려 준다.
2. SINCE 를 하드코딩하지 말고 관리자 설정에서 바꿀 수 있게 할지 검토한다. 단순하면 상수 유지 + 날짜를 "TBD"로 두지 말고 나에게 물어본다.
3. 개정 이력(이전 버전 보기)이 필요한지 확인: 지금 구조로 이전 시행본을 볼 수 있는지 알려 준다. 없으면 privacy 페이지 하단에 "이전 방침" 링크 하나와 이전 본문을 정적 페이지로 남기는 최소안을 만든다.
4. /terms, /billing-policy, /pricing 하단의 사업자 정보 표기(상호·대표자·사업자번호·통신판매업 신고번호·주소·고객센터)가 비어 있으면 어떻게 보이는지 확인하고, 비어 있으면 결제 버튼이 열리지 않게 막혀 있는지 확인한다(전자상거래법 표기 의무). 안 막혀 있으면 막는다.

완료 기준: 코드와 방침 내용의 차이 목록 0개(또는 내 결정이 필요한 항목만 남음), build 통과, 커밋.
```

## 프롬프트 4: 정기결제 시나리오 전체 점검(토스 test 키)

```
edu-blog-studio의 구독·정기결제를 토스 test 키로 처음부터 끝까지 돌려 보고 깨지는 곳을 고쳐 줘.
설계: docs/LAUNCH_20261218.md 1장(상태표)과 2장(보안). 코드: src/lib/billing.ts, src/app/api/billing/*, /billing/callback, /api/cron/billing, supabase/tests/subscriptions.sql.

준비
- .env.local 에 BILLING_KEY_SECRET, CRON_SECRET 이 없다. 개발용 값을 만들어 .env.local 에만 넣고(커밋 금지, 값을 채팅에 쓰지 않음) .env.example 에 이름이 있는지 확인한다.
- 개발용 Supabase 에 마이그레이션이 적용됐는지 scripts/db-migrate.sh 로 확인한다. 운영 DB 에는 절대 적용하지 않는다(접속 주소가 운영이면 멈추고 물어본다).
- 결제창 카드 입력은 토스 공식 테스트 카드 번호로만 한다.

시나리오(각각 DB 상태·화면·결제 기록을 확인)
1. 가입 → 학원 등록 → 요금제 선택 → 카드 등록 → trialing, 체험 종료일 표시
2. 체험 중 구독 확정 → 체험 종료일에 크론이 결제 → active
3. 체험 종료까지 확정 안 함 → 크론 후 pending, AI 생성 막힘, 기존 글 조회·편집 가능
4. pending 에서 확정 → 즉시 결제 → active
5. 결제 실패(토스 실패 테스트 카드) → past_due → 재시도 간격 → 카드 변경 후 재결제
6. 해지 → canceled, 기간 끝까지 이용 → 크론 후 expired → 다시 구독
7. 같은 크론을 두 번 연속 호출해도 중복 결제 없음
8. 웹훅을 같은 내용으로 두 번 보내도 한 번만 반영, 본문을 위조해도 반영 안 됨
9. 체험은 계정당 1회: 학원을 지우고 다시 만들어도 체험 안 줌
10. BASIC 계정으로 PLUS 전용 API(/api/content/recommendations, /api/templates 고급) 호출 → 402
11. 관리자 > 결제에서 환불 처리 → 토스 취소 반영, 상태 변화 확인

깨지는 곳은 고치고 시나리오별 테스트(가능하면 vitest, 아니면 supabase/tests SQL)를 추가한다.
완료 기준: 11개 시나리오 결과표(통과/고침/내 결정 필요), 테스트 통과, 커밋.
```

## 프롬프트 5: 체험 종료·결제 안내 메일

```
edu-blog-studio에 구독 관련 안내 메일을 붙여 줘. 지금은 화면 안내만 있고 메일 발송 수단이 없다.

결정된 것
- 발송 업체: Resend. 패키지를 추가하지 말고 fetch 로 REST API 를 부른다(src/lib/sms.ts 가 솔라피를 부르는 방식처럼). 키는 RESEND_API_KEY, 보내는 주소는 MAIL_FROM 환경변수. 키가 없으면 콘솔에만 찍고(MOCK), 운영 빌드에서 MOCK 이면 경고 로그.
- 받는 사람: 학원 소유자 계정 메일(이메일 인증된 것만).

보낼 메일(정보성만, 광고 문구 섞지 않음)
1. 체험 종료 3일 전·당일: 종료일, 확정하지 않으면 결제되지 않는다는 것, 확정하면 결제될 금액·결제일, 구독 화면 링크
2. 결제 성공: 금액, 기간, 다음 결제일, 영수증 링크(토스 receipt url 이 있으면)
3. 결제 실패: 사유, 재시도 예정일, 카드 변경 링크
4. 해지 예약 확인, 기간 만료

구현
- 보낼 대상은 /api/cron/billing 안에서 계산한다(새 크론 추가하지 않음, Vercel Hobby 하루 1회 제약). 결제 성공·실패는 결제를 처리하는 그 자리에서 보낸다.
- 같은 메일이 두 번 가지 않게 발송 기록 테이블(구독 id + 종류 + 기간 키에 unique)을 마이그레이션으로 만든다. supabase/setup_all.sql 에도 반영.
- 메일 본문은 HTML 최소 + 텍스트 버전. 글자 16px 이상(나이 있는 사용자).
- 학원 탈퇴 시 발송 기록 삭제(accountDelete.ts).
- 개인정보 처리방침 위탁 목록에 Resend 추가가 필요하다고 마지막에 알려 준다(직접 고치지 않음 — 프롬프트 3 담당).

검증: 대상 계산(3일 전/당일/이미 보냄) 테스트, tsc, build. 커밋.
```

## 프롬프트 6: PLUS 기능 6개

> 규모가 가장 크다. 6-A → 6-B → 6-C 순서로 세션을 나눠 돌린다. 출시일까지 못 끝난 것은 관리자 > 요금제에서 해당 키를 PLUS 에서 꺼 두고 출시한다.

### 6-A: 시즌별 기획 + 월간 발행 계획 (`season_planning`, `monthly_calendar`)

```
edu-blog-studio에 PLUS 기능 두 개를 만들어 줘: 시즌별 마케팅 콘텐츠 기획(season_planning), 월간 콘텐츠 발행 계획(monthly_calendar).
키는 src/lib/plans.ts FEATURES 에 이미 있고, 기능은 없다. 서버 검증은 src/lib/entitlements.ts requireFeature 로 한다.

이미 있는 재료(새로 만들지 말고 쓴다)
- 주제 추천: /api/content/recommendations, 기획안: /api/content-plans (content_plans 테이블)
- 학교 학사 일정(NEIS 동기화: scripts/schools/neis_sync.mjs), 교육과정 성취기준(/api/curriculum/standards), 시험 자료(exam_materials)
- 화면은 Studio.tsx 해시 라우팅. 홈(HomeView)에 진입점.

만들 것
1. 월간 계획 화면(#/calendar): 한 달 달력에 발행 예정 기획안을 놓는다. 기획안에 예정일(planned_date) 컬럼을 추가하는 마이그레이션. 날짜 칸을 누르면 그날 기획안 만들기/열기. 모바일에서는 목록형.
2. 시즌 기획: 선택한 달의 학사 일정(시험 기간·방학·입학)과 교육과정을 근거로 기획안 여러 개(기본 4개, 주 1회)를 한 번에 제안하고, 원장이 고른 것만 달력에 놓는다. 근거(어떤 일정·성취기준에서 나왔는지)를 기획안 옆에 보여 준다. 근거 없는 사실을 만들지 않는다(PRODUCT.md 원칙).
3. 제안 생성은 기존 content-plans 생성과 같은 LLM 경로·비용 기록·사용량 차감을 쓴다. 제안 1회 = 사용량 몇 건인지는 기존 기획안 1건 기준을 따르고, 다르게 해야 하면 나에게 물어본다.
4. BASIC 사용자에게는 메뉴를 보여 주되 Paywall 컴포넌트로 안내.

검증: 권한(BASIC 402), 예정일 저장, 다른 학원 기획안 격리 테스트. tsc, build. 커밋.
```

### 6-B: 여러 콘텐츠 일괄 생성 + 추가 이미지 (`batch_generate`, `extra_images`)

```
edu-blog-studio에 PLUS 기능 두 개를 만들어 줘: 여러 콘텐츠 일괄 생성(batch_generate), 추가 이미지 생성(extra_images).

1. 일괄 생성: 월간 계획(#/calendar, 6-A에서 만듦. 없으면 콘텐츠 목록의 기획안 선택)에서 기획안 여러 개(최대 5개)를 골라 본문을 한 번에 만든다.
   - Vercel 함수 시간 제한(maxDuration) 때문에 서버 한 요청에서 다 만들지 않는다. 브라우저가 기존 /api/generate 를 하나씩 차례로 부르고 진행 상황(3/5 완료, 실패 항목 다시 시도)을 보여 준다. 새 서버 경로는 권한 확인이 꼭 필요할 때만.
   - 사용량은 기존 /api/generate 가 글마다 차감하는 그대로. 한도가 모자라면 시작 전에 "남은 n건 중 m건 선택" 경고.
   - batch_generate 권한은 일괄 실행 버튼(클라이언트)과, 짧은 시간 안에 연속 호출되는 /api/generate 쪽(서버) 둘 다에서 확인할 방법을 제안하고, 단순한 쪽으로 구현한다.
2. 추가 이미지: 지금 글당 이미지 개수 상한이 어디서 정해지는지(src/app/api/images/illustration, 템플릿 렌더) 찾는다. PLUS 는 상한을 늘리고(몇 장인지는 관리자 > 요금제의 이미지 한도와 별개로 정해야 하면 나에게 물어본다), BASIC 은 지금 그대로.

검증: 일괄 중 하나 실패해도 나머지 진행, 한도 초과 시 중단, 권한 테스트. tsc, build. 커밋.
```

### 6-C: 성과 분석 + AI 개선 제안 (`analytics`, `ai_suggestions`)

```
edu-blog-studio에 PLUS 기능 두 개를 만들어 줘: 콘텐츠 성과 분석(analytics), AI 기반 개선 제안(ai_suggestions).

먼저 확인할 것(코드 쓰기 전에 결과를 알려 주고 내 답을 기다린다)
- 뚝딱은 네이버 계정·토큰을 저장하지 않는다(발행은 크롬 확장, extension/). 네이버 블로그 조회수·공감·댓글 수를 어떻게 얻을 수 있는지 조사한다: (a) 사용자가 발행한 글 주소를 입력하면 공개 페이지에서 읽기, (b) 크롬 확장이 사용자 브라우저에서 블로그 통계 화면을 읽어 보내기, (c) 사용자가 숫자를 직접 입력. 각 방법의 가능 여부, 네이버 이용약관 위험, 구현량을 표로 비교한다.
- 이미 있는 내부 지표: src/lib/saasMetrics 계열, mvpMetrics, 발행 이력(publish_history), /api/events.

내가 방법을 고른 뒤 만들 것
1. 성과 화면(#/analytics): 글별 발행일·주제·조회수 등, 월별 추이, 잘 된 주제. 숫자가 없으면 "아직 데이터 없음"(지어내지 않음).
2. 개선 제안: 성과가 낮은 글을 고르면 제목·첫 문단·키워드 개선안을 LLM 으로 만든다. 기존 /api/refine 경로와 비용 기록·사용량 차감을 쓴다. 근거(어떤 숫자를 보고 판단했는지)를 같이 보여 준다.
3. requireFeature("analytics" / "ai_suggestions"), BASIC 은 Paywall.

검증: 권한, 데이터 없는 상태, 학원 간 격리. tsc, build. 커밋.
```

## 프롬프트 7: 관리자 "출시 준비" 점검 화면 + 알려진 구멍 막기

```
edu-blog-studio 관리자 화면(/admin, src/components/AdminConsole.tsx TABS)에 출시 준비 점검을 추가하고, 출시 문서에 적힌 알려진 구멍 두 개를 막아 줘.

1. 현황 탭 맨 위에 "출시 준비" 카드. 서버(/api/admin/... 기존 requireAdmin 사용)에서 계산해 항목별 통과/미완을 보여 준다. 값 자체는 절대 내려주지 않고 "있음/없음/test/live"만.
   - 환경변수 존재: ANTHROPIC_API_KEY, OPENAI_API_KEY, SUPABASE_SERVICE_ROLE_KEY, BILLING_KEY_SECRET(32자 이상), CRON_SECRET(16자 이상), TOSS 키(test/live 구분), SMS 키(MOCK 여부), RESEND_API_KEY(프롬프트 5)
   - 요금제: 판매 중인 요금제마다 가격·한도가 다 있는지
   - 서비스 설정: 사업자 정보·통신판매업 신고번호·고객센터·약관 본문이 비어 있지 않은지
   - 최근 24시간 안에 /api/cron/billing, /api/cron/sms 가 돌았는지(실행 기록이 없으면 크론 실행 시 app_settings 또는 기존 로그 테이블에 마지막 실행 시각을 남기게 한다)
   - 마이그레이션 이력(_bbolog_migrations)의 마지막 항목이 저장소 supabase/migrations 의 마지막 파일과 같은지
2. 알려진 구멍(docs/LAUNCH_20261218.md 2장 "알고 있는 한계")
   - 클라이언트가 Supabase 로 content_plans 를 직접 insert 할 수 있다. RLS insert 정책을 막고, 생성은 /api/content-plans(서버, requireFeature("topic_recommend"))로만 되게 한다. 앱이 직접 insert 하는 곳이 있으면 서버 경로로 바꾼다. 기존 사용자 흐름이 깨지지 않는지 확인.
   - /api/images/copy 가 사용량을 차감하지 않는다. 지금처럼 일일 100회 제한만 둘지는 그대로 두되, 구독 상태 확인(requireFeature("ai_blog"))이 실제로 걸려 있는지만 확인한다.

검증: 일반 사용자가 점검 API 를 부르면 403, 키 값이 응답에 없음(테스트), content_plans 직접 insert 가 RLS 에서 막힘(supabase/tests). tsc, build. 커밋.
```

## 프롬프트 8: 출시 당일 최종 점검

```
edu-blog-studio 출시 전 최종 점검을 해 줘. 코드는 고치지 말고, 문제가 있으면 목록으로만 알려 준다.

1. main 기준으로 npm test, tsc, lint, next build 통과 확인.
2. 커밋 안 된 파일, " 2" 사본, .env 파일이 git 에 올라갔는지 확인.
3. supabase/migrations 의 새 파일 목록과 운영 DB 적용 순서, 각 마이그레이션이 기존 데이터에 주는 영향(행 수정·삭제가 있는 문)을 정리. 운영 DB 에는 내가 직접 적용한다.
4. vercel.json 크론 2개(/api/cron/billing, /api/cron/sms)가 CRON_SECRET 없이 호출되면 401 인지 코드로 확인.
5. 관리자 > 출시 준비 카드(프롬프트 7)에서 미완인 항목을 내가 확인할 순서대로 적은 체크리스트.
6. 롤백 방법: Vercel 이전 배포로 되돌리기, 마이그레이션은 되돌리기 어려운 것 표시.

결과는 docs/LAUNCH_20261218.md 맨 아래 "출시 당일 점검" 절로 추가한다.
```
