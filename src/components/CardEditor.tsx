"use client";

// 결과 카드 이미지 직접 수정: 요소를 눌러 고르고, 끌어서 옮기고, 고른 요소에 맞는 도구만 보여 준다.
// 템플릿 원본 레이어는 그대로 두고 ImageItem.edits[템플릿 id] 에만 쓴다(useRendered.renderBlob 이 그릴 때 반영 → 발행 이미지에도 그대로).
import { useEffect, useRef, useState } from "react";
import { AlignCenter, AlignLeft, ArrowDownToLine, ArrowUpToLine, Bold, ImageUp, Lock, Plus, RotateCcw, Trash2 } from "lucide-react";
import { TEXT_COLORS } from "@/lib/richtext";
import type { ImageDesign } from "@/lib/settings";
import type { ImageItem } from "@/lib/store";
import { applyEdits, fillSlots, loadTemplates, normalize, type CardEdits, type CardTemplate, type LayerEdit, type TextLayer, type TplLayer } from "@/lib/templateRender";

/** 이 이미지를 그리는 템플릿(없으면 null = 기본 디자인, undefined = 불러오는 중) */
export function useCardTemplate(item: ImageItem, design: ImageDesign): CardTemplate | null | undefined {
  const tid = item.templateId ?? design.templateId;
  const [tpl, setTpl] = useState<CardTemplate | null | undefined>(tid && tid !== "none" ? undefined : null);
  useEffect(() => {
    if (!tid || tid === "none") return setTpl(null);
    let alive = true;
    loadTemplates().then((l) => alive && setTpl(l.find((t) => t.id === tid) ?? null));
    return () => {
      alive = false;
    };
  }, [tid]);
  return tpl;
}

/** 화면 전체를 덮는 그림 = 배경. 옮기거나 키우지 않는다(템플릿 구조 보호) */
const isBackground = (l: TplLayer) => l.type === "image" && l.box.w >= 1000 && l.box.h >= 1000;
/** 옮기기·크기 바꾸기를 막은 요소: 배경, 템플릿에서 위치를 고정한 요소(로고 등) */
const isFixed = (l: TplLayer) => isBackground(l) || !!l.lock?.move;

const ROLE_LABEL: Record<TextLayer["role"], string> = { title: "제목", eyebrow: "머리말", sub: "부제", body: "본문" };
export const layerLabel = (l: TplLayer) => (l.type === "image" ? (isBackground(l) ? "배경" : "그림") : l.z >= 1000 ? "추가한 글상자" : `${ROLE_LABEL[l.role]} 글자`);

export function cardEdits(item: ImageItem, tpl: CardTemplate, update: (patch: Partial<ImageItem>) => void) {
  const cur: CardEdits = item.edits?.[tpl.id] ?? {};
  const put = (next: CardEdits) => update({ edits: { ...item.edits, [tpl.id]: next } });
  const base = [...normalize(tpl.layers), ...(cur.added ?? [])];
  return {
    cur,
    base,
    shown: applyEdits(normalize(tpl.layers), cur),
    slots: fillSlots(normalize(tpl.layers), item.copy),
    setLayer: (z: number, patch: Partial<LayerEdit>) => put({ ...cur, layers: { ...cur.layers, [z]: { ...cur.layers?.[z], ...patch } } }),
    resetLayer: (z: number) => {
      const layers = { ...cur.layers };
      delete layers[z];
      put({ ...cur, layers });
    },
    /** 옮기기: 상자 가운데가 캔버스 안에 머물도록 저장값 자체를 묶는다 */
    move: (z: number, dx: number, dy: number) => {
      const b = base.find((l) => l.z === z)?.box;
      if (!b) return;
      const e = cur.layers?.[z] ?? {};
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const nx = Math.min(1080, Math.max(0, cx + (e.dx ?? 0) + dx)) - cx;
      const ny = Math.min(1080, Math.max(0, cy + (e.dy ?? 0) + dy)) - cy;
      put({ ...cur, layers: { ...cur.layers, [z]: { ...e, dx: Math.round(nx), dy: Math.round(ny) } } });
    },
    addText: (color: string) => {
      const z = Math.max(999, ...(cur.added ?? []).map((l) => l.z)) + 1;
      const layer: TextLayer = { z, type: "text", box: { x: 190, y: 470, w: 700, h: 140 }, px: 60, color, bold: true, align: "center", role: "body", idx: 99 };
      put({ ...cur, added: [...(cur.added ?? []), layer], layers: { ...cur.layers, [z]: { text: "새 글상자" } } });
      return z;
    },
    removeAdded: (z: number) => {
      const layers = { ...cur.layers };
      delete layers[z];
      put({ ...cur, added: (cur.added ?? []).filter((l) => l.z !== z), layers });
    },
    /** 겹침 순서: 맨 앞 / 맨 뒤(배경보다는 위) */
    restack: (z: number, front: boolean) => {
      const shown = applyEdits(normalize(tpl.layers), cur);
      const keys = shown.filter((l) => !isBackground(l)).map((l) => cur.layers?.[l.z]?.order ?? l.z);
      const order = front ? Math.max(...keys) + 1 : Math.min(...keys) - 0.5;
      put({ ...cur, layers: { ...cur.layers, [z]: { ...cur.layers?.[z], order } } });
    },
    resetAll: () => put({}),
  };
}

