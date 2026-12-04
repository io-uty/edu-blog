// 브라우저(localStorage) 기반 문서·이력 저장소. 서버 DB(Phase 5) 도입 전까지 사용한다.
import type { ImageCopy, ImageKind } from "./imageCopy";
import type { Draft, Plan } from "./schemas";
import type { ImageDesign, ImageLayout } from "./settings";
import type { CardEdits } from "./templateRender";
import type { PublishStatus, QualityIssue } from "./quality";

export interface Quality {
  status: PublishStatus;
  issues: QualityIssue[];
  charCount: number;
}

export interface ImageItem {
  id: string;
  kind: ImageKind;
  sectionIndex: number | null;
  copy: ImageCopy;
  layout?: ImageLayout; // 없으면 블로그 설정의 기본 레이아웃
  illustration: "none" | "ready";
  photoId?: string; // 학원 사진 보관함에서 가져온 사진이면 그 id
  assetId?: string; // 이미지 에셋 라이브러리에서 넣은 그림이면 그 id
  templateId?: string; // 디자인 에셋 템플릿 id. 없으면 블로그 설정의 기본 템플릿을 따르고, "none" 이면 기본 디자인(clip/folder/bubble)
  assetCandidates?: { id: string; url: string; score: number; hasAlpha: boolean; description: string | null }[]; // 매칭 후보(자동으로 넣지 않은 자리는 사용자가 고른다)
  edits?: Record<string, CardEdits>; // 결과 카드 직접 수정(템플릿 id별). 템플릿을 바꿨다 돌아와도 그 템플릿에서 고친 내용이 남는다
  colors?: Partial<Pick<ImageDesign, "bg" | "primary" | "accent" | "point">>; // 기본 디자인 카드의 색 직접 수정
  updatedAt: number;
}

/** AI 가 처음 만든 결과(본문 + 이미지). 사용자가 고친 draft/images 와 따로 보관해 덮어쓰지 않는다. */
export interface OriginalContent {
  draft: Draft;
  images: ImageItem[];
  at: number;
}

export interface DocRecord {
  id: string;
  title: string;
  topic: string;
  contentType: string;
  mock: boolean;
  plan: Plan;
  regionIndex: number;
  draft: Draft; // 사용자가 고친 현재 본문(편집본). 발행은 항상 이것을 쓴다
  images?: ImageItem[];
  original?: OriginalContent; // AI 최초 생성본(한 번 정해지면 바꾸지 않음)
  status?: "draft" | "published_confirmed"; // 발행 완료는 사용자가 직접 확인한 표시(공식 연동 아님)
  publishedAt?: number | null;
  // 아래 3개는 이전 버전 호환용(현재는 화면에서 바로 계산)
  plainText?: string;
  html?: string;
  quality?: Quality;
  createdAt: number;
  updatedAt: number;
}

const DOCS_KEY = "ebs:docs:v1";

function read<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

/** 저장 성공 여부를 반환한다(용량 초과 등 실패 시 false). */
function write(key: string, v: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(v));
    return true;
  } catch {
    return false;
  }
}

export const loadDocs = () => read<DocRecord>(DOCS_KEY).sort((a, b) => b.updatedAt - a.updatedAt);
export const saveDocs = (docs: DocRecord[]) => write(DOCS_KEY, docs);

export const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);

export function formatTime(ts: number) {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 썸네일 → 소주제 순서로 정렬 */
export function sortImages(items: ImageItem[] = []) {
  return [...items].sort((a, b) => (a.kind === b.kind ? (a.sectionIndex ?? 0) - (b.sectionIndex ?? 0) : a.kind === "thumbnail" ? -1 : 1));
}

export function imageLabel(it: ImageItem) {
  return it.kind === "thumbnail" ? "썸네일" : `소주제 ${(it.sectionIndex ?? 0) + 1}`;
}

export function imagePosition(it: ImageItem) {
  return it.kind === "thumbnail" ? "본문 맨 위" : `소주제 ${(it.sectionIndex ?? 0) + 1} 제목 아래`;
}

export const STATUS_LABEL: Record<PublishStatus, string> = {
  READY: "발행 준비 완료",
  NEEDS_REVIEW: "검토 필요",
  FAILED: "수정 필요",
};

/** 이 이미지에 사용자가 직접 고친 흔적이 있는지(AI 문구를 다시 만들 때 확인용) */
export function isEdited(it: ImageItem, original?: OriginalContent): boolean {
  if (it.colors && Object.keys(it.colors).length) return true;
  if (Object.values(it.edits ?? {}).some((e) => Object.keys(e.layers ?? {}).length || e.added?.length)) return true;
  const o = original?.images.find((x) => x.id === it.id);
  return !!o && JSON.stringify(o.copy) !== JSON.stringify(it.copy);
}

/** AI 문구를 새로 받으면 글자 자리에 직접 넣은 문구만 지운다(색·위치·크기 수정은 둔다) */
export function dropTextEdits(edits: ImageItem["edits"]): ImageItem["edits"] {
  if (!edits) return edits;
  return Object.fromEntries(
    Object.entries(edits).map(([tid, e]) => [
      tid,
      { ...e, layers: Object.fromEntries(Object.entries(e.layers ?? {}).map(([z, l]) => [z, { ...l, text: undefined }])) },
    ]),
  );
}
