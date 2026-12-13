"use client";

import { useEffect, useState } from "react";
import { deckOf, lineOf, loadTemplates, type CardTemplate } from "@/lib/templateRender";
import { ChevronRight, Download, Eye, ImagePlus, Loader2, PencilLine, Redo2, RefreshCw, Trash2, Undo2, Wand2, X } from "lucide-react";
import { BasicCardTools, CardOverlay, CardTools, LayerPanel, cardEdits, useCardTemplate } from "./CardEditor";
import { itemsToText, targetKey, textToItems, type ImageCopy, type ImageTarget } from "@/lib/imageCopy";
import type { ImageDesign, ImageLayout } from "@/lib/settings";
import { imageLabel, imagePosition, sortImages, type ImageItem } from "@/lib/store";
import { useRendered } from "./useRendered";
import { autoLayout, normalizeLayout } from "@/lib/imageRender";

export const LAYOUT_LABEL: Record<ImageLayout, string> = {
  clip: "클립 노트",
  folder: "파일 폴더",
  bubble: "말풍선",
  // 예전에 저장된 값(가장 가까운 템플릿으로 그려짐)
  note: "클립 노트",
  card: "클립 노트",
  poster: "말풍선",
  scene: "말풍선",
  bold: "말풍선",
  summary: "파일 폴더",
  headline: "파일 폴더",
  notice: "파일 폴더",
  checklist: "파일 폴더",
};
/** 고를 수 있는 카드뉴스 템플릿 */
export const LAYOUT_CHOICES: ImageLayout[] = ["clip", "folder", "bubble"];

export interface ImageActions {
  design: ImageDesign;
  busy: Record<string, boolean>;
  illustrationEnabled: boolean;
  aiEnabled: boolean;
  regenerate: (t: ImageTarget) => void;
  illustrate: (id: string) => void;
  update: (id: string, patch: Partial<ImageItem>) => void;
  /** 글 전체를 한 템플릿 라인으로(null=글에 맞게 자동, "none"=기본 디자인). pin: 이 이미지는 고른 슬라이드 그대로 */
  setLine: (deck: string | null, pin?: { id: string; templateId: string }) => void;
  remove: (id: string) => void;
  /** 올린 사진으로 그림 교체(기본 디자인). 이미지 생성 API 는 부르지 않는다 */
  upload: (id: string, file: File) => void;
  /** 템플릿의 그림 레이어 하나를 올린 사진으로 교체. 저장되면 true */
  uploadLayer: (id: string, tplId: string, z: number, file: File) => Promise<boolean>;
  removeIllustration: (id: string) => void;
  useAsset: (id: string, c: NonNullable<ImageItem["assetCandidates"]>[number]) => void;
  download: (item: ImageItem) => void;
  open: (id: string) => void;
}

export const copyBusyKey = (t: ImageTarget) => `copy:${targetKey(t)}`;
const illBusyKey = (id: string) => `ill:${id}`;

export function imageNumber(items: ImageItem[], id: string) {
  return sortImages(items).findIndex((i) => i.id === id) + 1;
}

function Preview({ item, design, className = "" }: { item: ImageItem; design: ImageDesign; className?: string }) {
  const url = useRendered(item, design);
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={item.copy.title.join(" ")} className={`block aspect-square w-full bg-bg2 ${className}`} />
  ) : (
    <div className={`flex aspect-square w-full items-center justify-center bg-bg2 ${className}`}>
      <span className="spinner" />
    </div>
  );
}

/** 본문 편집기 안에서 이미지가 들어갈 자리 */
export function ImageSlot({
  target,
  item,
  number,
  actions,
}: {
  target: ImageTarget;
  item?: ImageItem;
  number: number;
  actions: ImageActions;
}) {
  const busy = actions.busy[copyBusyKey(target)];
  if (!item) {
    return (
      <div className="my-3 flex items-center gap-2 rounded-2xl border border-dashed border-line px-3 py-2 text-xs text-sub">
        <ImagePlus size={14} />
        <span className="flex-1">{target.kind === "thumbnail" ? "썸네일 이미지 없음" : "이 소주제 이미지 없음"}</span>
        <button className="btn btn-sm" disabled={busy} onClick={() => actions.regenerate(target)}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : null} 이미지 만들기
        </button>
      </div>
    );
  }
  return (
    <figure className="my-5">
      <button
        className="relative block w-full max-w-[360px] overflow-hidden rounded-2xl border border-line text-left hover:border-sub"
        onClick={() => actions.open(item.id)}
        title="크게 보기 / 수정"
      >
        <Preview item={item} design={actions.design} />
        {(busy || actions.busy[illBusyKey(item.id)]) && (
          <span className="absolute inset-0 flex items-center justify-center bg-white/60">
            <Loader2 size={20} className="animate-spin" />
          </span>
        )}
      </button>
      <figcaption className="mt-1.5 text-xs text-sub">
        이미지 {number} / {imageLabel(item)} / {imagePosition(item)}
      </figcaption>
    </figure>
  );
}