/** 렌더된 카드 위에 요소 상자를 겹쳐 고르기·끌어 옮기기를 받는다 */
export function CardOverlay({
  layers,
  selected,
  onSelect,
  onMove,
}: {
  layers: TplLayer[];
  selected: number | null;
  onSelect: (z: number | null) => void;
  onMove: (z: number, dx: number, dy: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ z: number; x: number; y: number } | null>(null);
  const [ghost, setGhost] = useState<{ z: number; dx: number; dy: number } | null>(null);
  const k = () => 1080 / (ref.current?.clientWidth || 1080);
  const pct = (v: number) => `${(v / 1080) * 100}%`;

  return (
    <div ref={ref} className="absolute inset-0" onPointerDown={(e) => e.target === e.currentTarget && onSelect(null)}>
      {layers /* 그리는 순서 그대로: 뒤에 있는 버튼이 위에 놓여 먼저 눌린다 */
        .map((l) => {
          const g = ghost?.z === l.z ? ghost : null;
          const fixed = isFixed(l);
          const on = selected === l.z;
          return (
            <button
              key={l.z}
              type="button"
              aria-label={`${layerLabel(l)} 선택`}
              aria-pressed={on}
              className={`absolute rounded-[2px] outline-offset-0 ${on ? "z-10 outline outline-2 outline-brand" : "outline-dashed outline-1 outline-transparent hover:outline-brand/70 focus-visible:outline-brand"} ${fixed ? "" : "cursor-move"}`}
              style={{ left: pct(l.box.x + (g?.dx ?? 0)), top: pct(l.box.y + (g?.dy ?? 0)), width: pct(l.box.w), height: pct(l.box.h), touchAction: fixed ? "auto" : "none" }}
              onPointerDown={(e) => {
                onSelect(l.z);
                if (fixed) return;
                drag.current = { z: l.z, x: e.clientX, y: e.clientY };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                const d = drag.current;
                if (d) setGhost({ z: d.z, dx: (e.clientX - d.x) * k(), dy: (e.clientY - d.y) * k() });
              }}
              onPointerUp={() => {
                if (ghost && Math.hypot(ghost.dx, ghost.dy) > 4) onMove(ghost.z, ghost.dx, ghost.dy);
                drag.current = null;
                setGhost(null);
              }}
              onKeyDown={(e) => {
                const step = e.shiftKey ? 40 : 10;
                const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
                if (d && !fixed) {
                  e.preventDefault();
                  onMove(l.z, d[0], d[1]);
                }
              }}
            />
          );
        })}
    </div>
  );
}

function Swatches({ colors, value, onPick }: { colors: string[]; value?: string; onPick: (c: string | undefined) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {[...new Set(colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c)))].map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`색 ${c}`}
          className={`h-7 w-7 rounded-full ring-1 ring-line ${value?.toLowerCase() === c.toLowerCase() ? "ring-2 ring-brand ring-offset-1" : ""}`}
          style={{ background: c }}
          onClick={() => onPick(c)}
        />
      ))}
      <label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-full ring-1 ring-line" title="다른 색 고르기" style={{ background: "conic-gradient(red, yellow, lime, aqua, blue, magenta, red)" }}>
        <input type="color" className="absolute inset-0 cursor-pointer opacity-0" aria-label="다른 색 고르기" value={value ?? "#000000"} onChange={(e) => onPick(e.target.value)} />
      </label>
      {value && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPick(undefined)}>
          원래 색
        </button>
      )}
    </div>
  );
}

