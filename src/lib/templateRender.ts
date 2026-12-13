// 디자인 에셋 카드뉴스 템플릿 렌더링. 이미지 레이어는 그대로 그리고, 글자 레이어(제목·머리말·부제·본문 자리)는
// 이미 만들어진 이미지 문구(ImageCopy)로 채운다. 새 LLM 호출 없음. 브라우저 전용(fillSlots 만 순수 함수).
import { tidyCopy, type ImageCopy } from "./imageCopy";
import { TEMPLATE_FONTS } from "./templateFonts";
import type { Age, KindScore } from "./contentKind";
import { LINE_META } from "@/config/templateMeta";

type Box = { x: number; y: number; w: number; h: number; rot?: number }; // rot: 시계 방향 각도(도)
/** 템플릿별 편집 범위(card_templates.layers 에 넣는다). 로고·브랜드 요소를 고정·보호할 때 쓴다. 없으면 자유롭게 고친다. */
export type LayerLock = { move?: boolean; remove?: boolean; style?: boolean };
export type TplLayer =
  | { z: number; type: "image"; url: string; box: Box; lock?: LayerLock }
  | { z: number; type: "text"; box: Box; lock?: LayerLock; px: number; color: string; bold: boolean; align: "left" | "center"; role: "title" | "eyebrow" | "sub" | "body"; idx: number; font?: string; raw?: string }; // font: 원본 글꼴 이름, raw: 원본 예시 문구(라인 고르기에만 씀)
export interface CardTemplate { id: string; deck: string; slide_no: number; layers: TplLayer[]; text_count: number; preview_url: string | null; name?: string | null }

/** 사용자가 결과 카드에서 직접 고친 내용. 템플릿 원본 레이어는 건드리지 않고 그릴 때만 덮어쓴다. */
export interface LayerEdit {
  text?: string; // 글자 자리 문구 직접 수정(없으면 이미지 문구로 채움)
  color?: string; // 글자색 / 그림 레이어는 모양을 살린 채 이 색으로 칠한다
  scale?: number; // 크기 배율(상자 가운데 기준)
  bold?: boolean;
  align?: "left" | "center";
  dx?: number; // 1080 기준 이동
  dy?: number;
  hidden?: boolean;
  photo?: boolean; // 그림 레이어를 올린 사진으로 교체(사진은 IndexedDB layerPhotoKey)
  fit?: "cover" | "contain";
  radius?: number; // 올린 사진 모서리 둥글기(1080 기준 px)
  lh?: number; // 줄 간격 배율(기본 1.25)
  order?: number; // 겹침 순서(없으면 z). 앞으로/뒤로 보내기
}
export interface CardEdits {
  layers?: Record<number, LayerEdit>; // key: 레이어 z (normalize 뒤 기준)
  added?: TextLayer[]; // 사용자가 추가한 글상자
}
export const layerPhotoKey = (itemId: string, tplId: string, z: number) => `lyr:${itemId}:${tplId}:${z}`;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 잠긴 항목을 뺀 실제 적용할 수정(저장된 값이 있어도 템플릿 잠금이 이긴다) */
export function allowed(l: TplLayer, x?: LayerEdit): LayerEdit | undefined {
  if (!x || !l.lock) return x;
  const { move, remove, style } = l.lock;
  return { ...x, ...(move ? { dx: undefined, dy: undefined, scale: undefined } : {}), ...(remove ? { hidden: undefined } : {}), ...(style ? { color: undefined, bold: undefined, align: undefined } : {}) };
}

