/**
 * POST /api/auth/login
 *   JSON {"username","password","next"?}   → 200 {ok, user, redirect} + Set-Cookie · ผิด → 401 {ok:false, error}
 *   form (urlencoded / multipart)          → 303 ไป redirect · ผิด → 303 /login?error=1
 */
import { NextResponse } from "next/server";
import { LOGIN_ERROR_TEXT, LOGIN_PATH, authenticate, safeNext, setSessionCookie } from "@/lib/auth";

export const dynamic = "force-dynamic";

async function readBody(req: Request): Promise<{ form: boolean; data: Record<string, unknown> }> {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/x-www-form-urlencoded") || ct.includes("multipart/form-data")) {
    const fd = await req.formData();
    return { form: true, data: Object.fromEntries([...fd.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""])) };
  }
  try {
    const j = await req.json();
    return { form: false, data: j && typeof j === "object" ? (j as Record<string, unknown>) : {} };
  } catch {
    return { form: false, data: {} };
  }
}

export async function POST(req: Request) {
  const { form, data } = await readBody(req);
  const username = typeof data.username === "string" ? data.username : "";
  const password = typeof data.password === "string" ? data.password : "";

  let user;
  try {
    user = await authenticate(username, password);
  } catch (err) {
    console.error("[auth] login error:", (err as Error).message);
    return NextResponse.json({ ok: false, error: "ระบบขัดข้อง ลองใหม่อีกครั้ง" }, { status: 500 });
  }

  if (!user) {
    if (form) return new NextResponse(null, { status: 303, headers: { Location: `${LOGIN_PATH}?error=1` } });
    return NextResponse.json({ ok: false, error: LOGIN_ERROR_TEXT }, { status: 401 });
  }

  const redirect = safeNext(user.role, data.next);
  const res = form
    ? new NextResponse(null, { status: 303, headers: { Location: redirect } })
    : NextResponse.json({
        ok: true,
        user: { username: user.username, role: user.role, unit: user.unit },
        redirect,
      });
  return setSessionCookie(res, user);
}
