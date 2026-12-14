// NEIS 교육정보 개방 포털에서 성동구·광진구·동대문구 초·중·고 기본정보와 학사일정(지필평가·영어듣기평가·학력평가·수능·방학·개학)을 가져와 schools / school_events 에 넣는다.
// 실행: node --env-file=.env.local scripts/schools/neis_sync.mjs [--year 2026] [--dry-run] [--name 행당]
//   NEIS_API_KEY 가 없으면 NEIS 가 요청당 5건만 주므로, 학교명(--name)으로 찾은 학교 정보만 넣고 학사일정은 건너뛴다.
import { createClient } from "@supabase/supabase-js";

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const YEAR = Number(opt("--year", new Date().getFullYear()));
const NAME = opt("--name", "");
const DRY = args.includes("--dry-run");
const KEY = process.env.NEIS_API_KEY ?? "";
const OFFICE = "B10"; // 서울특별시교육청
const DISTRICTS = ["성동구", "광진구", "동대문구"]; // src/lib/academy.ts 의 SCHOOL_DISTRICTS 와 맞춘다
const districtOf = (r) => DISTRICTS.find((d) => (r.ORG_RDNMA ?? "").includes(d));
const HUB = "https://open.neis.go.kr/hub";

async function neis(service, params) {
  const rows = [];
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({ Type: "json", pIndex: String(page), pSize: KEY ? "1000" : "5", ...params, ...(KEY && { KEY }) });
    const res = await fetch(`${HUB}/${service}?${q}`);
    if (!res.ok) throw new Error(`NEIS ${service} HTTP ${res.status}`);
    const j = await res.json();
    if (!j[service]) {
      if (j.RESULT?.CODE === "INFO-200") return rows; // 데이터 없음
      throw new Error(`NEIS ${service}: ${j.RESULT?.CODE} ${j.RESULT?.MESSAGE}`);
    }
    const total = j[service][0].head[0].list_total_count;
    rows.push(...j[service][1].row);
    if (!KEY || rows.length >= total) return rows;
  }
}

const TYPE = { 초등학교: "elementary", 중학교: "middle", 고등학교: "high" };
const FLAGS = ["ONE", "TW", "THREE", "FR", "FIV", "SIX"].map((p) => `${p}_GRADE_EVENT_YN`);

/** 행사명 → 종류. 시험·방학·개학만 저장하고 나머지는 버린다(null). */
export function classify(name, month) {
  const n = name.replace(/\s/g, "");
  // 시험 안내·예비소집·응원·휴업은 시험 자체가 아니다
  if (/안내|예비소집|응원|봉사|휴업/.test(n)) return null;
  if (/영어듣기/.test(n)) return "listening_test";
  if (/모의평가|학력평가/.test(n) && !/학업성취도|진단|직업기초/.test(n)) return "mock_exam"; // 교육청 학력평가·평가원 모의평가
  if (/대학수학능력시험|수능일/.test(n)) return "csat";
  if (/중간|1차지필|1회고사/.test(n) && /고사|지필|평가|시험/.test(n)) return "midterm";
  if (/기말|2차지필|2회고사/.test(n) && /고사|지필|평가|시험/.test(n)) return "final";
  if (/지필(평가|고사)/.test(n)) return [4, 5, 9, 10].includes(month) ? "midterm" : "final"; // 차수 표기가 없으면 시기로 판단
  if (/방학식/.test(n)) return "vacation_start";
  if (/개학/.test(n)) return "vacation_end";
  if (/입학식|시업식/.test(n)) return "semester_start";
  return null;
}

/** 행사에 해당하는 학년: 전 학년이면 [null], 일부면 그 학년들 */
export function gradesOf(row, maxGrade) {
  const on = FLAGS.slice(0, maxGrade).map((f, i) => (row[f] === "Y" ? i + 1 : 0)).filter(Boolean);
  return on.length === maxGrade ? [null] : on;
}

const ymd = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;

