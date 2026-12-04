"use client";

import { useEffect, useState } from "react";
import { idbGet } from "@/lib/idb";
import { toGif } from "@/lib/extras";
import { autoLayout, canvasToBlob, loadImage, photoFinish, renderImage, variantDesign } from "@/lib/imageRender";
import type { ImageDesign } from "@/lib/settings";
import type { ImageItem } from "@/lib/store";
import { layerPhotoKey, loadTemplates, renderTemplate } from "@/lib/templateRender";
import { tidyCopy } from "@/lib/imageCopy";

export const illustrationKey = (id: string) => `ill:${id}`;

/** 이미지 항목을 렌더링한 PNG의 object URL. 문구·디자인·일러스트가 바뀌면 다시 그린다. */
export function useRendered(item: ImageItem | undefined, design: ImageDesign) {
  const [url, setUrl] = useState<string | null>(null);
  const sig = item ? JSON.stringify([item.copy, item.layout, item.templateId, item.illustration, item.edits, item.colors, item.updatedAt, design]) : ""; // design 에 기본 템플릿 포함

  useEffect(() => {
    if (!item) return;
    let alive = true;
    let made: string | null = null;
    (async () => {
      const blob = await renderBlob(item, design);
      if (!alive) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    })().catch(() => alive && setUrl(null));
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  return url;
}

/** gif: 마지막 이미지는 움짤로 내보낸다(exporter.isAnimated). */
export async function renderBlob(item: ImageItem, design: ImageDesign, gif = false): Promise<Blob> {
  // 디자인 에셋 템플릿을 고른 이미지는 그 템플릿으로 그린다(목록을 못 받으면 기본 디자인)
  // 이미지마다 고른 템플릿 → 없으면 블로그 설정의 기본 템플릿. "none" 은 기본 디자인 강제.
  const tid = item.templateId ?? design.templateId;
  if (tid && tid !== "none") {
    const tpl = (await loadTemplates()).find((t) => t.id === tid);
    if (tpl) {
      // 사용자 수정은 미리보기·다운로드·발행 모두 이 함수로 그리므로 발행 결과에 그대로 들어간다
      const edits = item.edits?.[tpl.id];
      const photos = new Map<number, HTMLImageElement>();
      await Promise.all(
        Object.entries(edits?.layers ?? {})
          .filter(([, e]) => e.photo)
          .map(async ([z, e]) => {
            const d = e.photo && (await idbGet(layerPhotoKey(item.id, tpl.id, Number(z))));
            const img = d ? await loadImage(d).catch(() => null) : null;
            if (img) photos.set(Number(z), img);
          }),
      );
      const canvas = await renderTemplate(tpl, item.copy, edits, photos);
      return gif ? toGif(canvas) : canvasToBlob(canvas);
    }
  }
  const [illustration, logo] = await Promise.all([
    item.illustration === "ready"
      ? idbGet(illustrationKey(item.id)).then((d) => (d ? loadImage(d) : null))
      : Promise.resolve(null),
    design.logo ? loadImage(design.logo).catch(() => null) : Promise.resolve(null),
  ]);
  // 실사 사진은 필름 마감으로 AI 광택을 덜어낸다(문서마다 시드 고정)
  const finished = illustration && design.illustrationStyle === "photo" ? photoFinish(illustration, [...item.id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7)) : illustration;
  const canvas = await renderImage({
    kind: item.kind,
    copy: tidyCopy(item.copy),
    design: { ...variantDesign(item.kind, item.sectionIndex, design), ...item.colors },
    layout: item.layout ?? autoLayout(item.kind, item.sectionIndex, design, item.copy),
    illustration: finished,
    logo,
  });
  return gif ? toGif(canvas) : canvasToBlob(canvas);
}