/** 편집을 반영한 레이어를 그리는 순서(order 없으면 z)로 돌려준다(숨긴 레이어 제외, 추가한 글상자 포함). 가운데가 캔버스 밖으로 나가지 않게 막는다. */
export function applyEdits(layers: TplLayer[], e?: CardEdits): TplLayer[] {
  const key = (l: TplLayer) => e?.layers?.[l.z]?.order ?? l.z;
  const all = [...layers, ...(e?.added ?? [])].sort((a, b) => key(a) - key(b));
  if (!e) return all;
  return all.flatMap((l): TplLayer[] => {
    const x = allowed(l, e.layers?.[l.z]);
    if (!x) return [l];
    if (x.hidden) return [];
    const s = clamp(x.scale ?? 1, 0.3, 3);
    const b = l.box;
    const w = b.w * s, h = b.h * s;
    const cx = clamp(b.x + b.w / 2 + (x.dx ?? 0), 0, 1080), cy = clamp(b.y + b.h / 2 + (x.dy ?? 0), 0, 1080);
    const box = { ...b, x: cx - w / 2, y: cy - h / 2, w, h };
    if (l.type === "image") return [{ ...l, box }];
    return [{ ...l, box, px: l.px * s, color: x.color ?? l.color, bold: x.bold ?? l.bold, align: x.align ?? l.align }];
  });
}

const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", sans-serif';
export type TextLayer = Extract<TplLayer, { type: "text" }>;

/** 글자 자리마다 넣을 문구(z → 문구). 남는 자리는 비운다(템플릿 원래 예시 문구는 쓰지 않는다). */
export function fillSlots(layers: TplLayer[], copy: ImageCopy): Map<number, string> {
  const texts = layers.filter((l): l is TextLayer => l.type === "text");
  const by = (role: TextLayer["role"]) => texts.filter((t) => t.role === role).sort((a, b) => a.idx - b.idx);
  const out = new Map<number, string>(texts.map((t) => [t.z, ""]));
  copy = tidyCopy(copy);
  const titles = by("title");
  const lines = copy.title.filter(Boolean);
  titles.forEach((t, i) => {
    if (i < titles.length - 1) out.set(t.z, lines[i] ?? "");
    else out.set(t.z, lines.slice(i).join(" "));
  });
  by("eyebrow").forEach((t) => out.set(t.z, copy.eyebrow));
  // 줄 앞 번호 동그라미("1" "2")는 번호 그대로 둔다(작은 동그라미가 문구를 먼저 가져가 정작 줄이 비던 문제)
  const badge = (t: TextLayer) => /^\d{1,2}$/.test(t.raw?.trim() ?? "");
  by("body").filter(badge).forEach((t) => out.set(t.z, t.raw!.trim()));
  const slots = by("body").filter((t) => !badge(t));
  // 본문 자리가 항목 수의 정확히 두 배면 "항목 / 설명" 짝으로 채운다(템플릿의 라벨+설명 구조)
  const paired = copy.items.length > 0 && slots.length === copy.items.length * 2 && copy.items.every((x) => x.detail);
  // 짝이 아니면 항목 → 체크 항목 순으로 채운다(빈 자리에 템플릿의 체크박스·띠만 덩그러니 남지 않게)
  const body = paired
    ? copy.items.flatMap((x) => [x.label, x.detail])
    : [...new Set([...copy.items.map((x) => (x.detail ? `${x.label} ${x.detail}` : x.label)), ...copy.points].filter(Boolean))];
  // 부제가 비었는데 본문 자리보다 항목이 많으면 첫 항목을 부제 자리에 넣는다(부제 자리가 빈칸으로 남지 않게)
  const subs = by("sub");
  const sub = copy.sub || (subs.length && body.length > slots.length ? body.shift()! : "");
  subs.forEach((t) => out.set(t.z, sub));
  // 문구가 하나면 맨 앞 칸에(외톨이 칸 무리를 고르지 않게)
  (body.length >= 2 && body.length < slots.length ? siblings(slots, body.length) : slots).forEach((t, i) => out.set(t.z, body[i] ?? ""));
  return out;
}

/**
 * 문구가 칸보다 적을 때 넣을 칸: 모양이 같은 칸 무리(줄 시작 x·글자 크기가 같은 목록 줄, 이름표 띠) 중 문구 수 이상인 가장 작은 무리.
 * 앞 칸부터 넣으면 이름표 하나와 그 값 칸만 차고 나머지 이름표 띠·목록 줄이 빈다. 맞는 무리가 없으면 앞 칸부터.
 */
