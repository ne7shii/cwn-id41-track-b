/**
 * POST /api/auth/logout → 200 {ok:true} + ลบคุกกี้ (คำขอจากฟอร์ม → 303 /login)
 * GET  /api/auth/logout → 303 /login + ลบคุกกี้ (ใช้เป็นลิงก์ได้)
 */
import { NextResponse } from "next/server";
import { LOGIN_PATH, clearSessionCookie } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const ct = req.headers.get("content-type") || "";
  const form = ct.includes("application/x-www-form-urlencoded") || ct.includes("multipart/form-data");
  const res = form
    ? new NextResponse(null, { status: 303, headers: { Location: LOGIN_PATH } })
    : NextResponse.json({ ok: true });
  return clearSessionCookie(res);
}

export async function GET(req: Request) {
  return clearSessionCookie(new NextResponse(null, { status: 303, headers: { Location: LOGIN_PATH } }));
}
