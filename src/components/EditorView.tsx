"use client";

import { useEffect, useState } from "react";
import { Lightbulb, PanelRight, Send, X } from "lucide-react";
import { jumpTo } from "@/lib/locate";
import type { Draft } from "@/lib/schemas";
import type { Settings } from "@/lib/settings";
import type { TenantProfile } from "@/lib/tenant";
import type { DocRecord, Quality } from "@/lib/store";
import DocEditor from "./DocEditor";
import { DesignPanel, ImageGallery, ImageLightbox, imageNumber, type ImageActions } from "./images";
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
  onPublish: () => void;
}) {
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
        <ImageLightbox item={lightboxItem} number={imageNumber(images, lightboxItem.id)} actions={imageActions} onClose={onCloseImage} />
      )}
    </div>
  );
}
