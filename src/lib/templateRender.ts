// 디자인 에셋 카드뉴스 템플릿 렌더링. 이미지 레이어는 그대로 그리고, 글자 레이어(제목·머리말·부제·본문 자리)는
// 이미 만들어진 이미지 문구(ImageCopy)로 채운다. 새 LLM 호출 없음. 브라우저 전용(fillSlots 만 순수 함수).
import type { ImageCopy } from "./imageCopy";
import { TEMPLATE_FONTS } from "./templateFonts";

type Box = { x: number; y: number; w: number; h: number; rot?: number }; // rot: 시계 방향 각도(도)
export type TplLayer =
  | { z: number; type: "image"; url: string; box: Box }
  | { z: number; type: "text"; box: Box; px: number; color: string; bold: boolean; align: "left" | "center"; role: "title" | "eyebrow" | "sub" | "body"; idx: number; font?: string; raw?: string }; // font: 원본 글꼴 이름, raw: 원본 예시 문구(라인 고르기에만 씀)
export interface CardTemplate { id: string; deck: string; slide_no: number; layers: TplLayer[]; text_count: number; preview_url: string | null }

const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", sans-serif';
type TextLayer = Extract<TplLayer, { type: "text" }>;

/** 글자 자리마다 넣을 문구(z → 문구). 남는 자리는 비운다(템플릿 원래 예시 문구는 쓰지 않는다). */
export function fillSlots(layers: TplLayer[], copy: ImageCopy): Map<number, string> {
  const texts = layers.filter((l): l is TextLayer => l.type === "text");
  const by = (role: TextLayer["role"]) => texts.filter((t) => t.role === role).sort((a, b) => a.idx - b.idx);
  const out = new Map<number, string>(texts.map((t) => [t.z, ""]));
  const titles = by("title");
  const lines = copy.title.filter(Boolean);
  titles.forEach((t, i) => {
    if (i < titles.length - 1) out.set(t.z, lines[i] ?? "");
    else out.set(t.z, lines.slice(i).join(" "));
  });
  by("eyebrow").forEach((t) => out.set(t.z, copy.eyebrow));
  by("sub").forEach((t) => out.set(t.z, copy.sub));
  const slots = by("body");
  // 본문 자리가 항목 수의 정확히 두 배면 "항목 / 설명" 짝으로 채운다(템플릿의 라벨+설명 구조)
  const paired = copy.items.length > 0 && slots.length === copy.items.length * 2 && copy.items.every((x) => x.detail);
  // 짝이 아니면 항목 → 체크 항목 순으로 채운다(빈 자리에 템플릿의 체크박스·띠만 덩그러니 남지 않게)
  const body = paired
    ? copy.items.flatMap((x) => [x.label, x.detail])
    : [...new Set([...copy.items.map((x) => (x.detail ? `${x.label} ${x.detail}` : x.label)), ...copy.points].filter(Boolean))];
  slots.forEach((t, i) => out.set(t.z, body[i] ?? ""));
  return out;
}

/**
 * 원본 배치를 글 넣기 좋게 고친다.
 * - 한 줄에 나란히 놓인 제목 조각("독도" "는 왜")은 한 상자로 합친다(조각마다 다른 문구가 들어가면 뒤섞여 읽힌다).
 * - 위에 그려지는 그림이 글자 상자 아랫부분을 가리면 그 그림 위까지만 쓴다.
 */
