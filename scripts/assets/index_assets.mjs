// 이미지 에셋 인덱스: 폴더를 한 번 스캔해 asset_images 에 넣고, 쓸 만한 이미지는 Storage(assets 버킷)에 올린다.
// 실행: node --env-file=.env.local scripts/assets/index_assets.mjs <폴더> [--dry-run] [--limit N] [--prefix getty] [--retag]
// - 원본 파일은 옮기거나 지우지 않는다.
// - 같은 내용(sha256)은 한 번만 분석한다. 이미 분석한 행은 건너뛴다(다시 돌려도 비용 0).
// - 짧은 변 300px 미만(색 블록·테두리·작은 조각)은 비전 분석 없이 사용 안 함으로 기록한다.
// - 나머지는 Claude Haiku 5.5 비전으로 1회 분류한다. 라이선스는 사용자가 배포 가능으로 확인함(2026-12-02) → confirmed.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, extname } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ASSET_CATEGORIES, ASSET_MOODS, ASSET_USAGES, IMAGE_TAGS, SUBJECT_TAGS } from "../../src/lib/assetTags.ts";

const args = process.argv.slice(2);
const ROOT = args.find((a) => !a.startsWith("--"));
const DRY = args.includes("--dry-run");
const RETAG = args.includes("--retag");
const LIMIT = args.includes("--limit") ? Number(args[args.indexOf("--limit") + 1]) : Infinity;
const PREFIX = args.includes("--prefix") ? args[args.indexOf("--prefix") + 1] : "getty";
const MIN_SIDE = 300;
const MODEL = "claude-haiku-5-5";
const BUCKET = "assets";
if (!ROOT) throw new Error("폴더를 지정하세요.");

/** PNG/JPEG 머리에서 크기·투명 여부를 읽는다(이미지 라이브러리 없이) */
export function probe(buf) {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const colorType = buf[25];
    const alpha = colorType === 4 || colorType === 6 || buf.includes(Buffer.from("tRNS"));
    return { format: "png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), alpha };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { format: "jpeg", width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), alpha: false };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (/\.(png|jpe?g)$/i.test(e.name)) yield p;
  }
}

const Tagging = z.object({
  is_usable: z.boolean(),
  category: z.enum(ASSET_CATEGORIES),
  mood: z.enum(ASSET_MOODS),
  usages: z.array(z.enum(ASSET_USAGES)).max(5),
  tags: z.array(z.enum(IMAGE_TAGS)).max(6),
  description: z.string(),
});
const PROMPT = `학원 블로그 카드뉴스 이미지에 쓸 에셋을 분류하세요. 보이는 것만 근거로 하고 추측하지 마세요.
- is_usable: 블로그 썸네일·소주제 이미지의 그림 자리에 혼자 써도 의미가 있는 그림이면 true. 단색 도형·빈 종이/테두리/메모지·말풍선 틀·글자 조각·잘린 일부·로고·특정 브랜드가 보이는 것은 false.
- category: 가장 가까운 하나. mood: 가장 가까운 하나.
- usages: thumbnail(글 대표), section_image(소주제 그림), background(배경), banner(가로 띠), card(정리 카드 장식) 중 어울리는 것.
- tags: 그림에 실제로 보이는 것만 최대 6개. 태그마다 그림 속 근거 물체가 있어야 하고, 애매하면 빼세요(빈 배열도 괜찮음).
  · exam 은 시험지·답안지·시험장이 보일 때만, calendar 는 달력이 보일 때만, book 은 책이 보일 때만, classroom 은 교실(칠판·책상 줄)이 보일 때만.
  · study 는 학생이 공부(필기·읽기·문제 풀이)하는 장면일 때만. 회사·업무·그래프·매출·스마트폰·코딩 장면은 study/education/exam 이 아니라 lifestyle.
  · 초등 아이로 보이면 elementary, 중학생·교복이면 middle_school. 영어 글자·알파벳이 보일 때만 english.
- description: 한국어 한 줄(40자 이내)로 무엇이 보이는지.`;

const ai = new Anthropic();
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const usage = { calls: 0, input: 0, output: 0 };