function siblings(slots: TextLayer[], n: number): TextLayer[] {
  // 정렬값은 믿지 않는다(같은 목록인데 한 줄만 center 인 템플릿이 있다): 왼쪽 끝이나 가운데가 맞으면 같은 줄 시작
  const lined = (a: Box, b: Box) => Math.abs(a.x - b.x) <= 10 || Math.abs(a.x + a.w / 2 - b.x - b.w / 2) <= 10;
  const groups: TextLayer[][] = [];
  for (const t of slots) {
    const g = groups.find(([f]) => lined(f.box, t.box) && Math.max(f.px, t.px) / Math.min(f.px, t.px) <= 1.15);
    if (g) g.push(t);
    else groups.push([t]);
  }
  return groups.filter((g) => g.length >= n).reduce<TextLayer[] | null>((a, g) => (!a || g.length < a.length ? g : a), null) ?? slots;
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

function fit(ctx: CanvasRenderingContext2D, t: TextLayer, text: string, px: number, font: (p: number) => string, k = 1.25) {
  px = Math.max(MIN_PX, px);
  const fits = (s: string) => ctx.measureText(s).width <= t.box.w;
  let lines = [text];
  for (; px >= MIN_PX; px -= 1) {
    ctx.font = font(px);
    lines = wrap(text, fits);
    if (lines.length * px * k <= Math.max(t.box.h, px * 1.3)) return { px, lines };
  }
  // 가장 작은 크기로도 넘치면 들어가는 줄까지만 쓴다(줄은 낱말 단위로 나뉘어 완성된 낱말로 끝난다)
  px = MIN_PX;
  ctx.font = font(px);
  const max = Math.max(1, Math.floor(Math.max(t.box.h, px * 1.3) / (px * k)));
  return { px, lines: wrap(text, fits).slice(0, max) };
}

/**
 * 글자 상자 둘레의 빈 곳(1080 기준 너비·높이). 템플릿 상자는 원래 예시 문구 크기라 문구가 길면 글자가 작아진다.
 * 그래서 다른 글자 상자·그림에 닿기 전까지, 상자를 감싼 띠·카드 그림 안에서 옆(가운데 정렬은 양옆 같이)과 아래로 넓힌다.
 */
export function roomFor(layers: TplLayer[]): Map<number, { w: number; h: number }> {
  const M = 60, GAP = 14;
  const texts = layers.filter((l): l is TextLayer => l.type === "text");
  const hits = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const inside = (a: Box, b: Box) => a.x >= b.x - 2 && a.y >= b.y - 2 && a.x + a.w <= b.x + b.w + 2 && a.y + a.h <= b.y + b.h + 2;
  const out = new Map<number, { w: number; h: number }>();
  for (const t of texts) {
    const b = t.box;
    if (b.rot) continue;
    const imgs = layers.filter((l) => l.type === "image" && !(l.box.w >= 1000 && l.box.h >= 1000));
    // 글자를 감싼 가장 작은 그림(띠·카드)이 넓힐 수 있는 한계, 나머지 그림·글자는 장애물
    const frame = imgs.filter((l) => inside(b, l.box)).sort((p, q) => p.box.w * p.box.h - q.box.w * q.box.h)[0]?.box;
    const L = frame ? frame.x + 20 : M, R = frame ? frame.x + frame.w - 20 : 1080 - M, B = frame ? frame.y + frame.h - 16 : 1080 - M;
    // 상자 안에 걸친 작은 그림(띠 끝 화살표 등)은 글자가 덮지 않게 오히려 폭을 줄인다
    const inner = imgs.filter((l) => hits(b, l.box) && !inside(b, l.box) && l.box.w < b.w * 0.5).map((l) => l.box);
    const blocks = [...texts.filter((o) => o !== t).map((o) => o.box), ...imgs.filter((l) => !inside(b, l.box) && !hits(b, l.box)).map((l) => l.box)];
    const cx = b.x + b.w / 2;
    const row = blocks.filter((o) => o.y < b.y + b.h && o.y + o.h > b.y);
    let left = Math.min(b.x, Math.max(L, ...row.filter((o) => o.x + o.w <= b.x).map((o) => o.x + o.w + GAP)));
    let right = Math.max(b.x + b.w, Math.min(R, ...row.filter((o) => o.x >= b.x + b.w).map((o) => o.x - GAP)));
    for (const o of inner) {
      if (o.x + o.w / 2 >= cx) right = Math.min(right, o.x - GAP / 2);
      else left = Math.max(left, o.x + o.w + GAP / 2);
    }
    if (t.align === "center") {
      const half = Math.min(cx - left, right - cx);
      [left, right] = [cx - half, cx + half];
    } else left = b.x;
    // 글자를 꼭 감싼 띠(이름표 바) 안의 글자는 띠 끝까지(실측: "주제" 크기 상자에 "읽기 속도와 이해"가 잘림), 아니면 상자의 1.8배까지
    const cap = frame && frame.h < b.h * 2.5 ? Infinity : b.w * 1.8;
    const w = inner.length ? Math.max(b.w * 0.5, Math.min(right - left, cap)) : Math.max(b.w, Math.min(right - left, cap));
    const span = { x: t.align === "center" ? b.x + b.w / 2 - w / 2 : b.x, w };
    const below = blocks.filter((o) => o.x < span.x + span.w && o.x + o.w > span.x && o.y >= b.y + b.h * 0.5);
    const bottom = Math.min(B, b.y + Math.max(b.h * 2.2, b.h + 40), ...below.map((o) => o.y - GAP));
    out.set(t.z, { w, h: Math.max(b.h, bottom - b.y) });
  }
  return out;
}

function drawText(ctx: CanvasRenderingContext2D, t: TextLayer, text: string, family: string | null, bold?: boolean, k = 1.25, room?: { w: number; h: number }) {
  // 원본 글꼴 파일은 굵기가 이미 들어 있으니 그대로(사용자가 굵게를 고르면 굵게), 없으면 Pretendard 굵기로 흉내 낸다
  const font = (p: number) => (family ? `${bold ? "bold " : ""}${p}px ${family}, ${FONT}` : `${t.bold ? 800 : 500} ${p}px ${FONT}`);
  // 여러 줄 상자는 t.px 가 크게 잡혀 있어, 원래 예시 문구가 상자에 들어가는 크기를 기준으로 삼는다. 짧은 문구는 템플릿 크기보다 20%까지 키운다
  const max = Math.max(12, t.px);
  const design = t.raw ? Math.min(max * 1.2, fit(ctx, t, t.raw, max, font).px * 1.5) : max;
  // 줄 나누기·크기 맞추기는 둘레 빈 곳까지 쓰고, 위치는 원래 상자 기준(넘치면 아래로 이어진다)
  const big = room ? { ...t, box: { ...t.box, w: room.w, h: room.h } } : t;
  const { px, lines } = fit(ctx, big, text, design, font, k);
  ctx.font = font(px);
  ctx.fillStyle = t.color;
  ctx.textAlign = t.align;
  ctx.textBaseline = "top";
  const lh = px * k;
  const top = t.box.y + Math.max(0, (t.box.h - lh * lines.length) / 2);
  const x = t.align === "center" ? t.box.x + t.box.w / 2 : t.box.x;
  lines.forEach((l, i) => ctx.fillText(l, x, top + i * lh, big.box.w + 4));
}

/** 그림을 상자에 맞춰 그린다(cover: 꽉 채우고 넘치는 곳 자름 / contain: 다 보이게) */
function drawFitted(ctx: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, b: Box, fit: "cover" | "contain", radius = 0) {
  const sc = (fit === "cover" ? Math.max : Math.min)(b.w / img.width, b.h / img.height);
  const w = img.width * sc, h = img.height * sc;
  ctx.save();
  ctx.beginPath();
  if (radius > 0 && ctx.roundRect) ctx.roundRect(b.x, b.y, b.w, b.h, Math.min(radius, b.w / 2, b.h / 2));
  else ctx.rect(b.x, b.y, b.w, b.h);
  ctx.clip();
  ctx.drawImage(img, b.x + (b.w - w) / 2, b.y + (b.h - h) / 2, w, h);
  ctx.restore();
}

/** 투명 부분은 남기고 그림을 한 색으로 칠한다(띠·도형·배경 색 바꾸기) */
function tinted(img: HTMLImageElement, b: Box, color: string) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(b.w));
  c.height = Math.max(1, Math.round(b.h));
  const x = c.getContext("2d")!;
  x.drawImage(img, 0, 0, c.width, c.height);
  x.globalCompositeOperation = "source-in";
  x.fillStyle = color;
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

