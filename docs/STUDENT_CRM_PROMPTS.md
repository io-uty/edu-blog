# 학생 관리 기능 추가: 구현 가능성 검토와 구현 프롬프트

작성일 2026-12-11. 구현 전 검토 문서입니다. 코드는 아직 바꾸지 않았습니다.

---

## 1. 구현 가능성 요약

| 항목 | 지금 있는 것 | 없는 것(새로 필요) | 판단 |
|---|---|---|---|
| 학생 명단 | 없음(학원 `tenants` 단위까지만 있음) | `students` 테이블 | 쉬움. 기존 RLS 패턴(`is_member`/`is_tenant_admin`)을 그대로 씀 |
| 월별 자동 실행 | Vercel Cron(`/api/cron/billing`, 매일 00:00 UTC = 09:00 KST), `CRON_SECRET` 검사 | 문자 발송 크론 경로 1개 | 쉬움. 같은 방식으로 하나 더 등록 |
| 문자 발송 | 없음. `phone_verifications` 테이블은 있지만 실제 발송 코드는 없음 | 문자 업체 계약·API 키, 발신번호 등록 | **외부 준비가 필요**(아래 2-1) |
| 녹음 → 글자 | 없음. 다만 `OPENAI_API_KEY`가 이미 있음(이미지용) | OpenAI 음성 인식 API 호출(`fetch`만으로 가능, 패키지 추가 없음) | 가능. 파일 크기 제한 주의(아래 2-2) |
| 상담 요약·학생별 정리 | Anthropic SDK, `llm.ts`의 구조화 출력(zod), 비용 기록 | 상담용 프롬프트·스키마 | 쉬움. 기존 패턴 그대로 |
| 녹음 파일 보관 | 시험지용 비공개 버킷 패턴(`examStore.ts`) | 상담 녹음 버킷 | 쉬움. 같은 패턴 |
| 화면 | 해시 라우팅 SPA(`Studio.tsx`) | `#/students`, `#/consults` 화면 | 보통. 기존 화면 패턴 따라 추가 |

**결론: 둘 다 구현 가능합니다.** 코드보다 **바깥 준비(문자 업체, 개인정보 고지)** 가 더 오래 걸립니다.

---

## 2. 미리 알아야 할 제약

### 2-1. 결제 안내 문자
- **문자 업체가 필요합니다.** 국내는 솔라피(Solapi), NHN Cloud, 알리고 등이 REST API를 줍니다. 비용은 대략 단문(SMS) 건당 10원 안팎, 장문(LMS) 30원 안팎입니다(업체별 확인 필요).
- **발신번호 사전 등록이 법적 의무입니다.** 각 학원의 전화번호로 보내려면 학원마다 업체에 발신번호를 등록(통신서비스 이용증명원 등 서류)해야 합니다. MVP는 "뚝딱 대표번호 1개로 발송 + 본문에 학원 이름" 방식이 현실적입니다.
- 결제 안내는 정보성 문자라 `(광고)` 표기·수신거부 번호는 필요 없습니다. 홍보 문구를 섞으면 광고 문자가 되니 섞지 않습니다.
- 카카오 알림톡은 더 싸고 열람률이 높지만, 카카오 비즈니스 채널과 템플릿 심사가 필요합니다. 2단계로 미룹니다.
- **학원비를 뚝딱이 대신 받지 않습니다.** 문자에는 학원 계좌·금액만 안내하고, 입금 확인은 원장이 "납부 완료"를 누릅니다. 대신 받으면 PG 하위가맹점 문제가 생깁니다.
- 문자 비용을 누가 낼지 정해야 합니다(요금제에 월 N건 포함 / 건당 차감). `usage_ledger.usage_type`에 `'sms'`를 추가하면 기존 사용량 차감 구조를 그대로 씁니다.

### 2-2. 학부모 상담 녹음
- **Vercel 함수는 요청 본문 4.5MB 제한**이 있어 녹음 파일을 서버로 직접 올릴 수 없습니다. 브라우저 → Supabase Storage(서명된 업로드 주소)로 바로 올리고, 서버는 저장소에서 읽어 처리합니다.
- **OpenAI 음성 인식은 파일당 25MB 제한**입니다. 30분 상담 m4a(약 15–30MB)는 경계선입니다. 브라우저 녹음(`MediaRecorder`, opus 저비트레이트)이면 30분에 약 5–8MB라 충분합니다. 큰 업로드 파일은 "25MB 이하만" 안내로 시작합니다.
- 비용: 음성 인식 분당 약 $0.003–0.006, 요약(Haiku) 건당 1원 미만 수준.
- **개인정보:** 학부모 전화번호·상담 내용·음성은 개인정보입니다. 필요한 것:
  - 개인정보처리방침(`src/app/privacy/page.tsx`)에 항목 추가, 처리 위탁(문자 업체, OpenAI, Anthropic)과 국외 이전 고지
  - 녹음 시작 전 "상대방에게 녹음 사실을 알렸습니다" 확인 체크(대화 당사자 녹음은 합법이지만, 학부모 신뢰와 분쟁 예방용)
  - 보관 기간(예: 음성 원본은 글자로 바꾼 뒤 30일 후 삭제, 요약만 보관)과 학원 탈퇴 시 삭제(`accountDelete.ts`에 연결)