/** 고른 요소에 필요한 도구만 */
export function LayerPanel({
  layer,
  edit,
  slotText,
  palette,
  busy,
  ops,
  onUpload,
  onDone,
}: {
  layer: TplLayer;
  edit: LayerEdit;
  slotText: string;
  palette: string[];
  busy: boolean;
  ops: ReturnType<typeof cardEdits>;
  onUpload: (file: File) => void;
  onDone: () => void;
}) {
  const set = (p: Partial<LayerEdit>) => ops.setLayer(layer.z, p);
  const added = layer.z >= 1000;
  const bg = isBackground(layer);
  const lock = layer.lock ?? {};
  return (
    <div className="space-y-4 text-[14px]">
      <div className="flex items-center justify-between">
        <p className="font-semibold">
          {layerLabel(layer)}
          {(lock.move || lock.remove || lock.style) && (
            <span className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-sub" title="템플릿에서 보호하는 요소">
              <Lock size={12} /> 일부 고정
            </span>
          )}
        </p>
        <button type="button" className="btn btn-sm" onClick={onDone}>
          선택 해제
        </button>
      </div>
      {layer.type === "text" ? (
        <>
          <div>
            <label className="label" htmlFor="lyr-text">글자</label>
            <textarea id="lyr-text" className="field resize-none" rows={3} value={edit.text ?? slotText} onChange={(e) => set({ text: e.target.value })} />
            {edit.text !== undefined && !added && (
              <button type="button" className="mt-1 text-xs text-sub underline underline-offset-2" onClick={() => set({ text: undefined })}>
                이미지 문구대로 되돌리기
              </button>
            )}
          </div>
          {!lock.style && (
          <>
          <div>
            <p className="label">글자 색</p>
            <Swatches colors={[...palette, ...TEXT_COLORS, "#ffffff"]} value={edit.color} onPick={(c) => set({ color: c })} />
          </div>
          <div className="flex gap-1.5">
            <button type="button" className={`btn btn-sm ${(edit.bold ?? layer.bold) ? "btn-primary" : ""}`} aria-pressed={edit.bold ?? layer.bold} onClick={() => set({ bold: !(edit.bold ?? layer.bold) })}>
              <Bold size={14} /> 굵게
            </button>
            <button type="button" className={`btn btn-sm ${(edit.align ?? layer.align) === "left" ? "btn-primary" : ""}`} aria-label="왼쪽 정렬" onClick={() => set({ align: "left" })}>
              <AlignLeft size={14} />
            </button>
            <button type="button" className={`btn btn-sm ${(edit.align ?? layer.align) === "center" ? "btn-primary" : ""}`} aria-label="가운데 정렬" onClick={() => set({ align: "center" })}>
              <AlignCenter size={14} />
            </button>
          </div>
          </>
          )}
          <div>
            <label className="label" htmlFor="lyr-lh">
              줄 간격 {(edit.lh ?? 1.25).toFixed(2)}
            </label>
            <input id="lyr-lh" type="range" min={0.9} max={2} step={0.05} className="w-full" value={edit.lh ?? 1.25} onChange={(e) => set({ lh: Number(e.target.value) })} />
          </div>
        </>
      ) : (
        <>
          {!lock.style && (
          <div>
            <p className="label">{bg ? "배경 색" : "색 바꾸기"}</p>
            <Swatches colors={palette} value={edit.color} onPick={(c) => set({ color: c })} />
            <p className="mt-1 text-xs text-sub">모양은 그대로 두고 색만 바꿉니다.</p>
          </div>
          )}
          <div>
            <p className="label">사진으로 바꾸기</p>
            <div className="flex flex-wrap gap-1.5">
              <label className={`btn btn-sm ${busy ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
                <ImageUp size={14} /> 사진 올리기
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) onUpload(f);
                  }}
                />
              </label>
              {edit.photo && (
                <>
                  <button type="button" className={`btn btn-sm ${(edit.fit ?? "cover") === "cover" ? "btn-primary" : ""}`} onClick={() => set({ fit: "cover" })}>
                    꽉 채우기
                  </button>
                  <button type="button" className={`btn btn-sm ${edit.fit === "contain" ? "btn-primary" : ""}`} onClick={() => set({ fit: "contain" })}>
                    전체 보이기
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ photo: undefined })}>
                    사진 빼기
                  </button>
                </>
              )}
            </div>
            <p className="mt-1 text-xs text-sub">이미지 생성 없이 올린 사진을 그대로 씁니다.</p>
          </div>
          {edit.photo && (
            <div>
              <label className="label" htmlFor="lyr-radius">
                모서리 둥글기 {edit.radius ?? 0}
              </label>
              <input id="lyr-radius" type="range" min={0} max={200} step={4} className="w-full" value={edit.radius ?? 0} onChange={(e) => set({ radius: Number(e.target.value) || undefined })} />
            </div>
          )}
        </>
      )}
      {!bg && !lock.move && (
        <div>
          <label className="label" htmlFor="lyr-scale">
            크기 {Math.round((edit.scale ?? 1) * 100)}%
          </label>
          <input id="lyr-scale" type="range" min={40} max={200} step={5} className="w-full" value={Math.round((edit.scale ?? 1) * 100)} onChange={(e) => set({ scale: Number(e.target.value) / 100 })} />
          <p className="text-xs text-sub">위치는 미리보기에서 끌어서 옮기거나, 고른 뒤 방향키로 옮깁니다.</p>
        </div>
      )}
      {!bg && (
        <div className="flex gap-1.5">
          <button type="button" className="btn btn-sm" onClick={() => ops.restack(layer.z, true)}>
            <ArrowUpToLine size={14} /> 맨 앞으로
          </button>
          <button type="button" className="btn btn-sm" onClick={() => ops.restack(layer.z, false)}>
            <ArrowDownToLine size={14} /> 맨 뒤로
          </button>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
        {added ? (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              ops.removeAdded(layer.z);
              onDone();
            }}
          >
            <Trash2 size={14} /> 글상자 삭제
          </button>
        ) : (
          <>
            {!lock.remove && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                set({ hidden: true });
                onDone();
              }}
            >
              <Trash2 size={14} /> 이 요소 지우기
            </button>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => ops.resetLayer(layer.z)}>
              <RotateCcw size={14} /> 원래대로
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** 카드 전체 도구: 글상자 추가, 지운 요소 되살리기, 전체 되돌리기 */
export function CardTools({ ops, color, onAdded }: { ops: ReturnType<typeof cardEdits>; color: string; onAdded: (z: number) => void }) {
  const hidden = ops.base.filter((l) => ops.cur.layers?.[l.z]?.hidden);
  const edited = Object.keys(ops.cur.layers ?? {}).length > 0 || !!ops.cur.added?.length;
  return (
    <div className="space-y-2 rounded-2xl bg-bg2 px-4 py-3 text-[14px]">
      <p className="text-xs text-sub">미리보기에서 고칠 곳(글자·그림·배경)을 누르면 그 요소의 도구가 나옵니다.</p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="btn btn-sm" onClick={() => onAdded(ops.addText(color))}>
          <Plus size={14} /> 글상자 추가
        </button>
        {hidden.map((l) => (
          <button key={l.z} type="button" className="btn btn-sm" onClick={() => ops.setLayer(l.z, { hidden: undefined })}>
            지운 {layerLabel(l)} 되살리기
          </button>
        ))}
        {edited && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.confirm("이 이미지에서 직접 고친 디자인을 모두 지우고 템플릿 그대로 되돌릴까요?") && ops.resetAll()}>
            <RotateCcw size={14} /> 디자인 수정 모두 되돌리기
          </button>
        )}
      </div>
    </div>
  );
}

/** 기본 디자인(템플릿 없음) 카드: 색과 사진만 바꾼다 */
export function BasicCardTools({ item, update, onUpload, busy }: { item: ImageItem; update: (p: Partial<ImageItem>) => void; onUpload: (f: File) => void; busy: boolean }) {
  const set = (k: "bg" | "primary" | "accent", v: string | undefined) => {
    const next = { ...item.colors, [k]: v };
    if (!v) delete next[k];
    update({ colors: next });
  };
  const row = (k: "bg" | "primary" | "accent", label: string) => (
    <div key={k}>
      <p className="label">{label}</p>
      <Swatches colors={TEXT_COLORS} value={item.colors?.[k]} onPick={(c) => set(k, c)} />
    </div>
  );
  return (
    <div className="space-y-3 rounded-2xl bg-bg2 px-4 py-3 text-[14px]">
      {row("bg", "배경 색")}
      {row("primary", "제목·띠 색")}
      {row("accent", "강조 박스 색")}
      <label className={`btn btn-sm ${busy ? "pointer-events-none opacity-50" : "cursor-pointer"}`}>
        <ImageUp size={14} /> 사진 올려서 그림 바꾸기
        <input
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onUpload(f);
          }}
        />
      </label>
    </div>
  );
}
