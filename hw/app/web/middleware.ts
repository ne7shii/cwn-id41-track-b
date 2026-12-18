/**
 * web/middleware.ts · ตรวจสิทธิ์ G12 ทุกคำขอ (ตารางสิทธิ์อยู่ใน lib/auth.ts → accessFor)
 *   ไม่ได้เข้าสู่ระบบ: หน้า → redirect /login?next=… · API → 401
 *   ไม่มีสิทธิ์     : หน้า → redirect /login?denied=1 · API → 403
 *   admin เห็นเฉพาะ /telemetry (+ /api/telemetry · /api/me)
 */
import { NextResponse, type NextRequest } from "next/server";
import { LOGIN_PATH, SESSION_COOKIE, accessFor, isApiPath, jsonError, verifySession } from "./lib/auth";

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const user = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);
  const access = accessFor(user, pathname);
  if (access === "public" || access === "allow") return NextResponse.next();

  if (isApiPath(pathname)) return jsonError(access === "unauthenticated" ? 401 : 403);

  // B12: Location uses the Host the browser sent (127.0.0.1 vs localhost) so the session cookie follows ·
  // middleware cannot return a relative Location (Next throws "Invalid URL")
  const qs = new URLSearchParams();
  if (access === "unauthenticated") qs.set("next", pathname + search);
  else qs.set("denied", "1");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host;
  const proto = (req.headers.get("x-forwarded-proto") || req.nextUrl.protocol.replace(":", "")).split(",")[0].trim();
  return NextResponse.redirect(new URL(`${LOGIN_PATH}?${qs.toString()}`, `${proto}://${host}`), 307);
}

export const config = {
  runtime: "nodejs",
  // ข้ามไฟล์ static ของ Next และไฟล์ใน public/
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|logo\\.png|robots\\.txt|api/batches).*)"],
};