/** edits: 사용자 수정(없으면 AI 결과 그대로) / photos: 사진으로 바꾼 그림 레이어(z → 이미지) */
export async function renderTemplate(tpl: CardTemplate, copy: ImageCopy, edits?: CardEdits, photos?: Map<number, HTMLImageElement>): Promise<HTMLCanvasElement> {
  await document.fonts?.ready;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 1080;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 1080, 1080);
  const fixed = normalize(tpl.layers);
  const slots = fillSlots(fixed, copy);
  const layers = applyEdits(fixed, edits);
  const pics = await Promise.all(layers.map((l) => (l.type === "image" ? load(l.url) : Promise.resolve(null))));
  const families = await Promise.all(layers.map((l) => (l.type === "text" ? loadFont(l.font) : Promise.resolve(null))));
  const rooms = roomFor(layers.filter((l) => l.type !== "text" || (edits?.layers?.[l.z]?.text ?? slots.get(l.z)))); // 빈 글자 자리는 막지 않는다
  layers.forEach((l, i) => {
    const e = allowed(l, edits?.layers?.[l.z]);
    const photo = l.type === "image" && e?.photo ? photos?.get(l.z) : undefined;
    const text = l.type === "text" ? (e?.text ?? slots.get(l.z) ?? "") : null;
    if (l.type === "image" ? !pics[i] && !photo : !text) return;
    ctx.save();
    // 기울인 레이어는 상자 가운데를 기준으로 돌린다
    if (l.box.rot) {
      const cx = l.box.x + l.box.w / 2, cy = l.box.y + l.box.h / 2;
      ctx.translate(cx, cy);
      ctx.rotate((l.box.rot * Math.PI) / 180);
      ctx.translate(-cx, -cy);
    }
    if (photo) drawFitted(ctx, photo, l.box, e?.fit ?? "cover", e?.radius);
    else if (l.type === "image") ctx.drawImage(e?.color ? tinted(pics[i]!, l.box, e.color) : pics[i]!, l.box.x, l.box.y, l.box.w, l.box.h);
    else drawText(ctx, l, text!, families[i], e?.bold, e?.lh, rooms.get(l.z));
    ctx.restore();
  });
  return cv;
}