export function normalize(layers: TplLayer[]): TplLayer[] {
  const titles = layers.filter((l): l is TextLayer => l.type === "text" && l.role === "title").sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const rows: TextLayer[][] = [];
  for (const t of titles) {
    const row = rows.find((r) => Math.abs(r[0].box.y - t.box.y) < t.box.h / 2);
    if (row) row.push(t);
    else rows.push([t]);
  }
  const merged = new Map<number, TextLayer>();
  const drop = new Set<number>();
  rows.forEach((r, i) => {
    r.sort((a, b) => a.box.x - b.box.x);
    const x = Math.min(...r.map((t) => t.box.x)), w = Math.max(...r.map((t) => t.box.x + t.box.w)) - x;
    const y = Math.min(...r.map((t) => t.box.y)), h = Math.max(...r.map((t) => t.box.y + t.box.h)) - y;
    r.slice(1).forEach((t) => drop.add(t.z));
    const align = r.length > 1 && Math.abs(x + w / 2 - 540) < 60 ? "center" : r[0].align;
    merged.set(r[0].z, { ...r[0], idx: i, align, box: { ...r[0].box, x, y, w, h }, raw: r.map((t) => t.raw ?? "").join(" ") });
  });
  return layers
    .filter((l) => l.type !== "text" || !drop.has(l.z))
    .map((l) => {
      if (l.type !== "text") return l;
      let t = merged.get(l.z) ?? l;
      for (const im of layers) {
        const b = t.box;
        const covers = im.type === "image" && im.z > t.z && im.box.w < 1000 && im.box.w >= b.w * 0.4 && im.box.y > b.y + b.h * 0.25 && im.box.y < b.y + b.h && im.box.x < b.x + b.w * 0.7 && im.box.x + im.box.w > b.x + b.w * 0.3;
        if (covers) t = { ...t, box: { ...b, h: im.box.y - b.y } };
      }
      return t;
    });
}

const images = new Map<string, Promise<HTMLImageElement | null>>();
function load(url: string) {
  if (!images.has(url))
    images.set(
      url,
      new Promise((res) => {
        const img = new Image();
        img.crossOrigin = "anonymous"; // 공개 Storage(CORS *): 캔버스를 PNG 로 내보낼 수 있게
        img.onload = () => res(img);
        img.onerror = () => res(null); // 깨진 레이어는 건너뛴다
        img.src = url;
      }),
    );
  return images.get(url)!;
}

/** 원본 글꼴을 한 번만 불러온다(실패하면 null → Pretendard) */
const fonts = new Map<string, Promise<string | null>>();
function loadFont(name?: string): Promise<string | null> {
  const url = name && TEMPLATE_FONTS[name];
  if (!url || typeof FontFace === "undefined") return Promise.resolve(null);
  if (!fonts.has(name!))
    fonts.set(
      name!,
      new FontFace(`tpl-${name}`, `url("${url}")`)
        .load()
        .then((f) => (document.fonts.add(f), `"tpl-${name}"`))
        .catch(() => null),
    );
  return fonts.get(name!)!;
}

