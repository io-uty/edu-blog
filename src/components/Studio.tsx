"use client";

import { LogIn, LogOut, Menu } from "lucide-react";
import { celebrate } from "@/lib/pixelFx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { derive } from "@/lib/derive";
import { idbDel, idbSet } from "@/lib/idb";
import { targetKey, type ImageCopy, type ImageTarget } from "@/lib/imageCopy";
import { assetToDataUrl, EXTRA_SECTION_IMAGES, MAX_SECTION_IMAGES, planImages, type Asset, type SlotTags } from "@/lib/assetMatch";
import type { Analysis, Draft, Plan } from "@/lib/schemas";
import { verticalOf } from "@/lib/prompt/verticals";
import { AUTO_CLOSING, AUTO_GREETING, DEFAULT_SETTINGS, loadSettings, saveSettings, type ImageLayout, type Settings } from "@/lib/settings";
import { EMPTY_TENANT, displayName, localTenantRepository, type TenantProfile } from "@/lib/tenant";
import {
  loadDocs,
  newId,
  dropTextEdits,
  isEdited,
  saveDocs,
  type DocRecord,
  type ImageItem,
} from "@/lib/store";
import OnboardingView from "./OnboardingView";
import Logo from "./Logo";
import Paywall from "./Paywall";
import { contentLeft, type UsageInfo } from "@/lib/billingTypes";
import BillingView from "./BillingView";
import HomeView from "./HomeView";
import ConsentGate from "./ConsentGate";
import ComposeView, { type Form, type StageState } from "./ComposeView";
import EditorView, { type SaveState } from "./EditorView";
import { imageFileName, renderFile, saveBlob } from "./exporter";
import { copyBusyKey, type ImageActions } from "./images";
import { ListView } from "./Pages";
import PublishView from "./PublishView";
import SettingsView from "./SettingsView";
import StudentsView from "./StudentsView";
import ConsultsView from "./ConsultsView";
import CalendarView from "./CalendarView";
import type { PickedTopic } from "./PlanReview";
import Sidebar, { type ApiState } from "./Sidebar";
import { illustrationKey } from "./useRendered";
import { getPhoto, listPhotoIds, pickPhoto, shrinkFile } from "@/lib/photos";
import { MAX_RECENT, postExcerpt } from "@/lib/prompt/tenant";
import { autoLayout, normalizeLayout } from "@/lib/imageRender";
import { assignLine, deckOf, hasHiddenTemplate, layerPhotoKey, lineOf, loadTemplates, pickLine } from "@/lib/templateRender";
import { audienceOf, classifyContent } from "@/lib/contentKind";

export type Route =
  | { name: "home" }
  | { name: "billing" }
  | { name: "compose"; id?: string } // id: 월간 계획에서 연 기획안
  | { name: "calendar" }
  | { name: "list" }
  | { name: "settings" }
  | { name: "students"; id?: string }
  | { name: "consults" }
  | { name: "onboarding" }
  | { name: "edit"; id: string }
  | { name: "publish"; id: string };

