// 실제 에셋 인덱스(Supabase, 읽기 전용)로 실측 본문의 이미지 태그를 매칭해 본다. 실행: set -a; . ./.env.local; set +a; LIVE=1 npx vitest run tests/live/assetMatch.live.test.ts
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { planImages } from "@/lib/assetMatch";

describe.skipIf(!process.env.LIVE)("에셋 매칭 실측", () => {
  it("행당중 기말고사 글의 이미지 자리", async () => {
    const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const { data } = await db.from("asset_images").select("id, file_path, tags, usages, category, has_alpha, description").eq("is_usable", true).eq("license_status", "confirmed");
const assets = (data ?? []).map((a: { id: string; file_path: string; tags: string[]; usages: string[]; category: string; has_alpha: boolean; description: string }) => ({ id: a.id, url: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/assets/${a.file_path}`, tags: a.tags, usages: a.usages, category: a.category, hasAlpha: a.has_alpha, description: a.description }));
// 앞 단계 실측 본문(행당중 2학년 기말고사)의 소제목·image_tags
const draft = { title: "행당중 2학년 영어 기말고사｜범위 확인부터 서술형까지 지금 할 일", introduction: ["."], conclusion: ["."], hashtags: ["a"], sections: [
  { heading: "시험 날짜는 학사일정으로, 범위는 학교 공지로 확인하세요", paragraphs: ["."], bullets: null, table: null, example: null },
  { heading: "확인한 범위를 교과서 단원 기준으로 쪼개 기간을 나누세요", paragraphs: ["."], bullets: ["교과서 단원", "프린트", "부교재"], table: null, example: null },
  { heading: "문법은 단원에서 자주 틀리는 형태부터 짚으세요", paragraphs: ["."], bullets: null, table: null, example: null },
  { heading: "서술형은 본문 문장을 보지 않고 직접 써서 채점하세요", paragraphs: ["."], bullets: null, table: null, example: null } ] };
const tags = [{ section_index: -1, tags: ["middle_school","english","exam","student"] }, { section_index: 0, tags: ["calendar","study","exam"] }, { section_index: 1, tags: ["book","classroom","middle_school"] }, { section_index: 2, tags: ["grammar","reading","vocabulary"] }, { section_index: 3, tags: ["writing","english","study"] }];
const plan = planImages(draft as never, tags, "내신 대비", assets);
console.log("usable assets:", assets.length);
for (const p of plan) console.log(p.target.kind, p.target.sectionIndex, "|", p.copy.visual, "| title:", p.copy.title.join("/"), "| auto:", p.auto ? `${p.auto.score} ${p.auto.description}` : "-", "| cands:", p.candidates.map(c => `${c.score}:${c.description}`).join(" ; "));
expect(plan[0].copy.title.length).toBeGreaterThan(0);
    console.log(JSON.stringify(plan.map(p => p.auto?.url ?? p.candidates[0]?.url ?? null)));
  });
});
