// 글의 이미지 자리(썸네일·소주제)에 맞는 에셋을 고른다. 클라이언트·서버 공용, LLM 호출 없음.
// 입력: 본문 생성 때 함께 나온 image_tags + 에셋 인덱스(asset_images, 비전 분석 1회). 확실하지 않으면 자동으로 넣지 않고 후보만 준다.
import { fallbackCopy, type ImageCopy, type ImageTarget } from "./imageCopy";
import type { Draft } from "./schemas";

export interface Asset {
  id: string;
  url: string;
  tags: string[];
  usages: string[];
  category: string | null;
  hasAlpha: boolean;
  description: string | null;
}
export interface Candidate { id: string; url: string; score: number; hasAlpha: boolean; description: string | null }
export interface SlotTags { section_index: number; tags: string[] }

const LEVEL_TAGS = ["elementary", "middle_school"];
/** 태그 2개 이상 겹치고 용도가 맞아야 자동으로 넣는다(그보다 낮으면 사용자가 후보에서 고른다) */
export const AUTO_MIN_SCORE = 8;
export const MAX_SECTION_IMAGES = 3; // 썸네일 + 소주제 최대 3장
export const EXTRA_SECTION_IMAGES = 6; // PLUS(extra_images): 썸네일 + 소주제 최대 6장

export function scoreAsset(a: Asset, want: string[], usage: "thumbnail" | "section_image", level: string[] = []) {
  const overlap = want.filter((t) => a.tags.includes(t)).length;
  if (!overlap) return 0;
  let s = overlap * 3 + (a.usages.includes(usage) ? 2 : 0);
  // 학교급이 어긋나면(초등 글에 중학생 그림 등) 크게 깎는다. 자리 태그에 학교급이 없으면 글 전체의 학교급을 쓴다.
  const wantLv = [...want, ...level].filter((t) => LEVEL_TAGS.includes(t));
  const hasLv = a.tags.filter((t) => LEVEL_TAGS.includes(t));
  if (wantLv.length && hasLv.length && !hasLv.some((t) => wantLv.includes(t))) s -= 6;
  return s;
}

/** 점수순 후보 3개. 한 글 안에서 이미 쓴 에셋은 뒤로 미룬다. */
export function candidatesFor(assets: Asset[], want: string[], usage: "thumbnail" | "section_image", used: Set<string>, level: string[] = []): Candidate[] {
  return assets
    .map((a) => ({ a, s: scoreAsset(a, want, usage, level) - (used.has(a.id) ? 10 : 0) }))
    .filter((x) => x.s > 0)
    .sort((x, y) => y.s - x.s || x.a.id.localeCompare(y.a.id))
    .slice(0, 3)
    .map(({ a, s }) => ({ id: a.id, url: a.url, score: s, hasAlpha: a.hasAlpha, description: a.description }));
}

/**
 * 브라우저 전용: 에셋을 템플릿 그림 자리에 넣을 dataURL 로 만든다.
 * 투명 배경 컷아웃은 정사각형 캔버스의 배경색 위에 여백을 두고 얹는다(그대로 덮으면 템플릿 배경이 비쳐 어색하다).
 * 실패하면 null(깨진 이미지를 넣지 않는다).
 */
export async function assetToDataUrl(c: Pick<Candidate, "url" | "hasAlpha">, bg: string): Promise<string | null> {
  try {
    const res = await fetch(c.url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const size = 1080;
    const cv = document.createElement("canvas");
    cv.width = cv.height = size;
    const ctx = cv.getContext("2d")!;
    if (c.hasAlpha) {
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, size, size);
      const sc = Math.min((size * 0.84) / bmp.width, (size * 0.84) / bmp.height);
      const w = bmp.width * sc, h = bmp.height * sc;
      ctx.drawImage(bmp, (size - w) / 2, (size - h) / 2, w, h);
    } else {
      const sc = Math.max(size / bmp.width, size / bmp.height);
      const w = bmp.width * sc, h = bmp.height * sc;
      ctx.drawImage(bmp, (size - w) / 2, (size - h) / 2, w, h);
    }
    return cv.toDataURL("image/jpeg", 0.88);
  } catch {
    return null;
  }
}

export interface PlannedImage { target: ImageTarget; copy: ImageCopy; candidates: Candidate[]; auto: Candidate | null }

/**
 * 이미 생성된 글(본문·소제목·체크 항목·image_tags)로 카드뉴스 이미지 자리를 채운다. 새 LLM 호출 없음.
 * 썸네일 + 체크 항목이 있는 소주제(정리 카드) 또는 태그가 있는 소주제를 최대 3장.
 */
export function planImages(d: Draft, imageTags: SlotTags[], contentType: string, assets: Asset[], maxSections = MAX_SECTION_IMAGES): PlannedImage[] {
  const tagsOf = (i: number) => imageTags.find((t) => t.section_index === i)?.tags ?? [];
  const sections = d.sections
    .map((s, i) => ({ i, rich: (s.bullets?.length ?? 0) >= 3, tags: tagsOf(i) }))
    .filter((x) => x.rich || x.tags.length)
    .slice(0, maxSections);
  const targets: ImageTarget[] = [{ kind: "thumbnail", sectionIndex: null }, ...sections.map((x) => ({ kind: "section" as const, sectionIndex: x.i }))];
  const used = new Set<string>();
  const level = [...new Set(imageTags.flatMap((t) => t.tags).filter((t) => LEVEL_TAGS.includes(t)))];
  return targets.map((target) => {
    const copy = fallbackCopy(d, target, contentType);
    const s = target.sectionIndex != null ? d.sections[target.sectionIndex] : null;
    // 체크 항목이 3개 이상인 소주제는 그림 대신 내용 정리 카드로
    if (s && (s.bullets?.length ?? 0) >= 3) return { target, copy: { ...copy, visual: "card" }, candidates: [], auto: null };
    const want = tagsOf(target.kind === "thumbnail" ? -1 : target.sectionIndex!);
    const candidates = candidatesFor(assets, want, target.kind === "thumbnail" ? "thumbnail" : "section_image", used, level);
    const auto = candidates[0] && candidates[0].score >= AUTO_MIN_SCORE ? candidates[0] : null;
    if (auto) used.add(auto.id);
    return { target, copy, candidates, auto };
  });
}
