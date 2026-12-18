/**
 * GET /api/results → 200 {items:[ResultItem…], unit, role, at}
 *   staff เห็นแผนกตัวเอง · reviewer เห็นทุกแผนก · admin 403 · ไม่ได้เข้าสู่ระบบ 401
 *   ไม่แบ่งหน้า · ใหม่อยู่บน · หน้า /results เรียกทุก 1 วินาที
 */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { loadResults } from "./data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await requireRole(["staff", "reviewer"], req);
  if (user instanceof Response) return user;
  const items = await loadResults(user);
  return NextResponse.json(
    { items, role: user.role, unit: user.unit, at: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
