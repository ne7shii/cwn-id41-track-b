/**
 * GET /api/telemetry → 200 {pending, upstreams:[{upstream, ok_count, last_result, last_ok_at, last_seen_at, state}]}
 *   admin เท่านั้น · ไม่มีข้อมูลใบแจ้งหนี้ (FR-13 · US-18)
 */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { loadTelemetry } from "./data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await requireRole(["admin"], req);
  if (user instanceof Response) return user;
  return NextResponse.json(await loadTelemetry(), { headers: { "Cache-Control": "no-store" } });
}
