/**
 * GET /api/health → 200 {"status":"ok"} (FR-15 · DESIGN §7.1) · ไม่ต้องเข้าสู่ระบบ
 * ต่อฐานข้อมูลไม่ได้ → 503 {"status":"error"}
 */
import { NextResponse } from "next/server";
import { getPool } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getPool().query("SELECT 1");
    return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ status: "error" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