let list: Promise<CardTemplate[]> | null = null;
/** 템플릿 목록(한 번만 받아 둔다). 실패하면 빈 목록 — 기본 디자인으로 그린다. */
export function loadTemplates(): Promise<CardTemplate[]> {
  list ??= fetch("/api/templates")
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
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

/** 지금 쓸 수 없는(숨겼거나 지운) 템플릿을 가리키는 이미지가 있는지. ids: 쓸 수 있는 템플릿 id */
export const hasHiddenTemplate = (items: { templateId?: string }[], ids: Set<string>) => items.some((i) => !!i.templateId && i.templateId !== "none" && !ids.has(i.templateId));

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

// 같은 장을 한 번 더 쓰는 비용. 빈 본문 자리 3개(3점씩)보다 크게: 같은 카드가 연달아 나오는 것보다 빈칸 몇 개가 낫다(실측: 소주제 3장이 모두 같은 장)
const REUSE = 10;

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
    const cost = (t: CardTemplate) => fitCost(t, it.copy) + (used.get(t.id) ?? 0) * REUSE; // 같은 장 반복은 피한다
    const best = (it.kind === "thumbnail" ? [slides[0]] : middle).reduce((a, b) => (cost(b) < cost(a) ? b : a));
    used.set(best.id, (used.get(best.id) ?? 0) + 1);
    pick.set(it.id, best.id);
  }
  return items.map((i) => (pick.has(i.id) ? { ...i, templateId: pick.get(i.id) } : i));
}

const bigrams = (s: string) => new Set(s.split(/[^가-힣a-zA-Z0-9]+/).flatMap((w) => Array.from({ length: Math.max(0, w.length - 1) }, (_, i) => w.slice(i, i + 2))));