function parseHash(h: string): Route {
  const [name, id] = h.replace(/^#\/?/, "").split("/");
  if (name === "list" || name === "settings" || name === "onboarding" || name === "billing" || name === "calendar" || name === "consults") return { name };
  if (name === "compose") return id ? { name, id } : { name };
  if (name === "students") return id ? { name, id } : { name };
  if (name === "brand") return { name: "settings" };
  if ((name === "edit" || name === "publish") && id) return { name, id };
  return { name: "home" };
}
const toHash = (r: Route) => "#/" + ("id" in r ? `${r.name}/${r.id}` : r.name);

/** 레이아웃별로 사진에서 비워 둘 자리 */
function compositionFor(layout: ImageLayout): "note" | "plain" {
  // 클립 노트는 가운데를 종이가 덮으므로 가장자리에 소품, 나머지(폴라로이드·말풍선 배경)는 균형 잡힌 구도
  return normalizeLayout(layout) === "clip" ? "note" : "plain";
}

const IDLE: StageState = { analysis: "idle", plan: "idle", draft: "idle", images: "idle" };

const allTargets = (d: Draft): ImageTarget[] => [
  { kind: "thumbnail", sectionIndex: null },
  ...d.sections.map((_, i) => ({ kind: "section" as const, sectionIndex: i })),
];

export default function Studio() {
  const [route, setRoute] = useState<Route>({ name: "home" });
  // 학원 사진 보관함에 사진이 있는지(설정에서 바꿀 수 있으니 화면이 바뀔 때마다 다시 확인)
  const [hasPhotos, setHasPhotos] = useState(false);
  useEffect(() => {
    listPhotoIds().then((ids) => setHasPhotos(ids.length > 0));
  }, [route.name]);
  const [ready, setReady] = useState(false);
  const [docs, setDocs] = useState<DocRecord[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [tenant, setTenant] = useState<TenantProfile | null>(null);
  const [api, setApi] = useState<ApiState>({ checked: false, mock: false, model: null, ok: false, illustration: false });
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState("");
  const [save, setSave] = useState<SaveState>({ state: "idle" });
  const [busyMap, setBusyMap] = useState<Record<string, boolean>>({});
  const [openImage, setOpenImage] = useState<string | null>(null);

  const [form, setForm] = useState<Form>({ topic: "", contentType: "", memo: "", regionIndex: null, images: true });
  // 작성 화면에서 고른 추천 주제(다음 단계: 기획안 생성에 근거로 넘긴다)
  const [picked, setPicked] = useState<PickedTopic | null>(null);
  const planRef = useRef<string | null>(null); // 승인한 기획안(있으면 DB 근거로 본문 1회 생성)
  const [busy, setBusy] = useState(false);
  const [stages, setStages] = useState<StageState>(IDLE);
  const [genError, setGenError] = useState<string | null>(null);
  const cache = useRef<{ analysis?: Analysis; plan?: Plan }>({});

  const dirty = useRef(false);
  const docsRef = useRef<DocRecord[]>([]);
  docsRef.current = docs;
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const notify = useCallback((m: string, ms = Math.max(2600, Math.min(9000, m.length * 110))) => {
    setToast(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), ms); // 긴 안내는 읽을 시간만큼 더 오래 보여준다
  }, []);

  // ---------- 라우팅 ----------
  const go = useCallback((r: Route) => {
    setMenu(false);
    setOpenImage(null);
    window.location.hash = toHash(r);
  }, []);
  useEffect(() => {
    const sync = () => setRoute(parseHash(window.location.hash));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  // 월간 계획에서 기획안을 열면(#/compose/<기획안 id>) 그 기획안을 작성 화면의 '고른 주제'로 둔다
  const planToOpen = route.name === "compose" ? route.id : undefined;
  useEffect(() => {
    if (!planToOpen) return;
    let off = false;
    fetch(`/api/content-plans/${planToOpen}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (off || !j) return;
        const o = (j.content_outline ?? {}) as { recKey?: string; appContentType?: string; topic?: string };
        const title = j.recommended_title || o.topic || "기획안";
        setPicked({ key: o.recKey ?? j.id, title, appContentType: o.appContentType ?? "", planId: j.id });
        planRef.current = null;
        setForm((f) => ({ ...f, topic: String(title).slice(0, 200), contentType: o.appContentType || f.contentType }));
      });
    return () => {
      off = true;
    };
  }, [planToOpen]);

  // ---------- 저장소 ----------
  // cloud: 로그인 + Supabase(서버 DB, 학원별 분리) / null: Supabase 미설정 로컬 모드(브라우저 저장)
  const [cloud, setCloud] = useState<{ email: string; tenantId: string | null } | null>(null);
  const [tenants, setTenants] = useState<{ id: string; name: string }[]>([]); // 이 계정의 학원들
  const [adding, setAdding] = useState(false); // 학원 추가 화면
  const [localSeed, setLocalSeed] = useState<TenantProfile | null>(null);
  const [localImport, setLocalImport] = useState<DocRecord[]>([]);
  const persisted = useRef(new Map<string, DocRecord>()); // 서버에 마지막으로 저장한 문서
  const settingsTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [billing, setBilling] = useState<{ usage: UsageInfo | null } | null>(null);
  const [needsConsent, setNeedsConsent] = useState(false);
  // 공지·점검 안내(관리자 설정)
  const [notice, setNotice] = useState<{ text: string; warn: boolean } | null>(null);
  useEffect(() => {
    fetch("/api/public-settings")
      .then((r) => r.json())
      .then((j) => {
        if (j.maintenance?.on) setNotice({ text: j.maintenance.message || "서비스 점검 중입니다. 새 글 만들기가 잠시 멈춥니다.", warn: true });
        else if (j.notice?.on && j.notice.text) setNotice({ text: j.notice.text, warn: j.notice.level === "warn" });
      })
      .catch(() => undefined);
  }, []);
  const [quotaHit, setQuotaHit] = useState(false);
  const loadUsage = useCallback(async () => {
    const r = await fetch("/api/usage", { cache: "no-store" }).catch(() => null);
    const j = await r?.json().catch(() => null);
    if (j?.mode === "cloud") {
      setBilling({ usage: j.usage ?? null });
      setQuotaHit(false);
    }
  }, []);

  const loadCloudDocs = useCallback(async (tenantId: string) => {
    const r = await fetch("/api/projects", { cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    const list: DocRecord[] = j.docs ?? [];
    persisted.current = new Map(list.map((d) => [d.id, d]));
    setDocs(list);
    const local = loadDocs();
    if (local.length && localStorage.getItem(`ebs:imported:${tenantId}`) !== "1") setLocalImport(local);
  }, []);

  useEffect(() => {
    (async () => {
      let me: { mode?: string; needsConsent?: boolean; user?: { email: string }; tenantId?: string; tenants?: { id: string; name: string }[]; tenant?: TenantProfile | null; settings?: Settings | null } | null = null;
      try {
        const r = await fetch("/api/me", { cache: "no-store" });
        if (r.status === 401) {
          window.location.href = "/login";
          return;
        }
        me = await r.json();
      } catch {
        me = null;
      }
      if (me?.mode === "cloud" && me.user) {
        setCloud({ email: me.user.email, tenantId: me.tenantId ?? null });
        setNeedsConsent(!!me.needsConsent);
        setTenants(me.tenants ?? []);
        if (me.tenant && me.tenantId) {
          setTenant(me.tenant);
          setSettings(me.settings ?? DEFAULT_SETTINGS);
          await Promise.all([loadCloudDocs(me.tenantId), loadUsage()]);
        } else {
          // 첫 로그인: 이 브라우저에 쓰던 학원 정보·설정이 있으면 온보딩 초안으로 쓴다
          setLocalSeed(localTenantRepository.load());
          setSettings(loadSettings());
        }
      } else {
        setDocs(loadDocs());
        setSettings(loadSettings());
        setTenant(localTenantRepository.load());
      }
      setReady(true);
    })();
  }, [loadCloudDocs, loadUsage]);

  const mutateDocs = useCallback((fn: (d: DocRecord[]) => DocRecord[]) => {
    dirty.current = true;
    setSave({ state: "saving" });
    setDocs(fn);
  }, []);

  useEffect(() => {
    if (!ready || !dirty.current) return;
    const t = setTimeout(async () => {
      dirty.current = false;
      if (!cloud) {
        const ok = saveDocs(docs);
        setSave(ok ? { state: "saved", at: Date.now() } : { state: "error" });
        return;
      }
      const changed = docs.filter((d) => persisted.current.get(d.id) !== d && persisted.current.has(d.id));
      try {
        await Promise.all(
          changed.map(async (d) => {
            const r = await fetch(`/api/projects/${d.id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: d.draft.title,
                draft: d.draft,
                plan: d.plan,
                images: d.images ?? [],
                ...(d.original && !persisted.current.get(d.id)?.original ? { original: d.original } : {}),
              }),
            });
            if (!r.ok) throw new Error(String(r.status));
            persisted.current.set(d.id, d);
          }),
        );
        setSave({ state: "saved", at: Date.now() });
      } catch {
        dirty.current = true; // 다음 변경 때 다시 시도
        setSave({ state: "error" });
      }
    }, 800);
    return () => clearTimeout(t);
  }, [docs, ready, cloud]);

  const updateSettings = useCallback(
    (s: Settings) => {
      setSettings(s);
      if (!cloud) {
        if (!saveSettings(s)) notify("설정을 저장하지 못했습니다. 로고 파일 크기를 줄여 보세요.");
        return;
      }
      clearTimeout(settingsTimer.current);
      settingsTimer.current = setTimeout(async () => {
        const r = await fetch("/api/tenant", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ settings: s }),
        }).catch(() => null);
        if (!r?.ok) notify("설정을 저장하지 못했습니다. 연결을 확인해 주세요.");
      }, 600);
    },
    [notify, cloud],
  );

  async function importLocal() {
    if (!cloud?.tenantId) return;
    const r = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        docs: localImport.map((d) => ({
          title: d.draft.title,
          topic: d.topic,
          contentType: d.contentType,
          mock: d.mock,
          plan: d.plan,
          regionIndex: d.regionIndex ?? null,
          draft: d.draft,
          images: d.images ?? [],
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        })),
      }),
    }).catch(() => null);
    const j = await r?.json().catch(() => ({}));
    if (!r?.ok) return notify(j?.error || "가져오지 못했습니다.");
    localStorage.setItem(`ebs:imported:${cloud.tenantId}`, "1");
    setLocalImport([]);
    await loadCloudDocs(cloud.tenantId);
    notify(`${(j.docs ?? []).length}개 글을 내 학원으로 가져왔습니다. 이 브라우저의 원본은 그대로 남아 있습니다.`);
  }

  // ---------- API 상태 ----------
  const checkApi = useCallback(async () => {
    setApi((a) => ({ ...a, checked: false }));
    try {
      const j = await (await fetch("/api/status?check=1", { cache: "no-store" })).json();
      setApi({ checked: true, mock: !!j.mock, model: j.model ?? null, ok: !!j.ok, illustration: !!j.illustration, message: j.message });
    } catch {
      setApi({ checked: true, mock: false, model: null, ok: false, illustration: false, message: "서버에 연결하지 못했습니다." });
    }
  }, []);
  useEffect(() => {
    checkApi();
  }, [checkApi]);

  // ---------- 이미지 ----------
  const setBusyKey = (k: string, v: boolean) =>
    setBusyMap((m) => {
      const n = { ...m };
      if (v) n[k] = true;
      else delete n[k];
      return n;
    });

  const patchImages = useCallback(
    (docId: string, fn: (imgs: ImageItem[]) => ImageItem[]) =>
      mutateDocs((ds) => ds.map((d) => (d.id === docId ? { ...d, images: fn(d.images ?? []), updatedAt: Date.now() } : d))),
    [mutateDocs],
  );

  /**
   * 글의 이미지를 한 라인(덱)의 템플릿으로 맞춘다.
   * deck 없음: 라인은 그대로 두고 아직 템플릿이 없는 이미지만 채운다 / null: 블로그 기본 라인 → 없으면 글에 맞는 라인을 자동으로 / 문자열: 그 라인("none"=기본 디자인)으로 모두 다시.
   * pin: 사용자가 직접 고른 슬라이드(그 이미지는 그대로 두고 나머지를 같은 라인으로).
   */
  const applyLine = useCallback(
    async (docId: string, deck?: string | null, pin?: { id: string; templateId: string }) => {
      const templates = await loadTemplates();
      if (!templates.length) return;
      const ids = new Set(templates.map((t) => t.id));
      const def = deckOf(settings.image.templateId);
      const active = def && templates.some((t) => t.deck === def) ? def : null; // 숨긴 덱이 기본값이면 쓰지 않는다
      const doc = docsRef.current.find((x) => x.id === docId);
      const kinds = doc ? classifyContent(doc.draft, doc.plan?.content_types) : [];
      const ages = doc ? audienceOf(doc.draft, doc.topic) : [];
      patchImages(docId, (imgs) => {
        // 운영자가 숨긴 템플릿을 쓰던 글은 쓸 수 있는 라인으로 다시 맞춘다(그대로 두면 조용히 기본 디자인으로 그려진다)
        const reset = deck !== undefined || hasHiddenTemplate(imgs, ids);
        const base = reset ? imgs.map((i) => ({ ...i, templateId: pin?.id === i.id ? pin.templateId : undefined })) : imgs;
        let d = !reset ? lineOf(imgs) : (deck ?? active);
        if (reset && !d) {
          // 글 목적(유형)에 맞는 라인을 자동으로. 고른 이유는 콘솔에 남긴다(내부 기록)
          const got = pickLine(base, templates, kinds, ages);
          if (got) console.info("[template-line]", docId, got.deck, got.reason, kinds.slice(0, 3), ages);
          d = got?.deck ?? null;
        }
        return d ? assignLine(base, templates, d) : imgs;
      });
    },
    [patchImages, settings.image.templateId],
  );

  /** 지정한 자리의 이미지 문구를 (다시) 만든다. 다른 이미지는 건드리지 않는다. */
  const requestCopy = useCallback(
    async (docId: string, targets: ImageTarget[], draftOverride?: Draft, meta?: { topic: string; contentType: string }, auto = false): Promise<string | null> => {
      const doc = docsRef.current.find((d) => d.id === docId);
      const draft = draftOverride ?? doc?.draft;
      if (!draft) return "문서를 찾을 수 없습니다.";
      targets.forEach((t) => setBusyKey(copyBusyKey(t), true));
      try {
        const r = await fetch("/api/images/copy", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            topic: meta?.topic ?? doc?.topic ?? "",
            contentType: meta?.contentType ?? doc?.contentType ?? "",
            draft,
            brand: settings.brand,
            tenant,
            targets,
            auto,
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return j.error || "이미지 문구를 만들지 못했습니다.";
        const got = j.items as { kind: ImageTarget["kind"]; sectionIndex: number | null; copy: ImageCopy }[];
        patchImages(docId, (imgs) => {
          const next = [...imgs];
          for (const g of got) {
            const i = next.findIndex((x) => targetKey(x) === targetKey(g));
            if (i >= 0) next[i] = { ...next[i], copy: g.copy, edits: dropTextEdits(next[i].edits), updatedAt: Date.now() };
            else next.push({ id: newId(), kind: g.kind, sectionIndex: g.sectionIndex, copy: g.copy, illustration: "none", updatedAt: Date.now() });
          }
          return next;
        });
        await applyLine(docId); // 새로 생긴 이미지도 글의 라인을 따른다
        return null;
      } catch {
        return "서버에 연결하지 못했습니다.";
      } finally {
        targets.forEach((t) => setBusyKey(copyBusyKey(t), false));
      }
    },
    [applyLine, patchImages, settings.brand, tenant],
  );

  const illustrate = useCallback(
    async (docId: string, itemId: string) => {
      const item = docsRef.current.find((d) => d.id === docId)?.images?.find((i) => i.id === itemId);
      if (!item) return;
      setBusyKey(`ill:${itemId}`, true);
      try {
        // 학원 사진이 있으면 AI 생성 대신 사진을 쓴다(이 글에서 아직 안 쓴 사진 우선)
        const ids = await listPhotoIds();
        if (ids.length) {
          const doc = docsRef.current.find((d) => d.id === docId);
          const used = (doc?.images ?? []).filter((x) => x.id !== itemId).map((x) => x.photoId ?? "");
          const pid = pickPhoto(ids, used)!;
          const url = await getPhoto(pid);
          if (url && (await idbSet(illustrationKey(itemId), url))) {
            patchImages(docId, (imgs) => imgs.map((x) => (x.id === itemId ? { ...x, illustration: "ready", photoId: pid, updatedAt: Date.now() } : x)));
            return;
          }
        }
        const r = await fetch("/api/images/illustration", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            scene: item.copy.scene || item.copy.title.join(" "),
            style: settings.image.illustrationStyle,
            note: settings.image.illustrationNote,
            composition: compositionFor(item.layout ?? autoLayout(item.kind, item.sectionIndex, settings.image, item.copy)),
            colors: [settings.image.primary, settings.image.accent].filter((c) => /^#[0-9a-fA-F]{6}$/.test(c)),
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.dataUrl) return notify(j.error || "일러스트를 만들지 못했습니다.");
        if (!(await idbSet(illustrationKey(itemId), j.dataUrl))) return notify("일러스트를 저장하지 못했습니다.");
        patchImages(docId, (imgs) => imgs.map((x) => (x.id === itemId ? { ...x, illustration: "ready", photoId: undefined, updatedAt: Date.now() } : x)));
      } catch {
        notify("이미지 서버에 연결하지 못했습니다.");
      } finally {
        setBusyKey(`ill:${itemId}`, false);
      }
    },
    [notify, patchImages, settings.image],
  );

  const makeActions = (doc: DocRecord): ImageActions => ({
    design: settings.image,
    busy: busyMap,
    illustrationEnabled: api.illustration || hasPhotos,
    aiEnabled: true,
    regenerate: async (t) => {
      const cur = (doc.images ?? []).find((x) => targetKey(x) === targetKey(t));
      if (cur && isEdited(cur, doc.original) && !window.confirm("이 이미지에 직접 고친 문구가 있습니다. AI 문구를 새로 만들면 고친 문구가 바뀝니다(색·위치·크기 수정은 남습니다). 계속할까요?")) return;
      const err = await requestCopy(doc.id, [{ kind: t.kind, sectionIndex: t.sectionIndex }]);
      if (err) notify(err);
    },
    illustrate: (id) => illustrate(doc.id, id),
    update: (id, patch) => patchImages(doc.id, (imgs) => imgs.map((x) => (x.id === id ? { ...x, ...patch, updatedAt: Date.now() } : x))),
    setLine: (deck, pin) => applyLine(doc.id, deck, pin),
    remove: (id) => {
      const it = (doc.images ?? []).find((x) => x.id === id);
      patchImages(doc.id, (imgs) => imgs.filter((x) => x.id !== id));
      idbDel(illustrationKey(id));
      Object.entries(it?.edits ?? {}).forEach(([tid, e]) => Object.keys(e.layers ?? {}).forEach((z) => idbDel(layerPhotoKey(id, tid, Number(z)))));
    },
    upload: async (id, file) => {
      // 이미지 생성 API 를 부르지 않고 올린 사진을 그대로 쓴다
      const url = await shrinkFile(file, 1080).catch(() => null);
      if (!url || !(await idbSet(illustrationKey(id), url))) return notify("사진을 넣지 못했습니다. 다른 파일로 시도해 주세요.");
      patchImages(doc.id, (imgs) => imgs.map((x) => (x.id === id ? { ...x, illustration: "ready", photoId: undefined, assetId: undefined, updatedAt: Date.now() } : x)));
    },
    uploadLayer: async (id, tplId, z, file) => {
      const url = await shrinkFile(file, 1080).catch(() => null);
      if (!url || !(await idbSet(layerPhotoKey(id, tplId, z), url))) {
        notify("사진을 넣지 못했습니다. 다른 파일로 시도해 주세요.");
        return false;
      }
      return true;
    },
    removeIllustration: (id) => {
      patchImages(doc.id, (imgs) => imgs.map((x) => (x.id === id ? { ...x, illustration: "none", assetId: undefined, updatedAt: Date.now() } : x)));
      idbDel(illustrationKey(id));
    },
    useAsset: async (id, c) => {
      const url = await assetToDataUrl(c, settings.image.bg);
      if (!url || !(await idbSet(illustrationKey(id), url))) return notify("이미지를 불러오지 못했습니다. 다른 후보를 골라 주세요.");
      patchImages(doc.id, (imgs) => imgs.map((x) => (x.id === id ? { ...x, illustration: "ready", assetId: c.id, photoId: undefined, updatedAt: Date.now() } : x)));
    },
    download: async (item) => {
      try {
        saveBlob(await renderFile(doc.images ?? [], item, settings.image), imageFileName(doc.images ?? [], item));
      } catch {
        notify("이미지를 만들지 못했습니다.");
      }
    },
    open: (id) => setOpenImage(id),
  });

  /** 이미 생성된 본문과 image_tags 로 이미지 자리·문구·에셋을 정한다. 확실한 자리만 자동으로 넣고 나머지는 후보로 남긴다. */
  async function placeImages(doc: DocRecord, tags: SlotTags[]): Promise<string | null> {
    const res = await fetch("/api/assets").catch(() => null);
    const assets: Asset[] = res?.ok ? ((await res.json()).assets ?? []) : [];
    const plan = planImages(doc.draft, tags, doc.contentType, assets, billing?.usage?.features?.includes("extra_images") ? EXTRA_SECTION_IMAGES : MAX_SECTION_IMAGES);
    const items: ImageItem[] = await Promise.all(
      plan.map(async (p) => {
        const id = newId();
        const url = p.auto ? await assetToDataUrl(p.auto, settings.image.bg) : null;
        const ok = !!url && (await idbSet(illustrationKey(id), url));
        return {
          id,
          kind: p.target.kind,
          sectionIndex: p.target.sectionIndex,
          copy: p.copy,
          illustration: ok ? "ready" : "none",
          assetId: ok ? p.auto!.id : undefined,
          assetCandidates: p.candidates,
          updatedAt: Date.now(),
        };
      }),
    );
    patchImages(doc.id, () => items);
    return null;
  }

  // ---------- 생성 ----------
  /** 결과: "ok" | "quota"(한도 소진) | 실패 문구. batch 면 다 만든 뒤 편집 화면으로 가지 않는다(월간 계획 일괄 생성). */
  async function generate(resume: boolean, override?: Partial<Form>, opts?: { planId?: string; batch?: boolean }): Promise<string> {
    if (busy && !opts?.batch) return "이미 만드는 중입니다."; // 생성 중 다시 눌러도 중복 생성·차감하지 않는다
    setBusy(true);
    setGenError(null);
    if (!resume) {
      cache.current = {};
      setStages(IDLE);
    }
    const input = { ...form, ...override, topic: (override?.topic ?? form.topic).trim() };
    let failedMsg: string | null = null;
    let created: DocRecord | null = null;
    let imageTags: SlotTags[] | null = null; // 기획안 경로: 본문과 함께 나온 이미지 태그(있으면 문구·그림을 LLM 없이 배치)

    try {
      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: input.topic,
          contentType: input.contentType,
          memo: input.memo.trim() || undefined,
          regionIndex: input.regionIndex,
          brand: settings.brand,
          tenant,
          // 로컬 모드용(로그인 시 서버가 DB에서 직접 읽음): 발행 완료한 최근 글
          recent: docs
            .filter((d) => d.status === "published_confirmed" && !d.mock)
            .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
            .slice(0, MAX_RECENT)
            .map((d) => postExcerpt(d.draft))
            .filter(Boolean),
          resume: resume ? cache.current : undefined,
          planId: opts?.planId ?? planRef.current ?? undefined,
        }),
      });
      if (res.status === 402) {
        setBusy(false);
        if (!opts?.batch) setQuotaHit(true);
        loadUsage();
        return "quota";
      }
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "요청을 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.");
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "stage") {
            setStages((s) => ({ ...s, [ev.stage]: ev.status }));
            if (ev.status === "done" && ev.stage === "analysis") cache.current = { ...cache.current, analysis: ev.data };
            if (ev.status === "done" && ev.stage === "plan") cache.current = { ...cache.current, plan: ev.data };
          }
          if (ev.type === "result") {
            const now = Date.now();
            imageTags = ev.extras?.image_tags ?? null;
            created = {
              id: ev.projectId ?? newId(),
              title: ev.draft.title,
              topic: input.topic,
              contentType: input.contentType,
              mock: !!ev.mock,
              plan: ev.plan,
              regionIndex: ev.regionIndex,
              draft: ev.draft,
              images: [],
              createdAt: now,
              updatedAt: now,
            };
            const doc = created;
            if (cloud && ev.projectId) persisted.current.set(doc.id, doc); // 서버가 이미 저장함
            mutateDocs((d) => [doc, ...d]);
          }
          if (ev.type === "error") {
            setStages((s) => ({ ...s, [ev.stage]: "error" }));
            failedMsg = ev.message;
          }
        }
      }
      if (!created && !failedMsg) failedMsg = "생성 결과를 받지 못했습니다. 다시 시도해 주세요.";
      if (created) {
        planRef.current = null; // 기획안은 한 번만 쓴다
        setPicked(null);
      }
    } catch (e) {
      failedMsg = e instanceof Error ? e.message : "서버에 연결하지 못했습니다.";
    }

    let doc = created as DocRecord | null;
    if (doc && cloud && !persisted.current.has(doc.id)) {
      // 서버 저장이 실패했으면 한 번 더 저장을 시도한다(실패해도 글은 화면에 남는다)
      const local = doc;
      const r = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ docs: [{ ...local, id: undefined, title: local.draft.title, regionIndex: local.regionIndex ?? null }] }),
      }).catch(() => null);
      const j = await r?.json().catch(() => ({}));
      const saved: DocRecord | undefined = j?.docs?.[0];
      if (r?.ok && saved) {
        persisted.current.set(saved.id, saved);
        setDocs((ds) => ds.map((x) => (x.id === local.id ? saved : x)));
        doc = saved;
      } else notify("글을 서버에 저장하지 못했습니다. 화면을 닫기 전에 다시 시도해 주세요.");
    }
    if (doc) {
      // 이미지 문구는 글이 저장된 뒤 만든다. 실패해도 글은 그대로 남는다.
      if (input.images) {
        setStages((s) => ({ ...s, images: "running" }));
        // 기획안 경로는 이미 생성된 본문·이미지 태그로 문구와 에셋을 배치한다(추가 LLM 호출 없음).
        // 그 밖에는 기존대로 썸네일 + 글 성격에 맞게 고른 소주제 이미지(합계 2~5장) 문구를 만든다.
        const err = imageTags
          ? await placeImages(doc, imageTags)
          : await requestCopy(doc.id, allTargets(doc.draft), doc.draft, { topic: doc.topic, contentType: doc.contentType }, true);
        if (!err) await applyLine(doc.id, null); // 글에 맞는 템플릿 라인을 자동으로 고른다
        setStages((s) => ({ ...s, images: err ? "error" : "done" }));
        if (err) notify(`글은 저장되었습니다. 이미지는 편집 화면에서 다시 만들어 주세요. (${err})`);
      }
      // AI 최초 생성본(본문 + 이미지)을 편집본과 따로 남긴다. 이후 편집이 덮어쓰지 않는다.
      const createdId = doc.id;
      mutateDocs((ds) => ds.map((d) => (d.id === createdId && !d.original ? { ...d, original: { draft: d.draft, images: d.images ?? [], at: Date.now() } } : d)));
      setBusy(false);
      if (cloud) loadUsage();
      setForm((f) => ({ ...f, topic: "" }));
      cache.current = {};
      setStages(IDLE);
      if (opts?.batch) return "ok";
      celebrate();
      go({ name: "edit", id: doc.id });
      return "ok";
    } else {
      setBusy(false);
      if (failedMsg) {
        if (!opts?.batch) setGenError(failedMsg);
        if (cloud) loadUsage(); // 실패한 생성은 서버가 차감을 되돌린다
      }
      return failedMsg ?? "글을 만들지 못했습니다.";
    }
  }

  // 일러스트 API가 있으면 새로 만든 이미지에 일러스트를 차례로 붙인다(백그라운드)
  const autoIllustrated = useRef(new Set<string>());
  useEffect(() => {
    if (!api.illustration && !hasPhotos) return;
    for (const d of docs) {
      for (const it of d.images ?? []) {
        // 내용 정리 카드는 사진을 쓰지 않으므로 그림을 만들지 않는다(이미지 생성권 절약)
        // 에셋 후보가 있는 자리는 사용자가 고르게 두고 AI 그림을 자동으로 만들지 않는다
        if (it.illustration !== "none" || it.copy.visual === "card" || it.assetCandidates?.length || autoIllustrated.current.has(it.id) || Date.now() - d.createdAt > 10 * 60_000) continue;
        autoIllustrated.current.add(it.id);
        illustrate(d.id, it.id);
      }
    }
  }, [docs, api.illustration, hasPhotos, illustrate]);

  // ---------- 편집 ----------
  const onDraftChange = useCallback(
    (id: string, draft: Draft) =>
      mutateDocs((ds) => ds.map((d) => (d.id === id ? { ...d, draft, title: draft.title, updatedAt: Date.now() } : d))),
    [mutateDocs],
  );

  const onRestore = useCallback(
    (id: string, draft: Draft, images: ImageItem[]) =>
      mutateDocs((ds) => ds.map((d) => (d.id === id ? { ...d, draft, images, title: draft.title, updatedAt: Date.now() } : d))),
    [mutateDocs],
  );

  const doc = "id" in route ? docs.find((d) => d.id === route.id) : undefined;

  // 글을 열 때 한 번: 숨긴 템플릿을 쓰던 이미지가 있으면 라인을 다시 고른다(멀쩡한 글은 건드리지 않는다)
  const relined = useRef(new Set<string>());
  useEffect(() => {
    if (!doc?.images?.length || relined.current.has(doc.id)) return;
    relined.current.add(doc.id);
    const { id, images } = doc;
    loadTemplates().then((ts) => {
      if (ts.length && hasHiddenTemplate(images, new Set(ts.map((t) => t.id)))) applyLine(id);
    });
  }, [doc, applyLine]);
  const derived = useMemo(() => (doc ? derive(doc, settings, tenant?.prohibited ?? [], tenant ? displayName(tenant) : "") : null), [doc, settings, tenant]);

  // ---------- 학원(테넌트) ----------
  const vertical = verticalOf(tenant?.academyType ?? "기타 교육기관");
  useEffect(() => {
    if (!vertical.contentTypes.includes(form.contentType)) setForm((f) => ({ ...f, contentType: vertical.contentTypes[0] }));
  }, [vertical, form.contentType]);
  const needsOnboarding = ready && !tenant?.onboardedAt;

  async function completeOnboarding(t: TenantProfile, phone: string) {
    // 학원 추가는 지금 학원의 설정을 물려받지 않고 기본값에서 시작한다
    const base = adding ? DEFAULT_SETTINGS : settings;
    const name = displayName(t);
    const oldName = tenant && !adding ? displayName(tenant) : "";
    const b = base.brand;
    // 비어 있거나 예전 학원명으로 자동 생성된 값만 새 학원명으로 채운다(사용자가 직접 바꾼 값은 유지)
    const auto = (cur: string, make: (n: string) => string) => (!cur || (oldName && cur === make(oldName)) ? make(name) : cur);
    const nextSettings: Settings = {
      ...base,
      brand: {
        ...b,
        name,
        author: auto(b.author, (n) => n),
        // {학원명} 템플릿: 학원 이름이 바뀌어도 출력할 때 현재 이름으로 채워진다
        greeting: auto(b.greeting, (n) => `안녕하세요! ${n}입니다.`) === `안녕하세요! ${name}입니다.` ? AUTO_GREETING : b.greeting,
        closingHeading: auto(b.closingHeading, (n) => `${n} 상담 안내`) === `${name} 상담 안내` ? AUTO_CLOSING : b.closingHeading,
        placePhone: phone,
      },
      image: {
        ...base.image,
        label: auto(base.image.label, (n) => n),
        // 썸네일 상단 상담 문구는 비어 있을 때만 대표 전화로 채운다(직접 쓴 문구는 유지)
        contact: base.image.contact || (phone ? `무료상담 ${phone}` : ""),
      },
    };
    if (cloud) {
      const r = await fetch("/api/tenant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenant: t, settings: nextSettings, create: adding }),
      }).catch(() => null);
      const j = await r?.json().catch(() => ({}));
      if (!r?.ok) {
        notify(j?.error || "학원 정보를 저장하지 못했습니다.");
        return;
      }
      // 새 학원이 선택된 상태로 처음부터 다시 불러온다(글·설정·사용량이 학원마다 다름)
      if (adding) return void (window.location.href = "/");
      setSettings(nextSettings);
      if (!cloud.tenantId) {
        setCloud({ ...cloud, tenantId: j.tenantId });
        await Promise.all([loadCloudDocs(j.tenantId), loadUsage()]);
      }
    } else {
      if (!localTenantRepository.save(t)) return notify("학원 정보를 저장하지 못했습니다. 브라우저 저장공간을 확인해 주세요.");
      updateSettings(nextSettings);
    }
    const first = !tenant?.onboardedAt;
    setTenant(t);
    // 처음 등록한 클라우드 계정은 요금제 선택(무료 체험)으로, 그 외에는 글쓰기로
    if (first && cloud) {
      notify("학원 정보를 등록했습니다. 요금제를 고르고 7일 무료 체험을 시작하세요.");
      return go({ name: "billing" });
    }
    notify(first ? "학원 정보를 등록했습니다. 첫 글을 만들어 보세요." : "학원 정보를 저장했습니다");
    go({ name: first ? "compose" : "home" });
  }

  async function switchTenant(id: string) {
    if (id === cloud?.tenantId) return;
    if (dirty.current || save.state === "saving") return notify("저장 중입니다. 잠시 뒤 다시 눌러 주세요.");
    const r = await fetch("/api/tenant/select", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tenantId: id }) }).catch(() => null);
    if (!r?.ok) return notify("학원을 바꾸지 못했습니다.");
    window.location.href = "/";
  }

  const track = useCallback((type: string, plan?: string, kind?: string) => {
    fetch("/api/events", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, plan, kind }) }).catch(() => undefined);
  }, []);

  /** 사용자가 직접 확인한 발행 표시(네이버 공식 연동이 아니므로 자동 판정하지 않음) */
  async function confirmPublished(id: string, on: boolean) {
    const status = on ? "published_confirmed" : "draft";
    if (cloud) {
      const r = await fetch(`/api/projects/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      }).catch(() => null);
      if (!r?.ok) return notify("발행 표시를 저장하지 못했습니다.");
      const { doc: saved } = await r.json();
      persisted.current.set(id, saved);
      setDocs((ds) => ds.map((d) => (d.id === id ? saved : d)));
    } else {
      mutateDocs((ds) => ds.map((d) => (d.id === id ? { ...d, status, publishedAt: on ? Date.now() : null } : d)));
    }
    notify(on ? "발행 완료로 표시했습니다" : "발행 표시를 취소했습니다");
  }

  async function deleteDoc(id: string) {
    if (cloud) {
      const r = await fetch(`/api/projects/${id}`, { method: "DELETE" }).catch(() => null);
      if (!r?.ok) return notify("삭제하지 못했습니다.");
      persisted.current.delete(id);
    }
    const d = docs.find((x) => x.id === id);
    d?.images?.forEach((i) => idbDel(illustrationKey(i.id)));
    mutateDocs((ds) => ds.filter((x) => x.id !== id));
    notify("삭제했습니다");
  }

  // ---------- 렌더 ----------
  let view: React.ReactNode;
  if (!ready) {
    // 계정·학원 정보를 불러오는 동안 화면 자리를 먼저 보여 준다
    view = (
      <div className="flex min-h-0 flex-1 flex-col" aria-busy="true" aria-label="불러오는 중">
        <div className="flex h-14 items-center border-b border-line px-5 md:px-8">
          <div className="skeleton h-5 w-40" />
        </div>
        <div className="mx-auto w-full max-w-[720px] space-y-4 px-5 py-10 md:px-8">
          <div className="skeleton h-7 w-48" />
          <div className="skeleton h-12 w-full" />
          <div className="skeleton h-4 w-2/3" />
        </div>
      </div>
    );
  } else if (needsConsent && cloud) {
    view = <ConsentGate onDone={() => setNeedsConsent(false)} />;
  } else if (adding && cloud) {
    view = (
      <OnboardingView
        key="add"
        initial={EMPTY_TENANT}
        phone=""
        editing={false}
        adding
        onComplete={completeOnboarding}
        onCancel={() => setAdding(false)}
        notify={notify}
      />
    );
  } else if (needsOnboarding || route.name === "onboarding") {
    view = (
      <OnboardingView
        key={tenant?.onboardedAt ?? "new"}
        initial={tenant ?? (localSeed ? { ...localSeed, onboardedAt: null } : { ...EMPTY_TENANT, name: settings.brand.name })}
        phone={settings.brand.placePhone}
        editing={!!tenant?.onboardedAt}
        onComplete={completeOnboarding}
        onCancel={() => go({ name: "settings" })}
        notify={notify}
      />
    );
  } else if (route.name === "compose" && cloud && !busy && (quotaHit || (billing && contentLeft(billing.usage) === 0))) {
    view = <Paywall usage={billing?.usage ?? null} onGo={() => go({ name: "billing" })} onSeen={() => track("pricing_viewed")} />;
  } else if (route.name === "home" || (route.name === "billing" && !cloud)) {
    view = <HomeView docs={docs} usage={billing?.usage ?? null} cloud={!!cloud} tenantName={tenant?.onboardedAt ? displayName(tenant) : ""} go={go} />;
  } else if (route.name === "billing" && cloud) {
    view = <BillingView notify={notify} onChanged={loadUsage} />;
  } else if (route.name === "compose") {
    const u = billing?.usage;
    const left = contentLeft(u ?? null);
    view = (
      <ComposeView
        usageLabel={
          cloud && u?.plan
            ? u.plan.isTrial
              ? `무료 체험 · 이번 기간 ${left === Infinity ? "무제한" : `${left}편 남음`}`
              : u.content.limit === null
                ? `${u.plan.name} 이용 중`
                : `${u.plan.name} · 이번 기간 ${left}편 남음`
            : undefined
        }
        form={form}
        setForm={(f) => {
          if (f.topic !== form.topic) planRef.current = null; // 주제를 직접 바꾸면 기획안 없이 기존 방식으로 쓴다
          setForm(f);
        }}
        brand={settings.brand}
        contentTypes={vertical.contentTypes}
        topicPlaceholder={`예) ${vertical.exampleTopics[0]}`}
        exampleTopics={vertical.exampleTopics}
        busy={busy}
        stages={stages}
        error={genError}
        canResume={!!(cache.current.analysis || cache.current.plan)}
        recent={docs.slice(0, 5)}
        onGenerate={generate}
        onOpen={(id) => go({ name: "edit", id })}
        notify={notify}
        recommend={
          cloud?.tenantId
            ? {
                picked,
                onPick: (r) => {
                  setPicked(r);
                  planRef.current = null;
                  setForm({ ...form, topic: r.title.slice(0, 200), contentType: vertical.contentTypes.includes(r.appContentType) ? r.appContentType : form.contentType });
                },
                onApproved: (planId, title) => {
                  planRef.current = planId;
                  const next = { topic: title.slice(0, 200) };
                  setForm({ ...form, ...next });
                  generate(false, next);
                },
              }
            : undefined
        }
      />
    );
  } else if (route.name === "list") {
    view = (
      <ListView
        docs={docs}
        onNew={() => go({ name: "compose" })}
        onOpen={(id) => go({ name: "edit", id })}
        onPublish={(id) => go({ name: "publish", id })}
        onDelete={deleteDoc}
      />
    );
  } else if (route.name === "settings") {
    view = (
      <SettingsView
        settings={settings}
        onChange={updateSettings}
        notify={notify}
        tenant={tenant}
        onEditTenant={() => go({ name: "onboarding" })}
      />
    );
  } else if (route.name === "students") {
    view = <StudentsView key={route.id ?? ""} id={route.id} enabled={!!cloud?.tenantId} notify={notify} />;
  } else if (route.name === "calendar") {
    view = (
      <CalendarView
        enabled={!!cloud?.tenantId}
        notify={notify}
        go={go}
        batch={{
          allowed: !!billing?.usage?.features?.includes("batch_generate"),
          left: contentLeft(billing?.usage ?? null),
          busy,
          run: (p: { id: string; title: string; contentType: string }) => generate(false, { topic: p.title.slice(0, 200), contentType: p.contentType || form.contentType, memo: "" }, { planId: p.id, batch: true }),
        }}
      />
    );
  } else if (route.name === "consults") {
    view = <ConsultsView enabled={!!cloud?.tenantId} notify={notify} />;
  } else if (!doc || !derived) {
    view = (
      <div className="m-auto text-center text-sub">
        <p>콘텐츠를 찾을 수 없습니다. 이 브라우저에 저장된 문서만 열 수 있습니다.</p>
        <button className="btn mt-4" onClick={() => go({ name: "list" })}>콘텐츠 목록으로</button>
      </div>
    );
  } else if (route.name === "edit") {
    view = (
      <EditorView
        key={doc.id}
        doc={doc}
        quality={derived.quality}
        settings={settings}
        tenant={tenant}
        save={save}
        aiEnabled={api.checked && api.ok && !doc.mock}
        imageActions={makeActions(doc)}
        openImage={openImage}
        onCloseImage={() => setOpenImage(null)}
        onChange={(d) => onDraftChange(doc.id, d)}
        onRestore={(draft, images) => onRestore(doc.id, draft, images)}
        onPublish={() => go({ name: "publish", id: doc.id })}
      />
    );
  } else {
    view = (
      <PublishView
        doc={doc}
        settings={settings}
        html={derived.html}
        plainText={derived.plainText}
        onBack={() => go({ name: "edit", id: doc.id })}
        onConfirmPublished={(on) => confirmPublished(doc.id, on)}
        onDone={() => go({ name: "compose" })}
        track={cloud ? (type, kind) => track(type, undefined, kind) : undefined}
        notify={notify}
      />
    );
  }

  return (
    <div className="flex h-dvh flex-col lg:flex-row">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4 lg:hidden">
        <button className="btn btn-sm" onClick={() => setMenu((m) => !m)} aria-label="메뉴" aria-expanded={menu}>
          <Menu size={16} />
        </button>
        <Logo />
        {!ready ? (
          <div className="skeleton ml-auto h-8 w-20" aria-hidden />
        ) : cloud ? (
          <form action="/auth/signout" method="post" className="ml-auto">
            <button className="btn btn-sm gap-1.5" aria-label="로그아웃">
              <LogOut size={14} /> 로그아웃
            </button>
          </form>
        ) : (
          <a className="btn btn-sm btn-primary ml-auto gap-1.5" href="/login">
            <LogIn size={14} /> 로그인
          </a>
        )}
      </div>
      <aside className={`${menu ? "block" : "hidden"} absolute inset-x-0 top-12 z-40 border-b border-line shadow-md lg:static lg:block lg:w-[220px] lg:shrink-0 lg:border-b-0 lg:border-r lg:shadow-none`}>
        <Sidebar
          route={route}
          count={docs.length}
          api={api}
          tenantName={tenant?.onboardedAt ? displayName(tenant) : ""}
          locked={needsOnboarding}
          ready={ready}
          email={cloud?.email ?? null}
          tenants={cloud ? tenants : []}
          currentTenantId={cloud?.tenantId ?? null}
          onSwitchTenant={switchTenant}
          onAddTenant={() => {
            setAdding(true);
            setMenu(false);
          }}
          onNavigate={(r) => {
            setAdding(false);
            go(r);
          }}
          onRecheck={checkApi}
        />
      </aside>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {localImport.length > 0 && !needsOnboarding && route.name !== "onboarding" && (
          <div className="flex flex-wrap items-center gap-3 border-b border-line bg-bg2 px-5 py-2 text-[14px] md:px-8">
            <span className="flex-1">이 브라우저에 로그인 전에 만든 글 {localImport.length}개가 있습니다.</span>
            <button className="btn btn-sm" onClick={importLocal}>내 학원으로 가져오기</button>
            <button
              className="btn btn-sm btn-ghost"
              onClick={() => {
                if (cloud?.tenantId) localStorage.setItem(`ebs:imported:${cloud.tenantId}`, "1");
                setLocalImport([]);
              }}
            >
              가져오지 않기
            </button>
          </div>
        )}
        {notice && (
          <div role="status" className={`border-b px-5 py-2 text-[14px] md:px-8 ${notice.warn ? "border-warn/30 bg-warn/10 text-ink" : "border-line bg-bg2"}`}>
            {notice.text}
          </div>
        )}
        {view}
      </main>

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 z-[60] max-w-[90vw] -translate-x-1/2 rounded-full bg-ink px-5 py-2.5 text-[14px] text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
