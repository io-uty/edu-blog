// 1:1 블로그 이미지를 Canvas로 그린다. 글자·로고·체크 항목은 모두 코드로 렌더링하고,
// 일러스트(선택)는 이미지로 받아 배치만 한다. 브라우저 전용.
// 카드뉴스 템플릿은 3종(사람이 손으로 꾸민 느낌의 파스텔 디자인): 클립 노트(학습 팁 공책), 파일 폴더(분석 리포트), 말풍선(학원 소식 알림판).
import type { ImageCopy, ImageKind } from "./imageCopy";
import type { ImageDesign, ImageLayout } from "./settings";

export const SIZE = 1080;
const FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", sans-serif';

export interface RenderInput {
  kind: ImageKind;
  copy: ImageCopy;
  design: ImageDesign;
  layout: ImageLayout;
  illustration?: Pic | null;
  logo?: HTMLImageElement | null;
}

type Ctx = CanvasRenderingContext2D;
type Pic = HTMLImageElement | HTMLCanvasElement;
type Row = { label: string; detail: string };

// ---------- 공용 도구 ----------

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

async function ensureFonts(text: string) {
  if (typeof document === "undefined" || !document.fonts) return;
  await Promise.all([900, 800, 700, 600, 500].map((w) => document.fonts.load(`${w} 80px "Pretendard Variable"`, text).catch(() => [])));
}

const font = (w: number, size: number) => `${w} ${size}px ${FONT}`;

