import { z } from "zod";
import { normalizeCode, summarize } from "@/lib/examAnalysis";
import { runExamAnalysis } from "@/lib/examRun";
import { EXAM_BUCKET, EXAM_TYPES, MIME, ownMaterial } from "@/lib/examStore";
import { MODEL, toUserMessage, withLlmCalls } from "@/lib/llm";
import { allow, HOUR, tooMany } from "@/lib/rateLimit";
import { getSession, NO_TENANT_YET, SUPABASE_ENABLED, supabaseAdmin, UNAUTHORIZED, type TenantSession } from "@/lib/supabase/server";
import { saveLlmCalls } from "@/lib/usage";
import { requireFeature } from "@/lib/entitlements";

export const runtime = "nodejs";
export const maxDuration = 300;
const ANALYSIS_VERSION = "exam-v1";

/** 시험지 분석(LLM 1회). 결과는 '확인 전(PARTIAL)'으로 저장하고, 학원이 확인하면 VERIFIED 가 된다. */
export async function POST(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!SUPABASE_ENABLED) return Response.json({ error: "DB가 연결되지 않았습니다." }, { status: 400 });
  const s0 = await getSession();
  if (!s0) return UNAUTHORIZED();
  if (!s0.tenantId) return NO_TENANT_YET();
  if (s0.role === "editor") return Response.json({ error: "학원 관리자만 분석할 수 있습니다." }, { status: 403 });
  const s = s0 as TenantSession & { tenantId: string };
  const gate = await requireFeature(s, "brand_curriculum");
  if (gate) return gate;
  const id = z.string().uuid().safeParse((await params).id);
  const m = id.success ? await ownMaterial(s, id.data) : null;
  if (!m || !m.storage_path) return Response.json({ error: "시험 자료를 찾지 못했습니다." }, { status: 404 });
  if (!(await allow(`exam-analyze:${s.user.id}`, 10, HOUR))) return tooMany("분석 요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.");

  const admin = supabaseAdmin();
  const dl = await admin.storage.from(EXAM_BUCKET).download(m.storage_path);
  if (dl.error) return Response.json({ error: "시험지 파일을 열지 못했습니다." }, { status: 500 });
  const mime = MIME[m.storage_path.split(".").pop()!.toLowerCase()];

  // 이 학년의 성취기준(문항과 연결용)만 넘긴다
  const level = m.schools?.school_type ?? "middle";
  const { data: subs } = await s.db
    .from("curriculum_subjects")
    .select("course_name, grade_from, grade_to, curriculum_versions!inner(status), curriculum_units(achievement_standards(id, standard_code, original_text))")
    .eq("subject_name", "영어")
    .eq("school_level", level)
    .eq("curriculum_versions.status", "active");
  // 고등은 학년에 과목이 여러 개 → 내신 시험이 주로 나오는 공통영어(고1)·영어Ⅰ·영어Ⅱ·영어 독해와 작문(고2·3)만 넘긴다
  // shortcut: 시험지에 과목을 적는 칸이 없어 기본 과목으로 고정, 진로·융합 선택 시험이 들어오면 과목 입력을 추가
  const HIGH_COURSES = m.grade === 1 ? ["공통영어1", "공통영어2"] : ["영어Ⅰ", "영어Ⅱ", "영어 독해와 작문"];
  const mine = (subs ?? []).filter((x) => m.grade >= x.grade_from && m.grade <= x.grade_to && (level !== "high" || HIGH_COURSES.includes(x.course_name ?? "")));
  const standards = mine.flatMap((sub) => (sub.curriculum_units as { achievement_standards: { id: string; standard_code: string; original_text: string }[] }[]).flatMap((u) => u.achievement_standards));

  const { data: run, error: re } = await admin.from("exam_analysis_runs").insert({ exam_material_id: m.id, model_name: MODEL, analysis_version: ANALYSIS_VERSION, status: "running" }).select("id").single();
  if (re) return Response.json({ error: "분석을 시작하지 못했습니다." }, { status: 500 });

  const call = await withLlmCalls(async () =>
    runExamAnalysis(Buffer.from(await dl.data.arrayBuffer()), mime, {
      school: m.schools?.name ?? "학교",
      grade: m.grade,
      exam: `${m.academic_year}학년도 ${m.semester ? `${m.semester}학기 ` : ""}${EXAM_TYPES[m.exam_type as keyof typeof EXAM_TYPES]}`,
      standards: standards.map((x) => ({ code: x.standard_code, text: x.original_text })),
    }),
  );
  await saveLlmCalls(call.calls, { tenantId: s.tenantId, userId: s.user.id });
  const out = call.result;
  if (!out || !out.is_exam || !out.questions.length) {
    await admin.from("exam_analysis_runs").update({ status: "failed" }).eq("id", run.id);
    if (call.error) console.error("[exam:analyze]", call.error);
    return Response.json({ error: call.error ? toUserMessage(call.error) : "영어 시험지로 읽히지 않았습니다. 파일을 확인해 주세요." }, { status: 422 });
  }

  const sum = summarize(out);
  const codeToId = new Map(standards.map((x) => [x.standard_code, x.id]));
  // 다시 분석하면 문항은 새 결과로 바꾼다(분석 실행 기록은 남긴다)
  await admin.from("exam_questions").delete().eq("exam_material_id", m.id);
  const seen = new Set<number>();
  const qs = out.questions.filter((q) => !seen.has(q.number) && seen.add(q.number));
  const [qi, ri] = await Promise.all([
    admin.from("exam_questions").insert(
      qs.map((q) => ({
        exam_material_id: m.id,
        question_number: q.number,
        answer_format: q.answer_format,
        categories: q.categories,
        difficulty: q.difficulty,
        grammar_tags: q.grammar_tags,
        vocabulary_tags: q.vocabulary_tags,
        reading_tags: q.reading_tags,
        related_standard_id: codeToId.get(normalizeCode(q.related_standard_code) ?? "") ?? null,
        evidence: "observed", // 형식·영역은 시험지에서 읽음. 난이도는 결과의 difficulty_distribution 에 inferred 로 표시
        analysis_status: "ai_tagged",
      })),
    ),
    admin
      .from("exam_analysis_results")
      .insert({
        exam_analysis_run_id: run.id,
        total_question_count: sum.total_question_count,
        multiple_choice_ratio: sum.multiple_choice_ratio,
        written_question_ratio: sum.written_question_ratio,
        grammar_ratio: sum.grammar_ratio,
        vocabulary_ratio: sum.vocabulary_ratio,
        reading_ratio: sum.reading_ratio,
        difficulty_distribution: { ...sum.difficulty_distribution, top_grammar: sum.top_grammar },
        textbook_units: out.textbook_units,
        recurring_patterns: out.recurring_patterns,
        analysis_summary: out.summary,
        evidence_status: "PARTIAL",
      })
      .select("id")
      .single(),
  ]);
  if (qi.error || ri.error) {
    console.error("[exam:save]", qi.error?.message ?? ri.error?.message);
    await admin.from("exam_analysis_runs").update({ status: "failed" }).eq("id", run.id);
    return Response.json({ error: "분석 결과를 저장하지 못했습니다." }, { status: 500 });
  }
  await admin.from("exam_analysis_runs").update({ status: "done" }).eq("id", run.id);
  return Response.json({ ok: true, resultId: ri.data.id, summary: sum, patterns: out.recurring_patterns, questions: qs.length });
}