- "녹음하면 알아서 학생별로": 상담 1건에 학생이 여러 명 나올 수 있으므로, AI가 학원 학생 명단과 대조해 학생을 고르고 **원장이 확인한 뒤 저장**합니다(자동 확정 안 함. 동명이인 때문).

### 2-3. 제품 범위
지금 뚝딱은 "블로그 글 제작 도구"입니다. 학생 관리는 성격이 다른 기능(학원 관리 프로그램 영역)이라, 메뉴를 별도 묶음("학생 관리")으로 두고 블로그 흐름은 건드리지 않는 것을 전제로 했습니다.

---

## 3. 구현 순서

1. **공통: 학생 명단** (프롬프트 A). 두 기능 모두 이게 먼저 있어야 합니다.
2. **결제 안내 문자** (프롬프트 B). 시작 전에 문자 업체 가입·API 키·발신번호 등록을 끝내 둡니다.
3. **상담 관리** (프롬프트 C). 개인정보처리방침 문구를 같이 정합니다.

각 프롬프트는 Claude Code 새 세션에 그대로 붙여 넣어 쓰도록 썼습니다.

---

## 프롬프트 A: 학생 명단

```
뚝딱(edu-blog-studio)에 학원별 학생 명단 기능을 추가해 줘. 이후 "결제 안내 문자"와 "학부모 상담 관리"가 이 명단을 쓴다.

먼저 읽을 것: PRODUCT.md, docs/DB_SPEC.md, supabase/migrations/20261201000001_tuktak_curriculum_school_exam.sql(학원 소유 테이블의 RLS 패턴), src/app/api/exam-materials/route.ts(세션·학원 확인 패턴), src/components/Studio.tsx(해시 라우팅), src/components/AcademyCurriculum.tsx(학원 데이터 관리 화면 예시).

1. 마이그레이션 supabase/migrations/<오늘날짜>_students.sql
   - students: id uuid pk, tenant_id fk→tenants on delete cascade, name text not null, grade text(예: "중2"), school_id fk→schools null, parent_name text, parent_phone text(숫자만 01012345678, check 정규식), tuition_amount int(원, null 가능), billing_day smallint check 1–31 null(매달 안내 보낼 날), sms_enabled boolean default false, status text check in ('active','paused','left') default 'active', memo text, created_at, updated_at.
   - 인덱스 (tenant_id, status). RLS는 기존 학원 테이블과 같은 패턴(select: is_member, insert/update/delete: is_tenant_admin). table_grants 마이그레이션처럼 권한 부여.
   - supabase/setup_all.sql, docs/DB_SPEC.md 에도 반영.
2. API src/app/api/students/route.ts(GET 목록, POST 추가), src/app/api/students/[id]/route.ts(PATCH, DELETE). zod로 입력 검증, 전화번호는 숫자만 남겨 저장. 응답 형식·오류 메시지는 exam-materials 라우트와 같은 말투.
3. 엑셀/CSV 붙여 넣기로 여러 명 한 번에 추가(이름, 학년, 학부모 이름, 학부모 전화, 원비, 안내일). 새 의존성 없이 탭/쉼표 구분 텍스트를 파싱하고, 잘못된 행은 행 번호와 이유를 보여 준다.
4. 화면: Studio 해시 라우트에 #/students 추가, 사이드바에 "학생 관리" 묶음. 표(이름·학년·학부모 연락처·원비·안내일·상태) + 추가/수정 폼. PRODUCT.md 접근성 기준(본문 16px 이상, 누를 곳 44px 이상) 지킨다. 모바일에서도 쓸 수 있게.
5. 학원 탈퇴/삭제 시 학생 행이 같이 지워지는지 src/lib/accountDelete.ts 확인.
6. 테스트: 전화번호 정규화·CSV 파싱에 vitest 단위 테스트. npm run typecheck, npm test 통과.

하지 말 것: 학생 로그인, 출결, 성적 같은 범위 밖 기능.
```