/** 단어 단위로 줄을 나눈다(한 단어가 너무 길면 글자 단위) */
export function wrap(text: string, fits: (s: string) => boolean): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (!cur || fits(`${cur} ${w}`)) cur = cur ? `${cur} ${w}` : w;
    else {
      lines.push(cur);
      cur = w;
    }
    while (cur.length > 1 && !fits(cur)) {
      let i = cur.length - 1;
      while (i > 1 && !fits(cur.slice(0, i))) i--;
      lines.push(cur.slice(0, i));
      cur = cur.slice(i);
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** px 에서 시작해 상자(높이 포함) 안에 들어갈 때까지 줄바꿈하며 글자를 줄인다 */
const MIN_PX = 20; // 1080px 카드에서 이보다 작으면 블로그에서 읽히지 않는다

function fit(ctx: CanvasRenderingContext2D, t: TextLayer, text: string, px: number, font: (p: number) => string) {
  px = Math.max(MIN_PX, px);
  const fits = (s: string) => ctx.measureText(s).width <= t.box.w;
  let lines = [text];
  for (; px >= MIN_PX; px -= 1) {
    ctx.font = font(px);
    lines = wrap(text, fits);
    if (lines.length * px * 1.25 <= Math.max(t.box.h, px * 1.3)) return { px, lines };
  }
  // 가장 작은 크기로도 넘치면 더 줄이지 않고 들어가는 줄까지만 쓰고 "…"
  px = MIN_PX;
  ctx.font = font(px);
  const max = Math.max(1, Math.floor(Math.max(t.box.h, px * 1.3) / (px * 1.25)));
  lines = wrap(text, fits).slice(0, max);
  let last = lines[max - 1] ?? "";
  while (last.length > 1 && !fits(`${last}…`)) last = last.slice(0, -1);
  lines[lines.length - 1] = `${last.trimEnd()}…`;
  return { px, lines };
}

function drawText(ctx: CanvasRenderingContext2D, t: TextLayer, text: string, family: string | null) {
  // 원본 글꼴 파일은 굵기가 이미 들어 있으니 그대로, 없으면 Pretendard 굵기로 흉내 낸다
  const font = (p: number) => (family ? `${p}px ${family}, ${FONT}` : `${t.bold ? 800 : 500} ${p}px ${FONT}`);
  // 여러 줄 상자는 t.px 가 크게 잡혀 있어, 원래 예시 문구가 상자에 들어가는 크기를 기준으로 삼고 짧은 문구는 1.5배까지만 키운다
  const max = Math.max(12, t.px);
  const design = t.raw ? Math.min(max, fit(ctx, t, t.raw, max, font).px * 1.5) : max;
  const { px, lines } = fit(ctx, t, text, design, font);
  ctx.font = font(px);
  ctx.fillStyle = t.color;
  ctx.textAlign = t.align;
  ctx.textBaseline = "top";
  const lh = px * 1.25;
  const top = t.box.y + Math.max(0, (t.box.h - lh * lines.length) / 2);
  const x = t.align === "center" ? t.box.x + t.box.w / 2 : t.box.x;
  lines.forEach((l, i) => ctx.fillText(l, x, top + i * lh, t.box.w + 4));
}

export async function renderTemplate(tpl: CardTemplate, copy: ImageCopy): Promise<HTMLCanvasElement> {
  await document.fonts?.ready;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1080;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 1080, 1080);
  const fixed = normalize(tpl.layers);
  const slots = fillSlots(fixed, copy);
  const layers = [...fixed].sort((a, b) => a.z - b.z);
  const pics = await Promise.all(layers.map((l) => (l.type === "image" ? load(l.url) : Promise.resolve(null))));
  const families = await Promise.all(layers.map((l) => (l.type === "text" ? loadFont(l.font) : Promise.resolve(null))));
  layers.forEach((l, i) => {
    const text = l.type === "text" ? slots.get(l.z) : null;
    if (l.type === "image" ? !pics[i] : !text) return;
    ctx.save();
    // 기울인 레이어는 상자 가운데를 기준으로 돌린다
    if (l.box.rot) {
      const cx = l.box.x + l.box.w / 2, cy = l.box.y + l.box.h / 2;
      ctx.translate(cx, cy);
      ctx.rotate((l.box.rot * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }
    if (l.type === "image") ctx.drawImage(pics[i]!, l.box.x, l.box.y, l.box.w, l.box.h);
    else drawText(ctx, l, text!, families[i]);
    ctx.restore();
  });
  return cv;
}

let list: Promise<CardTemplate[]> | null = null;
/** 템플릿 목록(한 번만 받아 둔다). 실패하면 빈 목록 — 기본 디자인으로 그린다. */
export function loadTemplates(): Promise<CardTemplate[]> {
  list ??= fetch("/api/templates")
    .then((r) => (r.ok ? r.json() : { templates: [] }))
    .then((j) => j.templates ?? [])
    .catch(() => {
      list = null;
      return [];
    });
  return list;
}

// ---------- 라인: 같은 덱(untitled-1 의 1~13 슬라이드처럼)이 한 라인. 글 하나의 이미지는 한 라인으로 맞춘다 ----------
type Slot = { id: string; kind: "thumbnail" | "section"; sectionIndex: number | null; copy: ImageCopy; templateId?: string };

export const deckOf = (id?: string | null) => (id && id !== "none" && id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : null);

/** 이 글이 쓰는 라인. "none" 은 기본 디자인, null 은 아직 정하지 않음 */
export function lineOf(items: { templateId?: string }[]): string | null {
  const t = items.find((i) => i.templateId)?.templateId;
  return t === "none" ? "none" : deckOf(t);
}

/** 글자 자리와 문구가 어긋난 정도(0이 가장 잘 맞음): 빈 자리, 자리에 비해 긴 문구(글자가 작아짐), 자리가 없어 빠지는 항목 */
export function fitCost(tpl: CardTemplate, copy: ImageCopy): number {
  const layers = normalize(tpl.layers);
  const filled = fillSlots(layers, copy);
  let cost = 0;
  let bodies = 0;
  for (const l of layers) {
    if (l.type !== "text") continue;
    if (l.role === "body") bodies++;
    const text = filled.get(l.z) ?? "";
    if (!text) {
      cost += l.role === "body" ? 3 : 1;
      continue;
    }
    // 한글은 대략 정사각형 글자: 한 줄 글자 수 × 줄 수가 대략의 자리 크기
    const room = Math.max(1, l.box.w / (l.px * 0.95)) * Math.max(1, Math.floor(l.box.h / (l.px * 1.2)));
    cost += Math.min(3, Math.max(0, text.length / room - 1)) * 2;
  }
  return cost + Math.max(0, (copy.items.length || copy.points.filter(Boolean).length) - bodies);
}

const order = (a: Slot, b: Slot) => (a.kind === "thumbnail" ? -1 : b.kind === "thumbnail" ? 1 : (a.sectionIndex ?? 0) - (b.sectionIndex ?? 0));

/** templateId 가 비어 있는 이미지에 라인의 슬라이드를 배정한다. 썸네일은 표지(첫 장), 소주제는 가운데 장 중 문구가 가장 잘 맞고 덜 겹치는 것. */
export function assignLine<T extends Slot>(items: T[], templates: CardTemplate[], deck: string): T[] {
  if (deck === "none") return items.map((i) => (i.templateId ? i : { ...i, templateId: "none" }));
  const slides = templates.filter((t) => t.deck === deck).sort((a, b) => a.slide_no - b.slide_no);
  if (!slides.length) return items;
  const middle = slides.length >= 3 ? slides.slice(1, -1) : slides;
  const used = new Map<string, number>();
  items.forEach((i) => i.templateId && used.set(i.templateId, (used.get(i.templateId) ?? 0) + 1));
  const pick = new Map<string, string>();
  for (const it of [...items].sort(order)) {
    if (it.templateId) continue;
    const cost = (t: CardTemplate) => fitCost(t, it.copy) + (used.get(t.id) ?? 0) * 4; // 같은 장 반복은 피한다
    const best = (it.kind === "thumbnail" ? [slides[0]] : middle).reduce((a, b) => (cost(b) < cost(a) ? b : a));
    used.set(best.id, (used.get(best.id) ?? 0) + 1);
    pick.set(it.id, best.id);
  }
  return items.map((i) => (pick.has(i.id) ? { ...i, templateId: pick.get(i.id) } : i));
}

const bigrams = (s: string) => new Set(s.split(/[^가-힣a-zA-Z0-9]+/).flatMap((w) => Array.from({ length: Math.max(0, w.length - 1) }, (_, i) => w.slice(i, i + 2))));

/** 글에 가장 잘 맞는 라인: 문구 양이 잘 맞고(빈 자리·겹침 적게), 원본 예시 문구와 낱말이 많이 겹치는 덱 */
export function pickLine(items: Slot[], templates: CardTemplate[]): string | null {
  if (!items.length || !templates.length) return null;
  const words = bigrams(items.flatMap((i) => [...i.copy.title, i.copy.sub, i.copy.eyebrow, ...i.copy.items.map((x) => x.label)]).join(" "));
  const seed = [...items[0].id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  let best: string | null = null;
  let bestScore = Infinity;
  for (const deck of [...new Set(templates.map((t) => t.deck))]) {
    const placed = assignLine(items.map((i) => ({ ...i, templateId: undefined })), templates, deck);
    const ids = placed.filter((i) => i.kind === "section").map((i) => i.templateId);
    const cost = placed.reduce((s, i) => s + fitCost(templates.find((t) => t.id === i.templateId)!, i.copy), 0) + (ids.length - new Set(ids).size) * 4;
    const raw = bigrams(templates.filter((t) => t.deck === deck).flatMap((t) => t.layers.map((l) => (l.type === "text" ? l.raw ?? "" : ""))).join(" "));
    const overlap = [...raw].filter((b) => words.has(b)).length;
    const jitter = ([...deck].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, seed) % 100) / 1000; // 점수가 같으면 글마다 다른 라인
    const score = cost - overlap * 0.5 + jitter;
    if (score < bestScore) {
      bestScore = score;
      best = deck;
    }
  }
  return best;
}