/** maxW 안에 들어가는 가장 큰 글자 크기 */
function fit(ctx: Ctx, text: string, weight: number, maxW: number, max: number, min: number) {
  let s = max;
  for (; s > min; s -= 2) {
    ctx.font = font(weight, s);
    if (ctx.measureText(text).width <= maxW) break;
  }
  ctx.font = font(weight, s);
  return s;
}

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function luminance(hex: string) {
  const m = hex.replace("#", "").match(/.{2}/g);
  if (!m) return 1;
  const [r, g, b] = m.slice(0, 3).map((v) => parseInt(v, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function seeded(seed: number) {
  let s = seed || 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function mix(a: string, b: string, t: number) {
  const pa = a.replace("#", "").match(/.{2}/g)?.map((v) => parseInt(v, 16)) ?? [255, 255, 255];
  const pb = b.replace("#", "").match(/.{2}/g)?.map((v) => parseInt(v, 16)) ?? [255, 255, 255];
  return "#" + [0, 1, 2].map((i) => Math.round(pa[i] + (pb[i] - pa[i]) * t).toString(16).padStart(2, "0")).join("");
}

/**
 * 생성 사진의 'AI 광택'을 걷어내는 필름 마감: 채도 10%↓, 검정을 살짝 띄우고(매트), 아주 약한 웜톤, 고운 그레인.
 * 그림에만 적용하고 글자·로고에는 적용하지 않는다. 같은 이미지는 늘 같은 결과(시드 고정).
 */
export function photoFinish(img: Pic, seed: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const im = ctx.getImageData(0, 0, c.width, c.height);
  const p = im.data;
  const rnd = seeded(seed);
  for (let i = 0; i < p.length; i += 4) {
    const l = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    const n = (rnd() + rnd() - 1) * 14;
    p[i] = 11 + 0.93 * (l + (p[i] - l) * 0.9) + n;
    p[i + 1] = 8 + 0.93 * (l + (p[i + 1] - l) * 0.9) + n;
    p[i + 2] = 5 + 0.93 * (l + (p[i + 2] - l) * 0.9) + n;
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

/** 글자가 maxW 를 넘으면 뒤 낱말부터 뺀다(말줄임표 없이 완성된 낱말로 끝낸다) */
function ellipsize(ctx: Ctx, text: string, maxW: number) {
  if (ctx.measureText(text).width <= maxW) return text;
  const words = text.split(" ");
  while (words.length > 1 && ctx.measureText(words.join(" ")).width > maxW) words.pop();
  let t = words.join(" ");
  while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -1);
  return t;
}

/** 띄어쓰기 단위로 maxW 안에서 줄을 나눈다(넘치는 마지막 줄은 낱말 단위로 줄인다) */
function wrap(ctx: Ctx, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const t = cur ? `${cur} ${w}` : w;
    if (!cur || ctx.measureText(t).width <= maxW) cur = t;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  const kept = lines.slice(0, maxLines);
  if (lines.length > maxLines) kept[maxLines - 1] = lines.slice(maxLines - 1).join(" ");
  return kept.map((l) => ellipsize(ctx, l, maxW));
}

function drawCover(ctx: Ctx, img: Pic) {
  const sc = Math.max(SIZE / img.width, SIZE / img.height);
  ctx.drawImage(img, (SIZE - img.width * sc) / 2, (SIZE - img.height * sc) / 2, img.width * sc, img.height * sc);
}

/** 사진을 주어진 영역에 cover로 채운다(가운데 기준) */
function drawPhotoIn(ctx: Ctx, img: Pic, x: number, y: number, w: number, h: number) {
  const sc = Math.max(w / img.width, h / img.height);
  const dw = img.width * sc;
  const dh = img.height * sc;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  ctx.restore();
}

/** 로고를 높이 h로 그린다. align: 기준 x가 왼쪽/가운데/오른쪽 */
function drawLogo(ctx: Ctx, logo: HTMLImageElement, x: number, y: number, h: number, align: "left" | "center" | "right") {
  const w = Math.min(h * 6, (logo.width / logo.height) * h);
  const lx = align === "left" ? x : align === "center" ? x - w / 2 : x - w;
  ctx.drawImage(logo, lx, y, w, h);
}

/** 종이 질감: 아주 고운 점 노이즈 */
function grain(ctx: Ctx, alpha: number, seed: number) {
  const rnd = seeded(seed);
  ctx.save();
  for (let i = 0; i < 9000; i++) {
    ctx.fillStyle = rnd() < 0.5 ? `rgba(0,0,0,${alpha})` : `rgba(255,255,255,${alpha * 1.5})`;
    ctx.fillRect(rnd() * SIZE, rnd() * SIZE, 2, 2);
  }
  ctx.restore();
}

/** 종이 클립(선 하나로 세 번 꺾인 철사) */
function paperclip(ctx: Ctx, x: number, y: number, scale: number, deg: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.lineWidth = 6.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.shadowColor = "rgba(0,0,0,0.22)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetX = 3;
  ctx.shadowOffsetY = 5;
  ctx.beginPath();
  ctx.moveTo(10, 100);
  ctx.lineTo(10, 0);
  ctx.arc(21, 0, 11, Math.PI, 0);
  ctx.lineTo(32, 124);
  ctx.arc(16, 124, 16, 0, Math.PI);
  ctx.lineTo(0, -12);
  ctx.arc(21, -12, 21, Math.PI, 0);
  ctx.lineTo(42, 86);
  ctx.stroke();
  ctx.restore();
}

// ---------- 손그림 소품: 디자이너가 손으로 꾸민 느낌(살짝 흔들리는 선, 테이프, 형광펜, 낙서 별) ----------
// 장식은 글 내용과 상관없는 그림을 넣지 않고, 종이·필기구 소품과 도형만 쓴다.

const PASTEL = { sky: "#CFE6F4", mint: "#D4EDC8", coral: "#F8BBA8", butter: "#FCE7A4", cream: "#FFFDF6" };

/** 같은 카드는 늘 같은 모양, 카드마다 조금씩 다른 손맛(기울기·흔들림) */
const seedOf = (c: ImageCopy) => [...(c.title.join("") + c.sub + c.eyebrow)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 17) % 2147483646 + 1;

function pen(ctx: Ctx, color: string, w: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
}

/** 물결 밑줄 */
function squiggle(ctx: Ctx, x: number, y: number, w: number, rnd: () => number, color: string, lw = 5) {
  ctx.save();
  pen(ctx, color, lw);
  ctx.beginPath();
  const n = Math.max(3, Math.round(w / 40));
  const step = w / n;
  ctx.moveTo(x, y);
  for (let i = 0; i < n; i++) ctx.quadraticCurveTo(x + step * (i + 0.5), y + (i % 2 ? 9 : -9) + (rnd() - 0.5) * 4, x + step * (i + 1), y + (rnd() - 0.5) * 3);
  ctx.stroke();
  ctx.restore();
}

/** 손으로 두른 동그라미(끝이 살짝 겹친다) */
function handCircle(ctx: Ctx, cx: number, cy: number, rx: number, ry: number, rnd: () => number, color: string, lw = 4) {
  ctx.save();
  pen(ctx, color, lw);
  ctx.beginPath();
  const a0 = rnd() * Math.PI * 2;
  const ph = rnd() * 6;
  for (let i = 0, t = 0; t <= Math.PI * 2 + 0.5; i++, t = i * 0.08) {
    const k = 1 + 0.05 * Math.sin(t * 2 + ph) + t * 0.012;
    const px = cx + Math.cos(a0 + t) * rx * k;
    const py = cy + Math.sin(a0 + t) * ry * k;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}

/** 낙서 별(꼭짓점 길이가 조금씩 다르다) */
function doodleStar(ctx: Ctx, x: number, y: number, r: number, rnd: () => number, color: string, fill?: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate((rnd() - 0.5) * 0.5);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const len = (i % 2 ? r * 0.46 : r) * (0.9 + rnd() * 0.18);
    if (i === 0) ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len);
    else ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  pen(ctx, color, Math.max(3, r * 0.11));
  ctx.stroke();
  ctx.restore();
}

/** 반짝이(네 갈래 선) */
function sparkle(ctx: Ctx, x: number, y: number, s: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  pen(ctx, color, 3.5);
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.quadraticCurveTo(0, 0, s, 0);
  ctx.quadraticCurveTo(0, 0, 0, s);
  ctx.quadraticCurveTo(0, 0, -s, 0);
  ctx.quadraticCurveTo(0, 0, 0, -s);
  ctx.stroke();
  ctx.restore();
}

/** 마스킹 테이프(양끝이 뜯긴 반투명 띠) */
function tape(ctx: Ctx, cx: number, cy: number, w: number, h: number, deg: number, color: string) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(w / 2, -h / 2);
  for (let i = 1; i <= 6; i++) ctx.lineTo(w / 2 + (i % 2 ? -6 : 0), -h / 2 + (h * i) / 6);
  for (let i = 6; i >= 0; i--) ctx.lineTo(-w / 2 + (i % 2 ? 6 : 0), -h / 2 + (h * i) / 6);
  ctx.closePath();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = color;
  ctx.shadowColor = "rgba(0,0,0,0.08)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(-w / 2 + 10, -h / 2 + 5, w - 20, h * 0.2);
  ctx.restore();
}

/** 형광펜으로 한 번 그은 자국(글자 뒤에 깐다) */
function highlighter(ctx: Ctx, x: number, y: number, w: number, h: number, rnd: () => number, color: string) {
  const j = () => (rnd() - 0.5) * 7;
  ctx.save();
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - 8 + j(), y + h * 0.12 + j());
  ctx.lineTo(x + w + 8 + j(), y + j());
  ctx.lineTo(x + w + 2 + j(), y + h + j());
  ctx.lineTo(x - 4 + j(), y + h * 0.96 + j());
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 손으로 그린 화살표(휘어진 줄 + 머리) */
function handArrow(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, bend: number, color: string, lw = 4.5) {
  const cx = (x1 + x2) / 2 - (y2 - y1) * bend;
  const cy = (y1 + y2) / 2 + (x2 - x1) * bend;
  ctx.save();
  pen(ctx, color, lw);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.quadraticCurveTo(cx, cy, x2, y2);
  ctx.stroke();
  const a = Math.atan2(y2 - cy, x2 - cx);
  ctx.beginPath();
  ctx.moveTo(x2 - 20 * Math.cos(a - 0.5), y2 - 20 * Math.sin(a - 0.5));
  ctx.lineTo(x2, y2);
  ctx.lineTo(x2 - 20 * Math.cos(a + 0.5), y2 - 20 * Math.sin(a + 0.5));
  ctx.stroke();
  ctx.restore();
}

/** 손그림 체크박스(네모가 살짝 비뚤고, 체크가 칸 밖으로 삐져나온다) */
function handCheck(ctx: Ctx, x: number, y: number, s: number, rnd: () => number, ink: string, mark: string) {
  const j = () => (rnd() - 0.5) * 3;
  ctx.save();
  pen(ctx, ink, 3);
  ctx.beginPath();
  ctx.moveTo(x + j(), y + j());
  ctx.lineTo(x + s + j(), y + j());
  ctx.lineTo(x + s + j(), y + s + j());
  ctx.lineTo(x + j(), y + s + j());
  ctx.closePath();
  ctx.stroke();
  pen(ctx, mark, 5);
  ctx.beginPath();
  ctx.moveTo(x + s * 0.15, y + s * 0.5);
  ctx.lineTo(x + s * 0.42, y + s * 0.82);
  ctx.lineTo(x + s * 1.1, y - s * 0.18);
  ctx.stroke();
  ctx.restore();
}

/** 기울인 종이 한 장(부드러운 그림자). draw 는 종이 가운데를 원점으로 한 좌표에서 그린다(줄·여백선 등) */
function paperSheet(ctx: Ctx, x: number, y: number, w: number, h: number, deg: number, fill: string, draw?: () => void) {
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.shadowColor = "rgba(70,45,20,0.16)";
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 8;
  rr(ctx, -w / 2, -h / 2, w, h, 6);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.shadowColor = "transparent";
  draw?.();
  ctx.restore();
}

/** 가장자리 띠에만 흩뿌린 작은 색 점·세모·짧은 선(가운데 글 자리는 비운다) */
function confetti(ctx: Ctx, rnd: () => number, colors: string[], n = 22) {
  ctx.save();
  for (let i = 0; i < n; i++) {
    const side = i % 4;
    const along = 40 + rnd() * (SIZE - 80);
    const depth = 24 + rnd() * 60;
    const x = side === 0 ? along : side === 1 ? SIZE - depth : side === 2 ? along : depth;
    const y = side === 0 ? depth : side === 1 ? along : side === 2 ? SIZE - depth : along;
    const col = colors[i % colors.length];
    const s = 7 + rnd() * 6;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rnd() * Math.PI);
    ctx.fillStyle = col;
    if (i % 3 === 0) {
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.7, 0, Math.PI * 2);
      ctx.fill();
    } else if (i % 3 === 1) {
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s, s * 0.8);
      ctx.lineTo(-s, s * 0.8);
      ctx.closePath();
      ctx.fill();
    } else {
      rr(ctx, -s, -3, s * 2, 6, 3);
      ctx.fill();
    }
    ctx.restore();
  }
}

/** 제목·본문 글자색: 학원 제목색이 충분히 어두우면 그 색, 아니면 따뜻한 먹색 */
const inkOf = (d: ImageDesign) => (/^#[0-9a-f]{6}$/i.test(d.primary) && luminance(d.primary) < 0.25 ? d.primary : "#2E2A26");
/** 형광펜 색(강조색을 파스텔로) */
const markerOf = (d: ImageDesign) => mix(hiColor(d), "#FFFFFF", 0.25);
/** 강조할 제목 줄(지정이 없으면 마지막 줄) */
const hiLine = (c: ImageCopy, n: number) => (c.highlight >= 0 && c.highlight < n ? c.highlight : n - 1);

/** 밝은 색은 같은 색 계열을 유지한 채 흰 글자가 읽힐 만큼만 어둡게 한다(검정으로 바꾸지 않음). */
export function deepen(hex: string, maxLum = 0.42) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  let c = hex;
  for (let t = 0.1; luminance(c) >= maxLum && t <= 0.9; t += 0.1) c = mix(hex, "#000000", t);
  return c;
}
const pointColor = (d: ImageDesign) => deepen(d.point);

const hiColor = (d: ImageDesign) => (luminance(d.accent) > 0.45 ? d.accent : "#FFD84D");

/** 항목(라벨+설명)이 있으면 그것을, 없으면 체크 항목을 쓴다. 최대 4개 */
const rowsOf = (c: ImageCopy): Row[] =>
  (c.items?.length ? c.items.filter((i) => i.label) : c.points.filter(Boolean).map((p) => ({ label: p, detail: "" }))).slice(0, 4);

// ---------- 레이아웃 선택 ----------

export type CardTemplate = "clip" | "folder" | "bubble";

/** 예전에 저장된 레이아웃 이름도 가장 가까운 템플릿으로 그린다 */
export function normalizeLayout(l: ImageLayout | undefined): CardTemplate {
  if (l === "clip" || l === "folder" || l === "bubble") return l;
  if (l === "note" || l === "card") return "clip";
  if (l === "poster" || l === "scene" || l === "bold") return "bubble";
  return "folder";
}

/** 레이아웃을 직접 고르지 않았으면 블로그 설정의 기본 템플릿 */
export function autoLayout(kind: ImageKind, sectionIndex: number | null, design: ImageDesign, copy?: ImageCopy): ImageLayout {
  void kind;
  void sectionIndex;
  void copy;
  return normalizeLayout(design.layout);
}

/** 학원 색 안에서 이미지마다 배경 톤을 바꾼다(썸네일은 원래 색) */
export function variantDesign(kind: ImageKind, sectionIndex: number | null, d: ImageDesign): ImageDesign {
  if (kind === "thumbnail") return d;
  const v = (sectionIndex ?? 0) % 3;
  if (v === 0) return { ...d, bg: mix(d.bg, "#ffffff", 0.55) };
  if (v === 1) return { ...d, bg: mix(d.primary, "#ffffff", 0.9) };
  return { ...d, bg: mix(d.accent, "#ffffff", 0.3) };
}

// ---------- 1. 클립 노트(학습 팁 노트): 모눈 바탕 위 겹친 공책 종이 + 클립·테이프, 형광펜 제목, 손그림 체크리스트 ----------

const EDGE = 72;

function layoutClip(ctx: Ctx, r: RenderInput) {
  const { copy: c, design: d } = r;
  const rnd = seeded(seedOf(c));
  const ink = inkOf(d);
  const mark = pointColor(d);
  if (r.illustration) {
    drawCover(ctx, r.illustration);
    ctx.fillStyle = "rgba(255,250,240,0.16)";
    ctx.fillRect(0, 0, SIZE, SIZE);
  } else {
    ctx.fillStyle = mix(d.bg, "#FFFFFF", 0.3);
    ctx.fillRect(0, 0, SIZE, SIZE);
    ctx.fillStyle = "rgba(110,165,205,0.16)";
    for (let g = 18; g < SIZE; g += 36) {
      ctx.fillRect(g, 0, 1.5, SIZE);
      ctx.fillRect(0, g, SIZE, 1.5);
    }
    grain(ctx, 0.03, 5);
  }

  const X = 92;
  const Y = 104;
  const W = SIZE - X * 2;
  const H = SIZE - Y - 110;
  // 뒤에 비치는 하늘색 종이 조각 + 앞의 공책 종이(가로줄·빨간 여백선)
  paperSheet(ctx, X + 14, Y + 20, W, H, 2.4, mix(PASTEL.sky, "#FFFFFF", 0.15));
  paperSheet(ctx, X, Y, W, H, -0.7, PASTEL.cream, () => {
    ctx.fillStyle = "rgba(110,165,205,0.22)";
    for (let ly = -H / 2 + 150; ly < H / 2 - 30; ly += 62) ctx.fillRect(-W / 2 + 24, ly, W - 48, 2);
    ctx.fillStyle = mix(mark, "#FFFFFF", 0.45);
    ctx.fillRect(-W / 2 + 70, -H / 2, 2.5, H);
  });

  const cx = SIZE / 2;
  const innerW = W - 170;
  const rows = rowsOf(c);
  const tl = c.title.filter(Boolean).slice(0, 3);
  const kicker = tl.length === 3 ? tl[0] : "";
  const main = tl.length === 3 ? tl.slice(1) : tl;

  // 크기 재기
  ctx.letterSpacing = "-3px";
  const tMax = rows.length ? 100 : main.length === 1 ? 168 : 140;
  const ts = Math.min(...main.map((l) => fit(ctx, l, 900, innerW - 40, tMax, 52)));
  ctx.letterSpacing = "-1px";
  const ks = kicker ? fit(ctx, kicker, 800, innerW, rows.length ? 46 : 60, 34) : 0;
  ctx.letterSpacing = "0px";
  const ss = c.sub ? fit(ctx, c.sub, 500, innerW, 38, 26) : 0;
  const lineH = ts * 1.18;
  const rowH = rows.length ? Math.min(76, 300 / rows.length) : 0;
  const total = (kicker ? ks * 1.15 + 22 : 0) + main.length * lineH + 26 + (ss ? 40 + ss : 0) + (rows.length ? 50 + rows.length * rowH : 0);
  let y = Math.max(Y + 150, Y + 50 + (H - total) / 2);

  // 왼쪽 위 이름표(살짝 기운 노란 라벨)
  const tag = (c.eyebrow || d.label).trim();
  if (tag) {
    ctx.save();
    ctx.font = font(700, 28);
    const label = ellipsize(ctx, tag, innerW - 200);
    const tw = ctx.measureText(label).width + 44;
    ctx.translate(X + 150 + tw / 2, Y + 76);
    ctx.rotate((-2.5 * Math.PI) / 180);
    rr(ctx, -tw / 2, -26, tw, 52, 26);
    ctx.fillStyle = markerOf(d);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, 2);
    ctx.restore();
  }
  doodleStar(ctx, X + W - 96, Y + 84, 30, rnd, ink, PASTEL.butter);
  sparkle(ctx, X + W - 150, Y + 128, 13, ink);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  if (kicker) {
    ctx.font = font(800, ks);
    ctx.letterSpacing = "-1px";
    ctx.fillStyle = mix(ink, "#FFFFFF", 0.2);
    ctx.fillText(kicker, cx, y + ks * 0.92);
    ctx.letterSpacing = "0px";
    y += ks * 1.15 + 22;
  }

  // 제목: 강조 줄 뒤에 형광펜, 마지막 줄 아래 물결 밑줄
  const hi = hiLine(c, main.length) - (kicker ? 1 : 0);
  main.forEach((line, i) => {
    ctx.font = font(900, ts);
    ctx.letterSpacing = "-3px";
    const w = ctx.measureText(line).width;
    if (i === hi) highlighter(ctx, cx - w / 2, y + ts * 0.5, w, ts * 0.52, rnd, markerOf(d));
    ctx.fillStyle = ink;
    ctx.fillText(line, cx, y + ts * 0.9);
    ctx.letterSpacing = "0px";
    if (i === main.length - 1 && i !== hi) squiggle(ctx, cx - w / 2, y + ts * 1.08, w, rnd, mark, 5);
    y += lineH;
  });
  y += 26;

  if (ss) {
    ctx.font = font(500, ss);
    ctx.fillStyle = mix(ink, "#FFFFFF", 0.25);
    ctx.fillText(c.sub, cx, y + 20 + ss * 0.9);
    y += 40 + ss;
  }

  // 항목: 손그림 체크 + 라벨 + 설명(한 줄), 점선 구분
  if (rows.length) {
    y += 50;
    const bx = X + 110;
    const bw = W - 210;
    ctx.textAlign = "left";
    rows.forEach((it, i) => {
      const ry = y + i * rowH;
      const mid = ry + rowH / 2;
      if (i > 0) {
        ctx.save();
        ctx.setLineDash([6, 9]);
        pen(ctx, mix(ink, "#FFFFFF", 0.7), 2);
        ctx.beginPath();
        ctx.moveTo(bx, ry);
        ctx.lineTo(bx + bw, ry);
        ctx.stroke();
        ctx.restore();
      }
      handCheck(ctx, bx, mid - 14, 28, rnd, ink, mark);
      const tx = bx + 56;
      ctx.textBaseline = "middle";
      ctx.font = font(800, 32);
      const label = ellipsize(ctx, it.label, bw - 56);
      ctx.fillStyle = ink;
      ctx.fillText(label, tx, mid + 1);
      if (it.detail) {
        const lw = ctx.measureText(label).width + 18;
        ctx.font = font(500, 27);
        ctx.fillStyle = mix(ink, "#FFFFFF", 0.4);
        ctx.fillText(ellipsize(ctx, it.detail, bw - 56 - lw), tx + lw, mid + 2);
      }
      ctx.textBaseline = "alphabetic";
    });
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  handArrow(ctx, X + W - 200, Y + H - 62, X + W - 92, Y + H - 78, 0.18, mix(ink, "#FFFFFF", 0.35));
  if (d.footer && r.logo) drawLogo(ctx, r.logo, X + 64, Y + H - 92, 40, "left");
  tape(ctx, X + W - 40, Y + 4, 150, 42, 38, PASTEL.mint);
  paperclip(ctx, X + 40, Y - 22, 1.15, -26, "#9A9A9A");
}

// ---------- 2. 파일 폴더(분석 리포트): 크림 바탕 위 파스텔 폴더, 색색 색인 탭, 위로 삐져나온 보고서 종이, 메모지 정보 표 ----------

function layoutFolder(ctx: Ctx, r: RenderInput) {
  const { copy: c, design: d } = r;
  const rnd = seeded(seedOf(c));
  const thumb = r.kind === "thumbnail";
  const ink = inkOf(d);
  const muted = mix(ink, "#FFFFFF", 0.3);
  ctx.fillStyle = mix(d.bg, "#FFFFFF", 0.25);
  ctx.fillRect(0, 0, SIZE, SIZE);
  grain(ctx, 0.035, 7);

  const fc = mix(d.point, "#FFFFFF", 0.58); // 앞판(파스텔)
  const back = mix(d.point, "#FFFFFF", 0.4);
  const L = 200;
  const T = 156;
  const R = 952;
  const B = 984;
  const rows = rowsOf(c);

  // 뒤판 + 오른쪽 위 탭
  ctx.save();
  ctx.shadowColor = "rgba(70,40,20,0.18)";
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 12;
  ctx.beginPath();
  ctx.moveTo(L + 18, T - 32);
  ctx.lineTo(574, T - 32);
  ctx.lineTo(604, T - 82);
  ctx.lineTo(R - 30, T - 82);
  ctx.lineTo(R - 12, T - 62);
  ctx.lineTo(R - 12, B - 8);
  ctx.lineTo(L + 18, B - 8);
  ctx.closePath();
  ctx.fillStyle = back;
  ctx.fill();
  ctx.restore();

  // 탭 위 작은 표기(상담 문구 또는 배지)
  const topLogo = !!(r.logo && d.footer);
  const tabText = (thumb && d.contact?.trim()) || (topLogo ? c.eyebrow : "");
  if (tabText) {
    ctx.font = font(700, 22);
    ctx.letterSpacing = "1px";
    ctx.textAlign = "right";
    ctx.fillStyle = ink;
    ctx.fillText(ellipsize(ctx, tabText, R - 640), R - 44, T - 46);
    ctx.textAlign = "left";
    ctx.letterSpacing = "0px";
  }

  // 폴더 속 보고서 종이(앞판 위로 조금 삐져나온다)
  paperSheet(ctx, L + 50, T - 58, R - L - 120, 200, -2, "#FFFFFF", () => {
    ctx.fillStyle = "rgba(110,165,205,0.3)";
    for (let ly = -60; ly < 0; ly += 22) ctx.fillRect(-(R - L - 120) / 2 + 40, ly, R - L - 220, 2);
  });

  // 왼쪽 색인 탭 3개(색을 하나씩 달리, 항목이 있으면 라벨을 세로로)
  const tabs = [PASTEL.sky, PASTEL.mint, PASTEL.butter];
  for (let i = 0; i < 3; i++) {
    const ty = T + 56 + i * 262;
    const th = 214;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.12)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = -3;
    ctx.beginPath();
    ctx.moveTo(L + 12, ty);
    ctx.lineTo(L - 34, ty + 18);
    ctx.lineTo(L - 34, ty + th - 18);
    ctx.lineTo(L + 12, ty + th);
    ctx.closePath();
    ctx.fillStyle = tabs[i];
    ctx.fill();
    ctx.restore();
    const label = rows[i]?.label;
    if (label) {
      ctx.save();
      ctx.translate(L - 17, ty + th / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.font = font(700, 20);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = ink;
      ctx.fillText(ellipsize(ctx, label, th - 60), 0, 0);
      ctx.restore();
    }
  }

  // 앞판
  ctx.save();
  ctx.shadowColor = "rgba(70,40,20,0.2)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetX = -5;
  ctx.shadowOffsetY = 4;
  rr(ctx, L, T, R - L, B - T, 8);
  ctx.fillStyle = fc;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rr(ctx, L, T, R - L, B - T, 8);
  ctx.clip();
  grain(ctx, 0.04, 11);
  ctx.restore();

  const x = L + 64;
  const maxW = R - L - 128;
  let y = T + 84;
  const tag = d.label.trim();
  if (tag) {
    ctx.font = font(700, 24);
    ctx.letterSpacing = "2px";
    ctx.fillStyle = muted;
    const t = ellipsize(ctx, tag, maxW - 120);
    ctx.fillText(t, x, y);
    handCircle(ctx, x + ctx.measureText(t).width / 2, y - 9, ctx.measureText(t).width / 2 + 26, 26, rnd, mix(ink, fc, 0.35), 2.5);
    ctx.letterSpacing = "0px";
    y += 52;
  } else y += 20;
  doodleStar(ctx, R - 78, T + 66, 26, rnd, ink, "#FFFFFF");

  // 제목(왼쪽 정렬, 강조 줄 뒤에 형광펜)
  const lines = c.title.filter(Boolean).slice(0, 3);
  const base = (thumb ? 120 : 104) * (lines.length >= 3 ? 0.84 : 1);
  const hi = hiLine(c, lines.length);
  ctx.letterSpacing = "-3px";
  lines.forEach((line, i) => {
    const s = fit(ctx, line, 900, maxW, base, 54);
    if (i === hi) highlighter(ctx, x, y + s * 0.46, ctx.measureText(line).width, s * 0.5, rnd, markerOf(d));
    y += s * 0.96;
    ctx.fillStyle = ink;
    ctx.fillText(line, x, y);
    y += s * 0.08;
  });
  ctx.letterSpacing = "0px";
  // 항목·사진이 없으면 부제를 아래 메모지로 옮겨 빈 폴더가 허전하지 않게 한다
  const memoSub = !rows.length && !r.illustration && !!c.sub;
  if (c.sub && !memoSub) {
    ctx.font = font(500, 34);
    const sl = wrap(ctx, c.sub, r.illustration ? maxW - 300 : maxW, 2);
    y += 22;
    sl.forEach((l) => {
      y += 44;
      ctx.fillStyle = muted;
      ctx.fillText(l, x, y);
    });
  }

  // 폴라로이드(사진이 있을 때, 테이프로 붙임)
  const pw = 340;
  const ph = 400;
  if (r.illustration) {
    ctx.save();
    ctx.translate(R - 112, B - 252);
    ctx.rotate((4 * Math.PI) / 180);
    ctx.shadowColor = "rgba(0,0,0,0.22)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetX = 4;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = "#FBFAF6";
    ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
    ctx.shadowColor = "transparent";
    drawPhotoIn(ctx, r.illustration, -pw / 2 + 20, -ph / 2 + 20, pw - 40, pw - 40);
    const capY = -ph / 2 + pw - 20 + 2;
    const capH = ph - (pw - 20) - 2;
    if (r.logo) drawLogo(ctx, r.logo, 0, capY + (capH - 36) / 2, 36, "center");
    else if (tag) {
      ctx.font = font(900, 28);
      ctx.letterSpacing = "-1px";
      ctx.textAlign = "center";
      ctx.fillStyle = ink;
      ctx.fillText(ellipsize(ctx, tag, pw - 60), 0, capY + capH / 2 + 10);
      ctx.letterSpacing = "0px";
      ctx.textAlign = "left";
    }
    ctx.restore();
    tape(ctx, R - 120, B - 456, 130, 40, -8, PASTEL.butter);
  }

  // 정보 표: 테이프로 붙인 메모지 위에 동그라미 번호 + 라벨 + 설명
  if (rows.length) {
    const right = r.illustration ? R - 320 : R - 56;
    const left = x - 16;
    const tw = right - left;
    const bottom = B - 48;
    const rh = Math.max(50, Math.min(66, (bottom - (y + 70)) / rows.length));
    const top = bottom - rh * rows.length - 36;
    const memo = mix(hiColor(d), "#FFFFFF", 0.55);
    paperSheet(ctx, left, top, tw, bottom - top, -1.2, memo);
    tape(ctx, left + tw / 2, top + 2, 140, 38, 2, mix(PASTEL.sky, "#FFFFFF", 0.1));
    ctx.textBaseline = "middle";
    rows.forEach((it, i) => {
      const mid = top + 26 + i * rh + rh / 2;
      const nx = left + 40;
      ctx.font = font(800, 24);
      ctx.textAlign = "center";
      ctx.fillStyle = ink;
      ctx.fillText(String(i + 1), nx, mid + 1);
      handCircle(ctx, nx, mid, 18, 17, rnd, pointColor(d), 2.5);
      ctx.textAlign = "left";
      ctx.font = font(800, 26);
      const label = ellipsize(ctx, it.label, tw - 100);
      ctx.fillText(label, nx + 36, mid + 1);
      if (it.detail) {
        const lw = ctx.measureText(label).width + 14;
        ctx.font = font(500, 25);
        ctx.fillStyle = muted;
        ctx.fillText(ellipsize(ctx, it.detail, tw - 100 - lw), nx + 36 + lw, mid + 1);
      }
    });
    ctx.textBaseline = "alphabetic";
  } else if (memoSub) {
    ctx.font = font(700, 40);
    const sl = wrap(ctx, c.sub, maxW - 130, 2);
    const mw = Math.max(...sl.map((l) => ctx.measureText(l).width)) + 110;
    const mh = sl.length * 56 + 76;
    const top = B - 80 - mh;
    paperSheet(ctx, x - 10, top, mw, mh, 1.6, mix(hiColor(d), "#FFFFFF", 0.55), () => {
      ctx.font = font(700, 40);
      ctx.fillStyle = ink;
      sl.forEach((l, i) => ctx.fillText(l, -mw / 2 + 55, -mh / 2 + 38 + 40 + i * 56));
    });
    tape(ctx, x - 10 + mw / 2, top + 2, 130, 38, -3, mix(PASTEL.sky, "#FFFFFF", 0.1));
    handArrow(ctx, x + 10, Math.max(y + 40, top - 150), x + 60, top - 20, -0.25, ink);
    doodleStar(ctx, R - 100, top - 70, 36, rnd, ink, "#FFFFFF");
  } else if (!r.illustration) {
    doodleStar(ctx, R - 150, B - 170, 46, rnd, ink, PASTEL.butter);
    squiggle(ctx, x, B - 110, 280, rnd, ink, 5);
  }

  // 위 작은 캡션(크림 바탕) + 바깥 낙서
  ctx.textAlign = "center";
  if (topLogo) drawLogo(ctx, r.logo!, SIZE / 2, 22, 40, "center");
  else if (c.eyebrow) {
    ctx.font = font(700, 22);
    ctx.letterSpacing = "3px";
    ctx.fillStyle = ink;
    ctx.fillText(ellipsize(ctx, c.eyebrow, 420), SIZE / 2, 52);
    ctx.letterSpacing = "0px";
  }
  ctx.textAlign = "left";
  sparkle(ctx, 96, 112, 18, ink);
  sparkle(ctx, 132, 158, 10, ink);
}

// ---------- 3. 말풍선(학원 소식 알림판): 하늘색 물방울 바탕, 테이프로 붙인 제목 카드, 색 그림자를 깐 종이 말풍선 ----------

/** 둥근 말풍선(꼬리는 오른쪽 아래, flip 이면 왼쪽 아래) */
function bubblePath(ctx: Ctx, x: number, y: number, w: number, h: number, flip = false) {
  ctx.save();
  if (flip) {
    ctx.translate(2 * x + w, 0);
    ctx.scale(-1, 1);
  }
  const rad = Math.min(42, h / 2);
  const tx = x + w - rad;
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.quadraticCurveTo(tx + 6, y + h + 20, tx + 24, y + h + 28);
  ctx.quadraticCurveTo(tx - 20, y + h + 24, tx - 44, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
  ctx.restore(); // 경로는 그릴 때의 변환으로 이미 저장됐다
}

/** 종이를 오려 붙인 말풍선: 색 그림자를 살짝 비껴 깔고, 크림 종이 + 먹선 */
function paperBubble(ctx: Ctx, x: number, y: number, w: number, h: number, flip: boolean, under: string, ink: string) {
  bubblePath(ctx, x + 9, y + 10, w, h, flip);
  ctx.fillStyle = under;
  ctx.fill();
  bubblePath(ctx, x, y, w, h, flip);
  ctx.fillStyle = PASTEL.cream;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = ink;
  ctx.stroke();
}

function layoutBubble(ctx: Ctx, r: RenderInput) {
  const { copy: c, design: d } = r;
  const rnd = seeded(seedOf(c));
  const thumb = r.kind === "thumbnail";
  const ink = inkOf(d);
  const bg = mix(d.bg, PASTEL.sky, 0.72);

  if (r.illustration) {
    drawCover(ctx, r.illustration);
    ctx.fillStyle = `${bg}99`;
    ctx.fillRect(0, 0, SIZE, SIZE);
  } else {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, SIZE, SIZE);
    grain(ctx, 0.03, 13);
  }
  // 물방울 무늬 + 가장자리 색종이 조각
  ctx.fillStyle = "rgba(255,255,255,0.45)";
  for (let gy = 26, row = 0; gy < SIZE; gy += 44, row++)
    for (let gx = row % 2 ? 48 : 26; gx < SIZE; gx += 44) {
      ctx.beginPath();
      ctx.arc(gx, gy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  confetti(ctx, rnd, [PASTEL.coral, PASTEL.mint, PASTEL.butter, "#FFFFFF", mix(d.point, "#FFFFFF", 0.3)]);

  const rows = rowsOf(c);
  const lines = c.title.filter(Boolean).slice(0, 3);
  const cardX = EDGE;
  const cardW = SIZE - EDGE * 2;
  const maxW = cardW - 112;
  const tbase = (rows.length ? (thumb ? 98 : 88) : thumb ? 116 : 104) * (lines.length >= 3 ? 0.86 : 1);
  ctx.letterSpacing = "-2px";
  const sizes = lines.map((l) => fit(ctx, l, 900, maxW, tbase, 50));
  ctx.letterSpacing = "0px";
  const subIn = rows.length > 0 && !!c.sub; // 항목이 있으면 부제는 제목 카드 안에
  ctx.font = font(500, 34);
  const subLines = subIn ? wrap(ctx, c.sub, maxW, 2) : [];
  const titleH = sizes.reduce((a, s) => a + s * 1.12, 0);
  const cardY = 150;
  const cardH = 64 + titleH + (subLines.length ? 18 + subLines.length * 46 : 0) + 44;

  // 제목 카드(살짝 기울인 크림 종이 + 양쪽 테이프)
  paperSheet(ctx, cardX, cardY, cardW, cardH, -0.8, PASTEL.cream);
  let y = cardY + 64;
  const hi = hiLine(c, lines.length);
  ctx.letterSpacing = "-2px";
  lines.forEach((line, i) => {
    ctx.font = font(900, sizes[i]);
    if (i === hi) highlighter(ctx, cardX + 56, y + sizes[i] * 0.5, ctx.measureText(line).width, sizes[i] * 0.5, rnd, markerOf(d));
    ctx.fillStyle = ink;
    ctx.fillText(line, cardX + 56, y + sizes[i] * 0.9);
    y += sizes[i] * 1.12;
  });
  ctx.letterSpacing = "0px";
  if (subLines.length) {
    y += 18;
    ctx.font = font(500, 34);
    ctx.fillStyle = mix(ink, "#FFFFFF", 0.3);
    subLines.forEach((l) => {
      ctx.fillText(l, cardX + 56, y + 34);
      y += 46;
    });
  }
  tape(ctx, cardX + 36, cardY + 6, 130, 40, -32, PASTEL.mint);
  tape(ctx, cardX + cardW - 36, cardY + 6, 130, 40, 30, PASTEL.butter);
  doodleStar(ctx, cardX + cardW - 70, cardY + cardH - 6, 30, rnd, ink, PASTEL.coral);

  // 맨 위 표기: 기운 색 스티커 / 썸네일은 오른쪽에 상담 문구
  const tag = (c.eyebrow || d.label).trim();
  if (tag) {
    ctx.save();
    ctx.font = font(800, 30);
    const label = ellipsize(ctx, tag, 520);
    const tw = ctx.measureText(label).width + 48;
    ctx.translate(cardX + 150 + tw / 2 - 60, cardY - 34);
    ctx.rotate((-3.5 * Math.PI) / 180);
    rr(ctx, -tw / 2, -28, tw, 56, 28);
    ctx.fillStyle = mix(d.point, "#FFFFFF", 0.35);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 0, 2);
    ctx.restore();
  }
  const contact = (d.contact ?? "").trim();
  if (thumb && contact) {
    ctx.font = font(700, 28);
    ctx.textAlign = "right";
    ctx.fillStyle = ink;
    ctx.fillText(ellipsize(ctx, contact, 360), SIZE - EDGE, 104);
    ctx.textAlign = "left";
  }

  // 말풍선 내용
  type B = { w: number; h: number; draw: (x: number, y: number, w: number, h: number) => void };
  const bubbles: B[] = [];
  const bmax = SIZE - EDGE * 2 - 120;
  if (rows.length) {
    const bh = rows.length >= 4 ? 76 : 90;
    rows.forEach((it) => {
      ctx.font = font(800, 32);
      const lw = ctx.measureText(it.label).width;
      ctx.font = font(500, 28);
      const dw = it.detail ? ctx.measureText(it.detail).width + 20 : 0;
      bubbles.push({
        w: Math.min(bmax, lw + dw + 96),
        h: bh,
        draw: (x, y, w, h) => {
          ctx.textBaseline = "middle";
          ctx.font = font(800, 32);
          const label = ellipsize(ctx, it.label, w - 96);
          ctx.fillStyle = ink;
          ctx.fillText(label, x + 48, y + h / 2 + 1);
          if (it.detail) {
            const lw2 = ctx.measureText(label).width + 20;
            ctx.font = font(500, 28);
            ctx.fillStyle = mix(ink, "#FFFFFF", 0.3);
            ctx.fillText(ellipsize(ctx, it.detail, w - 96 - lw2), x + 48 + lw2, y + h / 2 + 2);
          }
          ctx.textBaseline = "alphabetic";
        },
      });
    });
  } else {
    if (c.sub) {
      ctx.font = font(500, 40);
      const sl = wrap(ctx, c.sub, bmax - 110, 3);
      bubbles.push({
        w: Math.max(...sl.map((l) => ctx.measureText(l).width)) + 110,
        h: sl.length * 58 + 60,
        draw: (x, y) => {
          ctx.font = font(500, 40);
          ctx.fillStyle = ink;
          sl.forEach((l, i) => ctx.fillText(l, x + 55, y + 30 + 44 + i * 58));
        },
      });
    }
    // 입력 중… 점 세 개
    bubbles.push({
      w: 180,
      h: 92,
      draw: (x, y, w, h) => {
        ctx.fillStyle = ink;
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.arc(x + w / 2 + i * 32, y + h / 2, 8, 0, Math.PI * 2);
          ctx.fill();
        }
      },
    });
  }
  const bottomPad = 120;
  const areaTop = cardY + cardH + 56;
  const areaBot = SIZE - bottomPad;
  const sum = bubbles.reduce((a, b) => a + b.h, 0);
  const gap = Math.max(18, Math.min(44, (areaBot - areaTop - sum) / Math.max(1, bubbles.length - 1)));
  const used = sum + gap * (bubbles.length - 1);
  let by = areaTop + Math.max(0, (areaBot - areaTop - used) / 2);
  const unders = [PASTEL.coral, PASTEL.mint, PASTEL.butter, mix(d.point, "#FFFFFF", 0.45)];
  bubbles.forEach((b, i) => {
    const left = i % 2 === 0;
    const bx = left ? EDGE + 10 : SIZE - EDGE - 10 - b.w;
    paperBubble(ctx, bx, by, b.w, b.h, left, unders[i % unders.length], ink);
    b.draw(bx, by, b.w, b.h);
    by += b.h + gap;
  });
  sparkle(ctx, SIZE - EDGE - 40, areaTop + 10, 16, ink);
  sparkle(ctx, EDGE + 20, SIZE - 70, 12, ink);

  if (r.logo && (thumb || d.footer)) drawLogo(ctx, r.logo, SIZE - EDGE, SIZE - 96, 44, "right");
}

// ---------- 진입점 ----------

export async function renderImage(r: RenderInput): Promise<HTMLCanvasElement> {
  const itemText = (r.copy.items ?? []).flatMap((i) => [i.label, i.detail]);
  await ensureFonts([r.copy.eyebrow, ...r.copy.title, r.copy.sub, ...r.copy.points, ...itemText, r.design.label, r.design.contact ?? "", "0123456789-:…"].join(""));
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.textBaseline = "alphabetic";
  const t = normalizeLayout(r.layout);
  if (t === "clip") layoutClip(ctx, r);
  else if (t === "folder") layoutFolder(ctx, r);
  else layoutBubble(ctx, r);
  return canvas;
}

export function canvasToBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("이미지 변환 실패"))), "image/png"));
}

/** 업로드한 로고를 최대 높이 maxH로 줄여 dataURL로 만든다(브라우저 저장 용량 절약). */
export async function shrinkImage(file: File, maxH = 160): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxH / img.height);
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}