---

## 프롬프트 B: 학생별 결제 안내 문자(매달 자동)

```
뚝딱에 "학생별 결제 안내 문자" 기능을 추가해 줘. 학생 명단(students 테이블, tuition_amount·billing_day·parent_phone·sms_enabled)은 이미 있다.

먼저 읽을 것: src/app/api/cron/billing/route.ts(크론 인증·구조), vercel.json, src/lib/billing.ts(외부 API 호출·오류 처리 말투), supabase/migrations/20261119000001_saas_core.sql(usage_ledger, 사용량 차감 함수), .env.example.

동작:
- 매일 09:00 KST에 크론이 돈다. 오늘이 billing_day인 학생(sms_enabled=true, status='active')에게 학원 문구 템플릿으로 문자를 보낸다. 달의 마지막 날보다 큰 billing_day(예: 31일)는 그 달 말일에 보낸다.
- 같은 학생·같은 달에는 한 번만 보낸다(멱등). 
- 원장이 원하면 "지금 보내기"로 선택한 학생에게 즉시 보낼 수 있고, 보내기 전에 실제 들어갈 문자를 미리 보여 준다.

구현:
1. 마이그레이션
   - tenant_sms_settings: tenant_id pk, template text(치환자 {학생이름} {학부모이름} {금액} {월} {학원이름} {계좌}), bank_text text, updated_at. RLS 기존 패턴.
   - sms_messages: id, tenant_id, student_id fk on delete set null, phone, body, kind('tuition'), period text('2026-12'), status('queued','sent','failed'), provider_message_id, error, sent_at, created_at. unique(student_id, kind, period)로 중복 발송 차단.
   - tuition_payments: student_id, period, paid_at. 원장이 "납부 완료"를 누르면 행 생성. 이미 납부한 달은 안내 문자를 보내지 않는다.
   - usage_ledger.usage_type check에 'sms' 추가. 발송 1건 = 사용량 1. 요금제별 월 한도는 plans에 sms_limit 컬럼으로 둔다. 요금제별 값은 구현 전에 나에게 물어봐 줘.
2. src/lib/sms.ts: 문자 업체 호출 하나만(업체는 [솔라피/NHN Cloud/알리고 중 결정한 것]). 키는 서버 환경변수(SMS_API_KEY, SMS_API_SECRET, SMS_SENDER)로만. 키가 없으면 실제 발송 없이 콘솔에 찍는 mock 모드(IS_MOCK 패턴과 같게). 90바이트(EUC-KR 기준) 넘으면 LMS로.
3. 크론: src/app/api/cron/sms/route.ts 새로 만들고 vercel.json crons 에 "0 0 * * *" 추가. 인증은 cron/billing의 authorized()와 같은 방식(공용 함수로 빼지 말고 그대로 써도 됨). 한 번에 최대 N건, 실패는 status='failed'와 error 저장 후 다음 학생 계속.
4. API: GET/PUT /api/sms/settings, POST /api/sms/send(학생 id 목록, 미리보기 모드 지원), GET /api/sms/messages(발송 기록), POST /api/students/[id]/paid(이번 달 납부 처리).
5. 화면: #/students 화면에 "이번 달 안내" 열(예정일·보냄·실패·납부완료)과 "문자 설정" 탭(템플릿 편집, 치환자 버튼, 미리보기). 보내기 버튼은 미리보기 확인 후에만 활성화.
6. .env.example 에 새 변수와 설명 추가. 개인정보처리방침(src/app/privacy/page.tsx)에 "학부모 연락처, 문자 발송 위탁(업체명)" 항목 추가.
7. 테스트: 날짜 계산(말일 처리), 템플릿 치환, 바이트 계산, 중복 발송 차단을 vitest로. npm run typecheck, npm test 통과.

하지 말 것: 학원비를 뚝딱이 대신 결제받는 기능(PG 연동), 광고 문구 삽입, 카카오 알림톡(다음 단계).
```

---

## 프롬프트 C: 학부모 상담 관리(녹음 → 학생별 정리)