/** 우측 패널의 이미지 목록 */
export function ImageGallery({ items, actions, sectionCount }: { items: ImageItem[]; actions: ImageActions; sectionCount: number }) {
  const sorted = sortImages(items);
  const missing: ImageTarget[] = [
    ...(items.some((i) => i.kind === "thumbnail") ? [] : [{ kind: "thumbnail" as const, sectionIndex: null }]),
    ...Array.from({ length: sectionCount }, (_, i) => i)
      .filter((i) => !items.some((it) => it.kind === "section" && it.sectionIndex === i))
      .map((i) => ({ kind: "section" as const, sectionIndex: i })),
  ];
  return (
    <div className="text-[14px]">
      <ul>
        {sorted.map((it, idx) => {
          const busy = actions.busy[copyBusyKey(it)] || actions.busy[illBusyKey(it.id)];
          return (
            <li key={it.id} className="flex gap-3 border-b border-line px-5 py-3">
              <button className="relative w-[88px] shrink-0 overflow-hidden rounded-xl border border-line" onClick={() => actions.open(it.id)} title="크게 보기">
                <Preview item={it} design={actions.design} />
                {busy && (
                  <span className="absolute inset-0 flex items-center justify-center bg-white/60">
                    <Loader2 size={16} className="animate-spin" />
                  </span>
                )}
              </button>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  이미지 {idx + 1} / {imageLabel(it)}
                </p>
                <p className="text-xs text-sub">{imagePosition(it)}</p>
                <p className="text-xs text-sub">
                  {LAYOUT_LABEL[it.layout ?? autoLayout(it.kind, it.sectionIndex, actions.design, it.copy)]} / {it.illustration === "ready" ? "일러스트 포함" : "일러스트 없음"}
                </p>
                <div className="mt-1.5 flex gap-1">
                  <IconBtn label="문구 다시 만들기" disabled={busy || !actions.aiEnabled} onClick={() => actions.regenerate(it)}>
                    <RefreshCw size={13} />
                  </IconBtn>
                  {actions.illustrationEnabled && (
                    <IconBtn label="일러스트 생성" disabled={busy} onClick={() => actions.illustrate(it.id)}>
                      <Wand2 size={13} />
                    </IconBtn>
                  )}
                  <IconBtn label="다운로드" onClick={() => actions.download(it)}>
                    <Download size={13} />
                  </IconBtn>
                  <IconBtn label="삭제" disabled={busy} onClick={() => actions.remove(it.id)}>
                    <Trash2 size={13} />
                  </IconBtn>
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {missing.length > 0 && (
        <div className="space-y-1 px-5 py-3">
          {missing.map((t) => (
            <button key={targetKey(t)} className="btn btn-sm w-full justify-start" disabled={actions.busy[copyBusyKey(t)]} onClick={() => actions.regenerate(t)}>
              {actions.busy[copyBusyKey(t)] ? <Loader2 size={13} className="animate-spin" /> : <ImagePlus size={13} />}
              {t.kind === "thumbnail" ? "썸네일" : `소주제 ${t.sectionIndex! + 1}`} 이미지 만들기
            </button>
          ))}
        </div>
      )}
      {!sorted.length && !missing.length && <p className="px-5 py-6 text-sub">이미지가 없습니다.</p>}
    </div>
  );
}

function IconBtn({ label, children, ...rest }: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className="btn btn-sm px-2" title={label} aria-label={label} {...rest}>
      {children}
    </button>
  );
}

export interface History {
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
}

/** 크게 보기 + 결과 카드 직접 수정(요소 고르기·옮기기·색·사진) + 문구·레이아웃 수정 */
export function ImageLightbox({
  item,
  number,
  actions,
  history,
  onClose,
}: {
  item: ImageItem;
  number: number;
  actions: ImageActions;
  history?: History;
  onClose: () => void;
}) {
  const tpl = useCardTemplate(item, actions.design);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [sel, setSel] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const update = (patch: Partial<ImageItem>) => actions.update(item.id, patch);
  const ops = tpl ? cardEdits(item, tpl, update) : null;
  const selLayer = ops && sel !== null ? ops.shown.find((l) => l.z === sel) : undefined;
  const palette = [actions.design.primary, actions.design.accent, actions.design.point, actions.design.bg, "#ffffff", "#212121", "#fff59d", "#90caf9", "#f8bbd0", "#a5d6a7"];
  useEffect(() => setSel(null), [tpl?.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const busy = actions.busy[copyBusyKey(item)] || actions.busy[illBusyKey(item.id)];
  const setCopy = (patch: Partial<ImageCopy>) => actions.update(item.id, { copy: { ...item.copy, ...patch } });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label="이미지 보기" className="flex max-h-full w-full max-w-[1040px] flex-col overflow-hidden rounded-3xl bg-white md:flex-row">
        <div className="relative shrink-0 bg-bg2 md:w-[58%]">
          <div className="flex items-center gap-1 border-b border-line bg-white px-3 py-2">
            {tpl && (
              <div className="flex rounded-full bg-bg2 p-0.5 text-xs" role="group" aria-label="보기 방식">
                <button type="button" className={`flex items-center gap-1 rounded-full px-3 py-1 ${mode === "edit" ? "bg-white font-semibold shadow-sm" : "text-sub"}`} aria-pressed={mode === "edit"} onClick={() => setMode("edit")}>
                  <PencilLine size={13} /> 편집
                </button>
                <button
                  type="button"
                  className={`flex items-center gap-1 rounded-full px-3 py-1 ${mode === "preview" ? "bg-white font-semibold shadow-sm" : "text-sub"}`}
                  aria-pressed={mode === "preview"}
                  onClick={() => {
                    setMode("preview");
                    setSel(null);
                  }}
                >
                  <Eye size={13} /> 미리보기
                </button>
              </div>
            )}
            {history && (
              <div className="ml-auto flex gap-1">
                <IconBtn label="실행 취소" disabled={!history.canUndo} onClick={history.undo}>
                  <Undo2 size={14} />
                </IconBtn>
                <IconBtn label="다시 실행" disabled={!history.canRedo} onClick={history.redo}>
                  <Redo2 size={14} />
                </IconBtn>
              </div>
            )}
          </div>
          <div className="relative">
            <Preview item={item} design={actions.design} />
            {ops && mode === "edit" && <CardOverlay layers={ops.shown} selected={sel} onSelect={setSel} onMove={ops.move} />}
          </div>
          {busy && (
            <span className="absolute inset-0 flex items-center justify-center bg-white/50">
              <Loader2 size={24} className="animate-spin" />
            </span>
          )}
        </div>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <div>
              <p className="font-semibold">
                이미지 {number} / {imageLabel(item)}
              </p>
              <p className="text-xs text-sub">{imagePosition(item)} / 1080×1080</p>
            </div>
            <button className="btn btn-sm px-2" onClick={onClose} aria-label="닫기">
              <X size={15} />
            </button>
          </div>
          <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4 text-[14px]">
            {selLayer && ops && tpl ? (
              <LayerPanel
                key={selLayer.z}
                layer={selLayer}
                edit={ops.cur.layers?.[selLayer.z] ?? {}}
                slotText={ops.slots.get(selLayer.z) ?? ""}
                palette={palette}
                busy={uploading}
                ops={ops}
                onDone={() => setSel(null)}
                onUpload={async (f) => {
                  setUploading(true);
                  const z = selLayer.z;
                  if (await actions.uploadLayer(item.id, tpl.id, z, f)) ops.setLayer(z, { photo: true });
                  setUploading(false);
                }}
              />
            ) : (
            <>
            {ops && mode === "edit" && <CardTools ops={ops} color={actions.design.primary} onAdded={setSel} />}
            {tpl === null && <BasicCardTools item={item} update={update} onUpload={(f) => actions.upload(item.id, f)} busy={busy} />}
            {tpl === null && (
            <div>
              <label className="label">레이아웃</label>
              <select
                className="field h-9 py-0"
                value={normalizeLayout(item.layout ?? autoLayout(item.kind, item.sectionIndex, actions.design, item.copy))}
                onChange={(e) => actions.update(item.id, { layout: e.target.value as ImageLayout })}
              >
                {LAYOUT_CHOICES.map((k) => [k, LAYOUT_LABEL[k]] as const).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            )}
            <TemplatePicker
              value={item.templateId}
              defaultId={actions.design.templateId}
              onChange={(id) => (id && id !== "none" ? actions.setLine(deckOf(id), { id: item.id, templateId: id }) : actions.setLine(id ?? null))}
            />
            <div>
              <label className="label">상단 배지</label>
              <input className="field" value={item.copy.eyebrow} onChange={(e) => setCopy({ eyebrow: e.target.value })} />
            </div>
            <div>
              <label className="label">제목 (한 줄에 하나, 최대 3줄)</label>
              <textarea
                className="field resize-none"
                rows={3}
                value={item.copy.title.join("\n")}
                onChange={(e) => {
                  const lines = e.target.value.split("\n").slice(0, 3);
                  setCopy({ title: lines.length ? lines : [""] });
                }}
              />
            </div>
            <div>
              <label className="label">강조할 제목 줄</label>
              <select className="field h-9 py-0" value={item.copy.highlight} onChange={(e) => setCopy({ highlight: Number(e.target.value) })}>
                <option value={-1}>없음</option>
                {item.copy.title.map((t, i) => (
                  <option key={i} value={i}>{i + 1}번째 줄 / {t}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">한 줄 요약</label>
              <input className="field" value={item.copy.sub} onChange={(e) => setCopy({ sub: e.target.value })} />
            </div>
            <div>
              <label className="label">내용 정리 (한 줄에 하나, “항목: 설명” 형식, 최대 4줄)</label>
              <textarea
                className="field resize-none"
                rows={4}
                placeholder={"예) 시간 배분: 지문마다 2분씩 정해 두기"}
                value={itemsToText(item.copy.items)}
                onChange={(e) => setCopy({ items: textToItems(e.target.value) })}
              />
            </div>
            <div>
              <label className="label">체크 항목 (한 줄에 하나)</label>
              <textarea
                className="field resize-none"
                rows={3}
                value={item.copy.points.join("\n")}
                onChange={(e) => setCopy({ points: e.target.value.split("\n").slice(0, 4) })}
              />
            </div>
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-sub hover:text-ink">
                <ChevronRight size={13} className="transition-transform group-open:rotate-90" /> 일러스트 설명(프롬프트)
              </summary>
              <textarea className="field mt-2 resize-none text-xs" rows={3} value={item.copy.scene} onChange={(e) => setCopy({ scene: e.target.value })} />
              {!actions.illustrationEnabled && (
                <p className="mt-1 text-xs text-sub">일러스트 생성은 서버에 이미지 API 키(OPENAI_API_KEY)를 설정하면 사용할 수 있습니다.</p>
              )}
            </details>
            </>
            )}
          </div>
          {!!item.assetCandidates?.length && item.copy.visual !== "card" && (
            <div className="border-t border-line px-5 py-3">
              <p className="mb-2 text-xs text-sub">추천 이미지 (글의 이미지 태그와 겹치는 에셋{item.assetId ? "" : " — 자동으로 넣지 않았습니다. 골라 주세요"})</p>
              <div className="flex gap-2">
                {item.assetCandidates.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={busy}
                    title={c.description ?? ""}
                    aria-label={`추천 이미지 넣기: ${c.description ?? c.id}`}
                    className={`h-16 w-16 overflow-hidden rounded-lg bg-bg2 ring-1 ${item.assetId === c.id ? "ring-2 ring-brand" : "ring-line"}`}
                    onClick={() => actions.useAsset(item.id, c)}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={c.url} alt="" className="h-full w-full object-contain" loading="lazy" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2 border-t border-line px-5 py-3">
            <button className="btn" disabled={busy || !actions.aiEnabled} onClick={() => actions.regenerate(item)}>
              <RefreshCw size={14} /> 문구 다시 만들기
            </button>
            {actions.illustrationEnabled && (
              <button className="btn" disabled={busy} onClick={() => actions.illustrate(item.id)}>
                <Wand2 size={14} /> {item.illustration === "ready" ? "일러스트 다시" : "일러스트 생성"}
              </button>
            )}
            {item.illustration === "ready" && (
              <button className="btn" disabled={busy} onClick={() => actions.removeIllustration(item.id)}>
                일러스트 빼기
              </button>
            )}
            <button className="btn" onClick={() => actions.download(item)}>
              <Download size={14} /> 다운로드
            </button>
            <button
              className="btn btn-ghost ml-auto"
              disabled={busy}
              onClick={() => {
                actions.remove(item.id);
                onClose();
              }}
            >
              <Trash2 size={14} /> 삭제
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function useTemplates(on = true) {
  const [list, setList] = useState<CardTemplate[] | null>(null);
  useEffect(() => {
    if (on && !list) loadTemplates().then(setList);
  }, [on, list]);
  return list;
}

/** 라인(덱)별 슬라이드, 첫 장 순 */
function linesOf(list: CardTemplate[]) {
  const m = new Map<string, CardTemplate[]>();
  for (const t of [...list].sort((a, b) => a.slide_no - b.slide_no)) m.set(t.deck, [...(m.get(t.deck) ?? []), t]);
  return [...m.entries()];
}

/** 라인 이름: 관리자가 표지 슬라이드에 붙인 이름, 없으면 표지의 원래 제목(덱 이름 untitled-1 등 대신) */
export function lineName(deck: string | null | undefined, list: CardTemplate[] | null) {
  if (!deck) return "";
  if (deck === "none") return "기본 디자인";
  const cover = list?.filter((t) => t.deck === deck).sort((a, b) => a.slide_no - b.slide_no)[0];
  if (cover?.name?.trim()) return cover.name.trim();
  // 레이어 순서가 아니라 읽는 순서(위→아래, 왼→오른)로 이어야 "독도 는 왜 …"처럼 뒤섞이지 않는다
  const title = cover?.layers
    .flatMap((l) => (l.type === "text" && l.role === "title" && l.raw ? [l] : []))
    .sort((a, b) => Math.round(a.box.y / 24) - Math.round(b.box.y / 24) || a.box.x - b.box.x)
    .map((l) => l.raw!.replace(/\s+/g, " ").trim())
    .join(" ");
  return title ? `${title.slice(0, 18)}${title.length > 18 ? "…" : ""}` : deck;
}

/**
 * 디자인 에셋 카드뉴스 템플릿 고르기. 라인(같은 덱)마다 한 줄로 보여 준다(미리보기는 템플릿 원래 문구, 적용하면 글의 문구로 채워진다).
 * item: 고르면 글 전체가 그 라인으로 바뀐다("none"=기본 디자인, undefined=글에 맞게 자동) / settings: 새 글의 기본 라인(null=글에 맞게 자동)
 */
export function TemplatePicker({
  value,
  onChange,
  mode = "item",
  defaultId,
  initialOpen = false,
}: {
  value?: string | null;
  onChange: (id: string | undefined) => void;
  mode?: "item" | "settings";
  defaultId?: string | null;
  initialOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const list = useTemplates(true);
  const deck = value === "none" ? "none" : deckOf(value);
  const status =
    mode === "settings"
      ? value && list && !list.some((t) => t.deck === deckOf(value))
        ? "고른 기본 라인을 지금 쓸 수 없어, 새 글은 글 내용에 맞는 라인을 자동으로 고릅니다" // 운영자가 숨긴 라인(applyLine 도 쓰지 않는다)
        : value ? `새 글 기본 라인: ${lineName(deckOf(value), list)}` : "새 글은 글 내용에 맞는 라인을 자동으로 고릅니다"
      : value === "none" ? "이 글: 기본 디자인" : value ? `이 글 라인: ${lineName(deck, list)}` : defaultId ? `블로그 기본(${lineName(deckOf(defaultId), list)})` : "템플릿 없음";
  return (
    <div>
      {mode === "item" && !initialOpen && <label className="label">디자인 에셋 템플릿</label>}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-full text-[14px] font-medium text-ink">{status}</span>
        {!initialOpen && (
          <button type="button" className="btn btn-sm" onClick={() => setOpen(!open)}>
            {open ? "닫기" : "라인 고르기"}
          </button>
        )}
        {mode === "item" && (
          <button type="button" className="btn btn-sm" onClick={() => onChange(undefined)}>
            글에 맞게 자동
          </button>
        )}
        {mode === "item" && value !== "none" && (
          <button type="button" className="btn btn-sm" onClick={() => onChange("none")}>
            기본 디자인으로
          </button>
        )}
        {mode === "settings" && value && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange(undefined)}>
            자동으로
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 max-h-[420px] space-y-3 overflow-y-auto rounded-lg border border-line p-2">
          {!list ? (
            <span className="spinner" />
          ) : list.length === 0 ? (
            <p className="text-xs text-sub">템플릿을 불러오지 못했습니다(로그인 상태에서만 쓸 수 있습니다).</p>
          ) : (
            linesOf(list).map(([d, slides]) => (
              <div key={d}>
                <p className={`mb-1 text-xs ${d === deck ? "font-semibold text-brand" : "text-sub"}`}>
                  {lineName(d, list)} · {slides.length}장{d === deck ? " · 사용 중" : ""}
                </p>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {slides.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      title={`${lineName(d, list)} ${t.slide_no}번 · 글자 자리 ${t.text_count}개`}
                      aria-label={`${lineName(d, list)} 라인 ${t.slide_no}번 슬라이드 적용`}
                      className={`w-16 shrink-0 overflow-hidden rounded-md bg-bg2 ring-1 ${value === t.id ? "ring-2 ring-brand" : d === deck ? "ring-brand/40" : "ring-line"}`}
                      onClick={() => onChange(t.id)}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={t.preview_url ?? ""} alt="" loading="lazy" className="block aspect-square w-full object-cover" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** 편집 화면 "디자인" 탭: 글 전체 라인 고르기 + 이미지마다 같은 라인 안에서 슬라이드 바꾸기 */
export function DesignPanel({ items, actions }: { items: ImageItem[]; actions: ImageActions }) {
  const list = useTemplates();
  const sorted = sortImages(items);
  const line = lineOf(items);
  const slides = line && line !== "none" ? (list ?? []).filter((t) => t.deck === line).sort((a, b) => a.slide_no - b.slide_no) : [];
  if (!items.length) return <p className="px-5 py-6 text-[14px] text-sub">이미지가 없습니다. 이미지 탭에서 먼저 만들어 주세요.</p>;
  return (
    <div className="space-y-5 px-5 py-4 text-[14px]">
      <section>
        <p className="font-semibold">글 전체 템플릿 라인</p>
        <p className="mb-2 text-xs text-sub">슬라이드 하나를 고르면 이 글의 모든 이미지가 같은 라인으로 바뀝니다. 글자 폰트는 템플릿 원래 폰트를 씁니다.</p>
        <TemplatePicker
          value={sorted.find((i) => i.templateId)?.templateId}
          defaultId={actions.design.templateId}
          initialOpen
          onChange={(id) => (id && id !== "none" ? actions.setLine(deckOf(id)) : actions.setLine(id ?? null))}
        />
      </section>
      {slides.length > 0 && (
        <section>
          <p className="font-semibold">이미지별 슬라이드</p>
          <p className="mb-2 text-xs text-sub">같은 라인 안에서 이미지마다 다른 장을 고를 수 있습니다.</p>
          <ul className="space-y-3">
            {sorted.map((it, idx) => (
              <li key={it.id} className="flex gap-3">
                <button className="w-[72px] shrink-0 overflow-hidden rounded-lg border border-line" onClick={() => actions.open(it.id)} title="크게 보기">
                  <Preview item={it} design={actions.design} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium">
                    이미지 {idx + 1} / {imageLabel(it)}
                  </p>
                  <div className="mt-1 flex gap-1 overflow-x-auto pb-1">
                    {slides.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        aria-label={`이미지 ${idx + 1}에 ${t.slide_no}번 슬라이드 적용`}
                        className={`w-10 shrink-0 overflow-hidden rounded bg-bg2 ring-1 ${it.templateId === t.id ? "ring-2 ring-brand" : "ring-line"}`}
                        onClick={() => actions.update(it.id, { templateId: t.id })}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={t.preview_url ?? ""} alt="" loading="lazy" className="block aspect-square w-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