/** 하루 단위 행을 같은 행사·학년의 연속된 날짜 묶음으로 합친다 */
export function mergeDays(rows, maxGrade) {
  const out = [];
  const sorted = [...rows].sort((a, b) => a.AA_YMD.localeCompare(b.AA_YMD));
  for (const r of sorted) {
    const month = Number(r.AA_YMD.slice(4, 6));
    const type = classify(r.EVENT_NM, month);
    if (!type) continue;
    for (const grade of gradesOf(r, maxGrade)) {
      const prev = out.findLast((e) => e.title === r.EVENT_NM && e.grade === grade);
      const day = ymd(r.AA_YMD);
      // 주말을 사이에 둔 시험도 하나로 본다(4일 이내)
      if (prev && (new Date(day) - new Date(prev.end_date)) / 864e5 <= 4) prev.end_date = day;
      else
        out.push({
          academic_year: Number(r.AY),
          grade,
          semester: month >= 3 && month <= 8 ? 1 : 2,
          event_type: type,
          title: r.EVENT_NM,
          start_date: day,
          end_date: day,
        });
    }
  }
  return out;
}

async function main() {
  const db = DRY ? null : createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  if (!KEY && !NAME) throw new Error("NEIS_API_KEY 가 없으면 --name 으로 학교명을 지정해야 합니다(키 없이 5건만 조회됨).");
  const infos = await neis("schoolInfo", { ATPT_OFCDC_SC_CODE: OFFICE, ...(NAME && { SCHUL_NM: NAME }) });
  const schools = infos.filter((r) => TYPE[r.SCHUL_KND_SC_NM] && districtOf(r));
  console.log(`학교 ${schools.length}곳 (${DISTRICTS.join("·")} 초·중·고)${KEY ? "" : " — 키 없음: 이름 검색 결과만"}`);

  for (const s of schools) {
    const row = {
      neis_code: s.SD_SCHUL_CODE,
      edu_office_code: s.ATPT_OFCDC_SC_CODE,
      name: s.SCHUL_NM,
      school_type: TYPE[s.SCHUL_KND_SC_NM],
      region_sido: s.LCTN_SC_NM,
      region_sigungu: districtOf(s),
      region_dong: (s.ORG_RDNDA ?? "").match(/\(([^,)]+동)/)?.[1] ?? null,
      address: `${s.ORG_RDNMA ?? ""} ${s.ORG_RDNDA ?? ""}`.trim(),
      official_url: s.HMPG_ADRES || null,
      source_url: `${HUB}/schoolInfo?ATPT_OFCDC_SC_CODE=${OFFICE}&SD_SCHUL_CODE=${s.SD_SCHUL_CODE}`,
      collected_at: new Date().toISOString(),
    };
    let schoolId = null;
    if (db) {
      const { data, error } = await db.from("schools").upsert(row, { onConflict: "neis_code" }).select("id").single();
      if (error) throw error;
      schoolId = data.id;
    }
    if (!KEY) {
      console.log(`  ${row.name} (${row.region_dong ?? "-"}) 학교정보만 저장, 학사일정은 키가 필요해 건너뜀`);
      continue;
    }
    const days = await neis("SchoolSchedule", {
      ATPT_OFCDC_SC_CODE: OFFICE,
      SD_SCHUL_CODE: s.SD_SCHUL_CODE,
      AA_FROM_YMD: `${YEAR}0301`,
      AA_TO_YMD: `${YEAR + 1}0228`,
    });
    // 초·중학교의 '대학수학능력시험'은 수능 날 재량휴업일이라 시험이 아니다 → 수능·학력평가는 고등학교만
    const isHigh = row.school_type === "high";
    const events = mergeDays(days, isHigh ? 3 : row.school_type === "middle" ? 3 : 6).filter((e) => isHigh || (e.event_type !== "csat" && e.event_type !== "mock_exam")).map((e) => ({
      ...e,
      school_id: schoolId,
      source_type: "neis",
      source_url: `${HUB}/SchoolSchedule?ATPT_OFCDC_SC_CODE=${OFFICE}&SD_SCHUL_CODE=${s.SD_SCHUL_CODE}&AA_FROM_YMD=${YEAR}0301&AA_TO_YMD=${YEAR + 1}0228`,
      collected_at: new Date().toISOString(),
    }));
    if (db && events.length) {
      const { error } = await db.from("school_events").upsert(events, { onConflict: "school_id,start_date,title,grade" });
      if (error) throw error;
    }
    const exams = events.filter((e) => e.event_type === "midterm" || e.event_type === "final");
    console.log(`  ${row.name}: 일정 ${days.length}일 → 저장 ${events.length}건(시험 ${exams.length})`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => (console.error(e.message ?? e), process.exit(1)));