```
뚝딱에 "학부모 상담 관리" 기능을 추가해 줘. 학생 명단(students)은 이미 있다.

먼저 읽을 것: src/lib/llm.ts(구조화 출력·비용 기록·mock 모드), src/lib/examStore.ts(비공개 버킷 패턴), src/app/api/exam-materials/[id]/analyze/route.ts(긴 AI 작업 라우트 구조), src/app/api/images/illustration/route.ts(OPENAI_API_KEY로 fetch 호출하는 방식), src/lib/accountDelete.ts, src/app/privacy/page.tsx.

입력 3가지(모두 같은 결과 형식으로 정리):
 a) 브라우저에서 바로 녹음(MediaRecorder, audio/webm opus 저비트레이트)
 b) 휴대폰 녹음 파일 업로드(m4a/mp3/webm, 25MB 이하)
 c) 키워드·메모 직접 입력(예: "민준 어머니, 단어 시험 약함, 방학 특강 문의, 다음 주 재상담")

흐름:
1. 녹음/업로드는 브라우저 → Supabase Storage 비공개 버킷 consult-audio/<tenant_id>/ 로 서명된 업로드 주소를 받아 직접 올린다(Vercel 요청 4.5MB 제한 때문에 서버를 거치지 않는다). 녹음 시작 전에 "상대방에게 녹음 사실을 알렸습니다" 체크를 받는다.
2. 서버 POST /api/consults/[id]/transcribe: 저장소에서 파일을 읽어 OpenAI 음성 인식(모델은 환경변수 STT_MODEL, 기본 gpt-4o-transcribe, language=ko)으로 글자로 바꾼다. 새 npm 패키지 없이 fetch + FormData. OPENAI_API_KEY 가 없으면 이 입력 방식만 막고 안내한다.
3. 정리 단계(LIGHT_MODEL로 충분): 상담 글자 또는 메모 + 학원 학생 명단(이름·학년만)을 주고 zod 스키마로 받는다:
   - students: [{ student_id | null, name_mentioned, confidence }] (명단에 없거나 동명이인이면 null로, 지어내지 말 것)
   - summary(3~5줄), parent_concerns[], agreed_actions[{ what, due? }], follow_up_date?, tags[] (예: 성적, 태도, 진로, 결제, 특강)
   한 상담에 여러 학생이 나오면 학생별로 나눈다.
4. 원장이 확인 화면에서 학생 연결과 내용을 고친 뒤 "저장"해야 확정(자동 확정 안 함).

DB(마이그레이션 + setup_all.sql + DB_SPEC.md):
- consults: id, tenant_id, consulted_at, channel('visit','phone','other'), source('recording','upload','memo'), audio_path null, transcript text null, raw_memo text null, status('draft','confirmed'), created_at.
- consult_notes: id, consult_id fk cascade, tenant_id, student_id fk→students on delete cascade, summary, parent_concerns jsonb, agreed_actions jsonb, follow_up_date date null, tags text[], created_at.
- RLS는 기존 학원 테이블 패턴. 버킷은 examStore.ts처럼 ensureBucket.
- 음성 원본은 글자로 바꾼 뒤 [결정한 기간] 지나면 삭제(기존 크론에 정리 단계 하나 추가). 학원 삭제 시 버킷 폴더도 삭제(accountDelete.ts).

화면:
- #/consults: 새 상담(녹음/업로드/메모 3개 큰 버튼) → 처리 중 표시 → 확인·수정 → 저장.
- 학생 상세(#/students/<id>)에 상담 기록 타임라인, 약속한 할 일, 다음 상담 예정일. 오늘·이번 주 재상담 예정 학생을 홈 화면에 작게 표시.
- 키워드 검색(학생 이름·태그·본문)으로 상담 찾기.

비용·한도: llm.ts 비용 기록에 requestType 'consult_transcribe', 'consult_summary'로 남긴다. 음성 인식은 OpenAI 단가로 따로 계산해 기록.
개인정보: privacy 페이지에 상담 내용·음성 수집, 처리 위탁(OpenAI·Anthropic), 국외 이전, 보관 기간 항목 추가.
테스트: 정리 단계 zod 스키마 파싱, 명단 매칭(동명이인 → null), 보관 기간 지난 삭제 대상 계산을 vitest로. mock 모드에서 전체 흐름이 돌아가야 한다. npm run typecheck, npm test 통과.

하지 말 것: 상담 내용을 학부모에게 자동 발송, 화자 분리(다음 단계), 학생 성적 분석.
```

---

## 4. 시작 전에 정할 것

1. 문자 업체(솔라피 / NHN Cloud / 알리고)와 발신번호(뚝딱 대표번호 1개 vs 학원별 번호)
2. 문자 비용 부담 방식(요금제 포함 건수 vs 건당 차감)과 요금제별 월 한도
3. 상담 녹음 원본 보관 기간(제안: 30일)
4. 이 기능을 모든 요금제에 열지, 상위 요금제 전용으로 둘지
