// 5가지 대표 글을 실제 Claude API 로 만들어 문단 품질과 글 목적 → 템플릿 라인 매칭을 확인한다. DB 는 읽지도 쓰지도 않는다.
// 템플릿은 LINE_META 의 덱 이름으로 같은 모양의 가짜 슬라이드를 만들어 쓴다(유형 매칭만 본다. 실제 글자 자리 맞춤은 앱에서).
// 실행(비용 발생): set -a; . ./.env.local; set +a; LIVE=1 npx vitest run tests/live/contentMatch.live.test.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assemble } from "@/lib/assemble";
import { classifyContent, lengthTarget } from "@/lib/contentKind";
import { tidyDraft } from "@/lib/humanize";
import { withLlmCalls } from "@/lib/llm";
import { runBrief, runDraft, runPolish } from "@/lib/pipeline";
import type { PromptCtx } from "@/lib/prompts";
import { verticalOf } from "@/lib/prompt/verticals";
import { checkQuality } from "@/lib/quality";
import { bodyCharCount, renderPlainText } from "@/lib/render";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { EMPTY_TENANT } from "@/lib/tenant";
import { pickLine, type CardTemplate, type TplLayer } from "@/lib/templateRender";
import { LINE_META } from "@/config/templateMeta";

const OUT = process.env.OUT_DIR ?? "/tmp/content-match";

// 네이버식 짧은 줄바꿈이 든 기존 글 발췌: 이 습관이 본문 문단 안으로 새지 않는지 본다
const excerpt = `안녕하세요 뚝딱영어입니다\n\n요즘 아이들\n단어 외우기\n많이 힘들어하죠?\n\n오늘은 저희 반에서\n실제로 하는\n단어 복습 순서를\n알려 드릴게요`;
const ctx: PromptCtx = {
  tenant: { ...EMPTY_TENANT, name: "(가상) 뚝딱영어", academyType: "영어학원", academyTypes: ["영어학원"], grades: ["초등", "중등"], location: "서울 성동구", styleExcerpts: [excerpt] },
  brand: DEFAULT_SETTINGS.brand,
  recent: [],
};

const CASES = [
  { id: "1-초등학습법", want: "학습 정보", topic: "초등 고학년 영어 단어 외우는 습관 만들기", contentType: "학습 습관/학부모 가이드" },
  { id: "2-중등시험분석", want: "시험 분석", topic: "중2 영어 2학기 기말고사 대비｜서술형 문항에서 감점되는 지점", contentType: "내신 대비" },
  {
    id: "3-커리큘럼",
    want: "커리큘럼 소개",
    topic: "중등부 영어 정규반 수업 구성 소개",
    contentType: "학원 소식",
    memo: "중등부 정규반은 주 2회(화·목 오후 7시~9시). 1단계 문법 기초 → 2단계 독해 적용 → 3단계 서술형 쓰기 순서로 진행하고, 매 수업 시작 10분은 단어 테스트를 본다.",
  },
  { id: "4-학부모정보", want: "학부모 안내", topic: "중학교 입학 전 영어, 학부모가 미리 확인할 것", contentType: "학습 습관/학부모 가이드" },
  {
    id: "5-모집안내",
    want: "모집 홍보",
    topic: "겨울방학 중등 영어 특강 수강생 모집",
    contentType: "학원 소식",
    memo: "대상: 예비 중1~중2. 기간: 1월 5일~2월 13일, 주 3회(월·수·금) 오후 4시~6시. 장소: 학원 2층 세미나실. 반별 정원 8명. 신청: 전화 또는 네이버 톡톡.",
  },
  {
    id: "6-휴원공지",
    want: "학부모 안내",
    topic: "설 연휴 휴원 및 보강 일정 안내",
    contentType: "학원 소식",
    memo: "2월 16일(월)~18일(수) 휴원. 보강은 2월 21일(토) 오전 10시~12시, 반별 시간은 문자로 따로 안내. 휴원 기간 숙제는 단어장 Day 12~14.",
  },
];

