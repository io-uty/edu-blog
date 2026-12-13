import { requireAdmin } from "@/lib/adminAuth";
import { launchChecks } from "@/lib/launchCheck";

export const dynamic = "force-dynamic";

/** 운영자: 출시 준비 점검(환경변수는 있음/없음만, 값은 내려주지 않음) */
export async function GET(req: Request) {
  const a = await requireAdmin(req);
  if (!a.ok) return a.res;
  try {
    return Response.json({ checks: await launchChecks() });
  } catch (e) {
    console.error("[admin:launch]", e);
    return Response.json({ error: "점검하지 못했습니다." }, { status: 500 });
  }
}
