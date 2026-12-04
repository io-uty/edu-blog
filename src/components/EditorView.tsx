"use client";

import { useEffect, useRef, useState } from "react";
import { History as HistoryIcon, Lightbulb, PanelRight, Redo2, Send, Undo2, X } from "lucide-react";
import { jumpTo } from "@/lib/locate";
import type { Draft } from "@/lib/schemas";
import type { Settings } from "@/lib/settings";
import type { TenantProfile } from "@/lib/tenant";
import type { DocRecord, ImageItem, Quality } from "@/lib/store";
import DocEditor from "./DocEditor";
import { DesignPanel, ImageGallery, ImageLightbox, imageNumber, type History, type ImageActions } from "./images";
import ReviewPanel from "./ReviewPanel";
import { PageHeader, StepBar } from "./ui";

export type SaveState = { state: "idle" | "saving" | "saved" | "error"; at?: number };

export function SaveLabel({ save }: { save: SaveState }) {
  if (save.state === "saving") return <>저장 중…</>;
  if (save.state === "error") return <span className="text-err">저장 실패 / 연결을 확인하세요(다음 수정 때 다시 저장)</span>;
  if (save.state === "saved" && save.at) {
    const d = new Date(save.at);
    return <>자동 저장됨 {String(d.getHours()).padStart(2, "0")}:{String(d.getMinutes()).padStart(2, "0")}</>;
  }
  return <>자동 저장</>;
}

type Snap = { draft: Draft; images: ImageItem[] };
const MAX_HISTORY = 50;

/** 본문·이미지 편집 이력. 이어서 입력한 변경은 0.5초 단위로 한 번에 묶는다. */
function useHistory(doc: DocRecord, restore: (s: Snap) => void): History {
  const past = useRef<Snap[]>([]);
  const future = useRef<Snap[]>([]);
  const last = useRef<Snap>({ draft: doc.draft, images: doc.images ?? [] });
  const restoring = useRef(false);
  const [, bump] = useState(0);
  useEffect(() => {
    const cur = { draft: doc.draft, images: doc.images ?? [] };
    if (restoring.current) {
      restoring.current = false;
      last.current = cur;
      return;
    }
    if (cur.draft === last.current.draft && cur.images === last.current.images) return;
    const t = setTimeout(() => {
      past.current = [...past.current, last.current].slice(-MAX_HISTORY);
      future.current = [];
      last.current = cur;
      bump((n) => n + 1);
    }, 500);
    return () => clearTimeout(t);
  }, [doc.draft, doc.images]);
  const step = (from: React.RefObject<Snap[]>, to: React.RefObject<Snap[]>) => {
    const prev = from.current.at(-1);
    if (!prev) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, { draft: doc.draft, images: doc.images ?? [] }];
    restoring.current = true;
    restore(prev);
    bump((n) => n + 1);
  };
  return {
    undo: () => step(past, future),
    redo: () => step(future, past),
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
  };
}

type Tab = "review" | "images" | "design";
const TAB_LABEL = (t: Tab, n: number) => (t === "review" ? "검토" : t === "images" ? `이미지 ${n}` : "디자인");