// 메타데이터가 있는 덱마다 같은 모양(표지 + 본문 2칸 + 본문 4칸)의 슬라이드
const layer = (z: number, role: "title" | "body", idx: number): TplLayer => ({ z, type: "text", box: { x: 0, y: 0, w: 900, h: 200 }, px: 40, color: "#000", bold: false, align: "left", role, idx });
const slide = (deck: string, n: number, bodies: number): CardTemplate => ({
  id: `${deck}/0${n}`, deck, slide_no: n, text_count: bodies + 1, preview_url: null,
  layers: [layer(1, "title", 0), ...Array.from({ length: bodies }, (_, i) => layer(10 + i, "body", i))],
});
const TEMPLATES = Object.keys(LINE_META).flatMap((d) => [slide(d, 1, 0), slide(d, 2, 2), slide(d, 3, 4)]);

const sentences = (p: string) => p.split(/(?<=[.?!])\s+/).filter(Boolean).length;

describe.skipIf(!process.env.LIVE)("5가지 글 실측", () => {
  it("문단 품질과 템플릿 라인", { timeout: 900_000 }, async () => {
    mkdirSync(OUT, { recursive: true });
    const v = verticalOf("영어학원");
    const rows = await Promise.all(
      CASES.map(async (c) => {
        const input = { topic: c.topic, contentType: c.contentType, memo: c.memo, ctx };
        const run = await withLlmCalls(async () => {
          const { analysis, plan } = await runBrief(input, v.factSensitiveTypes.includes(c.contentType));
          const written = await runDraft(input, analysis, plan);
          const rawBreaks = [...written.introduction, ...written.sections.flatMap((s) => s.paragraphs), ...written.conclusion].filter((p) => p.includes("\n")).length;
          const polished = await runPolish(input, written).catch(() => tidyDraft(written));
          return { plan, rawBreaks, draft: assemble(polished, c.topic, null, ctx.brand).draft };
        });
        if (run.error) throw run.error;
        const { plan, rawBreaks, draft } = run.result!;
        const kinds = classifyContent(draft, plan.content_types);
        const items = [
          { id: `${c.id}-t`, kind: "thumbnail" as const, sectionIndex: null, copy: copyOf(draft.title, []) },
          ...draft.sections.slice(0, 3).map((s, i) => ({ id: `${c.id}-${i}`, kind: "section" as const, sectionIndex: i, copy: copyOf(s.heading, s.bullets ?? []) })),
        ];
        const line = pickLine(items, TEMPLATES, kinds);
        const paras = [...draft.introduction, ...draft.sections.flatMap((s) => s.paragraphs), ...draft.conclusion];
        const sc = paras.map(sentences);
        const quality = checkQuality(draft, ctx.brand, [], plan.content_types);
        const target = lengthTarget(plan.content_types);
        writeFileSync(`${OUT}/${c.id}.txt`, `${renderPlainText(draft, DEFAULT_SETTINGS)}\n\n---\nLLM 유형: ${JSON.stringify(plan.content_types)}\n분류: ${JSON.stringify(kinds.slice(0, 3))}\n라인: ${line?.deck} (${line?.reason})\n`);
        return {
          id: c.id,
          want: c.want,
          llm: (plan.content_types ?? []).join("/"),
          top: kinds[0]?.kind,
          line: line?.deck,
          rawBreaks,
          leftBreaks: paras.filter((p) => p.includes("\n")).length,
          chars: bodyCharCount(draft),
          target: `${target.min}~${target.max}`,
          paras: paras.length,
          sentAvg: Number((sc.reduce((a, b) => a + b, 0) / sc.length).toFixed(1)),
          sentMax: Math.max(...sc),
          oneSent: sc.filter((n) => n === 1).length,
          issues: quality.issues.map((i) => i.code).join(","),
          usd: Number(run.calls.reduce((a, x) => a + x.costUsd, 0).toFixed(3)),
        };
      }),
    );
    console.table(rows);
    for (const r of rows) expect(r.leftBreaks).toBe(0);
  });
});

function copyOf(title: string, bullets: string[]) {
  return { eyebrow: "", title: [title.slice(0, 20)], highlight: 0, sub: "", points: bullets.slice(0, 4), items: [], visual: "card" as const, scene: "" };
}
