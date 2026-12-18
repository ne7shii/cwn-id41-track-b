/**
 * GET /api/report?date=YYYY-MM-DD → 200 {date, rows:[{date, unit, total, ok, warn, alert, invalid, error, ok_rate, alert_flag}]}
 *   reviewer เท่านั้น · ไม่ระบุ date = วันนี้ Asia/Bangkok · date ผิดรูปแบบ → 400
 */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { pickDate, reportRows, toView } from "./data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await requireRole(["reviewer"], req);
  if (user instanceof Response) return user;
  const date = pickDate(new URL(req.url).searchParams.get("date"));
  if (!date) return NextResponse.json({ ok: false, error: "bad_date", message: "วันที่ต้องเป็น YYYY-MM-DD" }, { status: 400 });
  const rows = (await reportRows(date)).map(toView);
  return NextResponse.json({ date, rows }, { headers: { "Cache-Control": "no-store" } });
}