export default function EditorView({
  doc,
  quality,
  settings,
  tenant,
  save,
  aiEnabled,
  imageActions,
  openImage,
  onCloseImage,
  onChange,
  onRestore,
  onPublish,
}: {
  doc: DocRecord;
  quality: Quality;
  settings: Settings;
  tenant: TenantProfile | null;
  save: SaveState;
  aiEnabled: boolean;
  imageActions: ImageActions;
  openImage: string | null;
  onCloseImage: () => void;
  onChange: (d: Draft) => void;
  onRestore: (draft: Draft, images: ImageItem[]) => void;
  onPublish: () => void;
}) {
  const history = useHistory(doc, (s) => onRestore(s.draft, s.images));
  // 글 입력 칸 밖에서 Ctrl/Cmd+Z: 편집 이력 되돌리기(입력 칸 안에서는 브라우저 기본 되돌리기)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement | null)?.isContentEditable) return;
      e.preventDefault();
      if (e.shiftKey) history.redo();
      else history.undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history]);
  const edited = !!doc.original && (doc.original.draft !== doc.draft || doc.original.images !== doc.images);
  const revert = () => {
    if (!doc.original) return;
    if (!window.confirm("직접 고친 본문과 이미지를 모두 AI가 처음 만든 결과로 되돌릴까요? 되돌린 뒤에도 '실행 취소'로 다시 가져올 수 있습니다.")) return;
    onRestore(doc.original.draft, doc.original.images);
  };
  const [panel, setPanel] = useState(false);
  const [tab, setTab] = useState<Tab>("review");
  const [tip, setTip] = useState(false);
  useEffect(() => {
    setPanel(window.innerWidth >= 1280);
    try {
      setTip(localStorage.getItem("ebs:tip:editor") !== "1");
    } catch {
      setTip(true);
    }
  }, []);
  const closeTip = () => {
    setTip(false);
    try {
      localStorage.setItem("ebs:tip:editor", "1");
    } catch {
      /* 무시 */
    }
  };

  const images = doc.images ?? [];
  const lightboxItem = openImage ? images.find((i) => i.id === openImage) : undefined;

  const outline = [
    { id: "blk-title", label: "제목" },
    { id: "blk-intro", label: "도입부" },
    ...doc.draft.sections.map((s, i) => ({ id: `blk-s${i}`, label: `${i + 1}. ${s.heading}` })),
    { id: "blk-concl", label: "마무리" },
    { id: "blk-tags", label: "태그" },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="블로그 글 편집"
        sub={doc.topic}
        status={<SaveLabel save={save} />}
        actions={
          <>
            <button className="btn px-2" onClick={history.undo} disabled={!history.canUndo} aria-label="실행 취소" title="실행 취소 (Ctrl+Z)">
              <Undo2 size={16} />
            </button>
            <button className="btn px-2" onClick={history.redo} disabled={!history.canRedo} aria-label="다시 실행" title="다시 실행 (Ctrl+Shift+Z)">
              <Redo2 size={16} />
            </button>
            {edited && (
              <button className="btn" onClick={revert} title="AI가 처음 만든 결과로 되돌리기">
                <HistoryIcon size={15} /> AI 원본으로
              </button>
            )}
            <button className="btn" onClick={() => setPanel((p) => !p)} aria-pressed={panel}>
              <PanelRight size={16} /> {panel ? "도구 닫기" : "검토·이미지·디자인"}
            </button>
            <button className="btn btn-primary" onClick={onPublish}>
              <Send size={15} /> 발행 준비 →
            </button>
          </>
        }
      />
      <StepBar current={1} next={<>글과 이미지를 확인한 뒤 <b>발행 준비</b>를 누르세요.{quality.issues.length > 0 && (
        <button className="ml-2 font-semibold text-warn underline underline-offset-2" onClick={() => { setTab("review"); setPanel(true); }}>
          검토할 곳 {quality.issues.length}개 보기
        </button>
      )}</>} />
      {tip && (
        <div className="mx-4 mt-3 flex items-start gap-3 rounded-2xl border border-[#fbd9cc] bg-brand-soft px-5 py-3 text-[14px] leading-6 md:mx-6">
          <Lightbulb size={18} className="mt-0.5 shrink-0 text-brand" />
          <div className="flex-1">
            <p>
              <b>글을 바로 고칠 수 있습니다.</b> 고칠 문장을 선택하면 <b>문장 다듬기/길이 줄이기</b> 같은 도구가 나타납니다.
            </p>
            <p className="text-sub">이미지를 누르면 크게 보고 문구를 바꿀 수 있고, 수정한 내용은 자동으로 저장됩니다.</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={closeTip} aria-label="안내 닫기">
            <X size={15} />
          </button>
        </div>
      )}
      {doc.mock && (
        <div className="border-b border-line bg-bg2 px-5 py-2 text-xs text-sub md:px-8">
          샘플 데이터입니다. 실제 생성물이 아니므로 게시하지 마세요.
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <nav aria-label="문서 목차" className="hidden w-[200px] shrink-0 overflow-y-auto border-r border-line px-3 py-5 lg:block">
          <p className="label px-2">구성</p>
          <ul>
            {outline.map((o) => (
              <li key={o.id}>
                <button
                  className="block w-full truncate px-2 py-1.5 text-left text-[14px] text-sub hover:bg-bg2 hover:text-ink"
                  onClick={() => jumpTo(o.id)}
                  title={o.label}
                >
                  {o.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto bg-white">
          <DocEditor
            draft={doc.draft}
            onChange={onChange}
            aiEnabled={aiEnabled}
            settings={settings}
            tenant={tenant}
            images={images}
            imageActions={imageActions}
          />
          <p className="pb-10 text-center text-xs text-sub">
            {settings.brand.name}
            {settings.brand.author && settings.brand.author !== settings.brand.name ? ` / 작성자 ${settings.brand.author}` : ""}
          </p>
        </div>

        {panel && (
          <aside
            aria-label="보조 패널"
            className="fixed inset-y-0 right-0 z-30 flex w-[320px] flex-col border-l border-line bg-white shadow-lg xl:static xl:z-auto xl:shadow-none"
          >
            <div className="flex shrink-0 items-center border-b border-line">
              {(["review", "images", "design"] as Tab[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={`h-11 flex-1 border-b-2 text-[14px] ${tab === t ? "border-brand font-semibold" : "border-transparent text-sub"}`}
                >
                  {TAB_LABEL(t, images.length)}
                </button>
              ))}
              <button className="btn btn-ghost btn-sm mx-1 xl:hidden" onClick={() => setPanel(false)}>
                닫기
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {tab === "review" ? (
                <ReviewPanel doc={doc} quality={quality} onJump={jumpTo} />
              ) : tab === "images" ? (
                <ImageGallery items={images} actions={imageActions} sectionCount={doc.draft.sections.length} />
              ) : (
                <DesignPanel items={images} actions={imageActions} />
              )}
            </div>
          </aside>
        )}
      </div>
      {lightboxItem && (
        <ImageLightbox item={lightboxItem} number={imageNumber(images, lightboxItem.id)} actions={imageActions} history={history} onClose={onCloseImage} />
      )}
    </div>
  );
}
