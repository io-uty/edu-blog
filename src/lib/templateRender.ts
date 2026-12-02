// 디자인 에셋 카드뉴스 템플릿 렌더링. 이미지 레이어는 그대로 그리고, 글자 레이어(제목·머리말·부제·본문 자리)는
// 이미 만들어진 이미지 문구(ImageCopy)로 채운다. 새 LLM 호출 없음. 브라우저 전용(fillSlots 만 순수 함수).
import type { ImageCopy } from "./imageCopy";

type Box = { x: number; y: number; w: number; h: number; rot?: number }; // rot: 시계 방향 각도(도)
export type TplLayer =
  | { z: number; type: "image"; url: string; box: Box }
  | { z: number; type: "text"; box: Box; px: number; color: string; bold: boolean; align: "left" | "center"; role: "title" | "eyebrow" | "sub" | "body"; idx: number };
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
  const body = copy.items.length ? copy.items.map((x) => (x.detail ? `${x.label} ${x.detail}` : x.label)) : copy.points;
  by("body").forEach((t, i) => out.set(t.z, body[i] ?? ""));
  return out;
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

/** 상자 너비에 맞을 때까지 글자를 줄이고, 2줄이 들어갈 높이면 한 번 줄바꿈한다 */
function drawText(ctx: CanvasRenderingContext2D, t: TextLayer, text: string) {
  let px = Math.max(12, t.px);
  const fits = (s: string, p: number) => {
    ctx.font = `${t.bold ? 800 : 500} ${p}px ${FONT}`;
    return ctx.measureText(s).width <= t.box.w;
  };
  let lines = [text];
  while (px > 12 && !fits(text, px)) px -= 1;
  if (!fits(text, px) && t.box.h >= px * 2.2) {
    const mid = text.lastIndexOf(" ", Math.ceil(text.length / 2)) > 0 ? text.lastIndexOf(" ", Math.ceil(text.length / 2)) : Math.ceil(text.length / 2);
    lines = [text.slice(0, mid).trim(), text.slice(mid).trim()];
    px = Math.max(12, t.px);
    while (px > 10 && !lines.every((l) => fits(l, px))) px -= 1;
  }
  ctx.font = `${t.bold ? 800 : 500} ${px}px ${FONT}`;
  ctx.fillStyle = t.color;
  ctx.textAlign = t.align;
  ctx.textBaseline = "top";
  const lh = px * 1.2;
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
  const slots = fillSlots(tpl.layers, copy);
  const layers = [...tpl.layers].sort((a, b) => a.z - b.z);
  const pics = await Promise.all(layers.map((l) => (l.type === "image" ? load(l.url) : Promise.resolve(null))));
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
    else drawText(ctx, l, text!);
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