async function tag(buf, format) {
  const res = await ai.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: `image/${format}`, data: buf.toString("base64") } }, { type: "text", text: PROMPT }] }],
    output_config: { format: zodOutputFormat(Tagging), effort: "low" },
  });
  usage.calls++;
  usage.input += res.usage.input_tokens;
  usage.output += res.usage.output_tokens;
  if (res.stop_reason !== "end_turn" || !res.parsed_output) throw new Error(`분석 실패: ${res.stop_reason}`);
  return Tagging.parse(res.parsed_output);
}

async function main() {
  if (!DRY) {
    const { data: buckets } = await db.storage.listBuckets();
    if (!buckets?.some((b) => b.name === BUCKET)) {
      const { error } = await db.storage.createBucket(BUCKET, { public: true, allowedMimeTypes: ["image/png", "image/jpeg"], fileSizeLimit: "5MB" });
      if (error) throw error;
    }
  }
  // PostgREST 는 한 번에 최대 1000행만 주므로 나눠 읽는다. --retag 이면 사용 가능으로 판정된 것만 다시 분석한다(분류 기준을 고쳤을 때).
  const analyzed = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("asset_images").select("sha256, is_usable").not("analyzed_at", "is", null).order("sha256").range(from, from + 999);
    if (error) throw error;
    data.forEach((r) => (!RETAG || !r.is_usable) && analyzed.add(r.sha256));
    if (data.length < 1000) break;
  }

  const seen = new Set();
  const todo = [];
  let files = 0, dup = 0, skipped = 0;
  for await (const p of walk(ROOT)) {
    files++;
    const buf = await readFile(p);
    const sha = createHash("sha256").update(buf).digest("hex");
    if (seen.has(sha)) { dup++; continue; }
    seen.add(sha);
    if (analyzed.has(sha)) { skipped++; continue; }
    const info = probe(buf);
    if (!info) continue;
    todo.push({ p, buf, sha, ...info });
  }
  const small = todo.filter((t) => Math.min(t.width, t.height) < MIN_SIDE);
  const cands = todo.filter((t) => Math.min(t.width, t.height) >= MIN_SIDE).slice(0, LIMIT);
  console.log(`파일 ${files} / 중복 ${dup} / 이미 분석 ${skipped} / 작은 조각 ${small.length} / 비전 분석 대상 ${cands.length}`);
  if (DRY) return;

  const row = (t, extra) => ({
    sha256: t.sha,
    file_path: extra.file_path ?? null,
    filename: relative(ROOT, t.p),
    source_path: t.p,
    width: t.width,
    height: t.height,
    format: t.format,
    bytes: t.buf.length,
    has_alpha: t.alpha,
    license_status: "confirmed",
    analyzed_at: new Date().toISOString(),
    ...extra,
  });
  // 작은 조각: 분석 없이 사용 안 함
  for (let i = 0; i < small.length; i += 200) {
    const { error: e } = await db.from("asset_images").upsert(small.slice(i, i + 200).map((t) => row(t, { file_path: t.p, is_usable: false, analyzed_by: "size-filter" })), { onConflict: "sha256" });
    if (e) throw e;
  }

  let usable = 0, failed = 0;
  const queue = [...cands];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let t; (t = queue.shift()); ) {
        try {
          const g = await tag(t.buf, t.format);
          let file_path = t.p;
          if (g.is_usable) {
            file_path = `${PREFIX}/${t.sha}${extname(t.p).toLowerCase().replace(".jpeg", ".jpg")}`;
            const up = await db.storage.from(BUCKET).upload(file_path, t.buf, { contentType: `image/${t.format}`, upsert: true });
            if (up.error) throw up.error;
            usable++;
          }
          const { error: e } = await db.from("asset_images").upsert(
            row(t, {
              file_path,
              is_usable: g.is_usable,
              category: g.category,
              mood: g.mood,
              usages: g.usages,
              tags: g.tags,
              subjects: g.tags.filter((x) => SUBJECT_TAGS.includes(x)),
              description: g.description,
              analyzed_by: MODEL,
            }),
            { onConflict: "sha256" },
          );
          if (e) throw e;
        } catch (err) {
          failed++;
          console.warn("실패", relative(ROOT, t.p), String(err).slice(0, 160));
        }
      }
    }),
  );
  const usd = (usage.input * 0.1 + usage.output * 0.5) / 1e6;
  console.log(`분석 ${usage.calls}회, 사용 가능 ${usable}, 실패 ${failed}, 입력 ${usage.input} / 출력 ${usage.output} 토큰, 약 $${usd.toFixed(4)}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => (console.error(e), process.exit(1)));
