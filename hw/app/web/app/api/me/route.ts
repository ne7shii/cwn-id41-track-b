/** GET /api/me → 200 {username, role, unit, home} · ไม่ได้เข้าสู่ระบบ → 401 */
import { NextResponse } from "next/server";
import { getSessionFromRequest, homeFor, jsonError } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getSessionFromRequest(req);
  if (!user) return jsonError(401);
  return NextResponse.json(
    { username: user.username, role: user.role, unit: user.unit, home: homeFor(user.role) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
