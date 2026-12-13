import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Vercel Cron 호출 확인: Authorization: Bearer CRON_SECRET(16자 이상) */
export function cronAuthorized(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const got = req.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  return secret.length >= 16 && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