/**
 * 글에 가장 잘 맞는 라인: 글의 목적 유형(kinds)과 라인 메타데이터가 맞고, 문구 양이 잘 맞으며(빈 자리·겹침 적게), 원본 예시 문구와 낱말이 겹치는 덱.
 * 맞는 유형이 없으면 범용 라인이 앞선다. reason: 고른 이유(내부 기록용).
 */
export function pickLine(items: Slot[], templates: CardTemplate[], kinds: KindScore[] = [], ages: Age[] = []): { deck: string; reason: string } | null {
  if (!items.length || !templates.length) return null;
  const words = bigrams(items.flatMap((i) => [...i.copy.title, i.copy.sub, i.copy.eyebrow, ...i.copy.items.map((x) => x.label)]).join(" "));
  const seed = [...items[0].id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  let best: { deck: string; reason: string } | null = null;
  let bestScore = Infinity;
  for (const deck of [...new Set(templates.map((t) => t.deck))]) {
    const placed = assignLine(items.map((i) => ({ ...i, templateId: undefined })), templates, deck);
    const ids = placed.map((i) => i.templateId); // 표지를 소주제에 다시 쓰는 것도 반복(슬라이드 2장짜리 라인)
    const cost = placed.reduce((s, i) => s + fitCost(templates.find((t) => t.id === i.templateId)!, i.copy), 0) + (ids.length - new Set(ids).size) * REUSE * 3; // 라인을 고를 때는 반복을 더 무겁게: 슬라이드가 모자란 라인(학사일정 2장 등)을 피한다
    const raw = bigrams(templates.filter((t) => t.deck === deck).flatMap((t) => t.layers.map((l) => (l.type === "text" ? l.raw ?? "" : ""))).join(" "));
    const overlap = [...raw].filter((b) => words.has(b)).length;
    const meta = LINE_META[deck];
    const hits = kinds.filter((k) => meta?.kinds.includes(k.kind));
    // 라인이 앞에 둔 유형일수록, 글의 주 유형일수록 더 잘 맞는다(부 유형 여러 개가 주 유형 하나를 이기지 않게)
    const match = hits.reduce((s, k) => s + k.score * (1 - meta!.kinds.indexOf(k.kind) * 0.2) * (k === kinds[0] ? 1 : 0.4), 0) + (meta?.general ? 0.5 : 0);
    // 그림 속 나이대가 글 대상과 전혀 겹치지 않는 라인(중등 글에 유아 등원 라인 등)은 뒤로
    const offAge = !!meta?.ages && ages.length > 0 && !meta.ages.some((a) => ages.includes(a));
    // 메타데이터가 있는데 유형이 하나도 안 맞는 라인: 글자 자리만 잘 맞는다고 뽑히지 않게(실측: 칸 1개짜리 '진로 체험' 라인이 학부모 안내 글에 뽑힘)
    const offKind = !!meta && kinds.length > 0 && !hits.length && !meta.general;
    const jitter = ([...deck].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, seed) % 100) / 1000; // 점수가 같으면 글마다 다른 라인
    // 유형 가중치는 4장 합계 글자 맞춤(빈 자리·반복 비용, 보통 20~40)보다 커야 글 목적이 앞선다(실측: ×1.5 일 때 유형이 다른 라인이 뽑힘)
    const score = cost - overlap * 0.5 - match * 3 + (offAge ? 40 : 0) + (offKind ? 15 : 0) + jitter; // 대상이 다르면 사실상 제외(다른 라인이 없을 때만)
    if (score < bestScore) {
      bestScore = score;
      const why = hits.length ? `유형 ${hits.map((k) => k.kind).join("·")}` : meta?.general ? "맞는 유형 없음 → 범용 라인" : meta ? "유형 안 맞음" : "유형 정보 없음";
      best = { deck, reason: `${why}${offAge ? " / 대상 학령 다름" : ""} / 글자 맞춤 ${cost.toFixed(1)} / 낱말 겹침 ${overlap}` };
    }
  }
  return best;
}
