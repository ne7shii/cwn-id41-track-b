/**
 * GET /api/report.csv?date=YYYY-MM-DD → text/csv (G11)
 *   คอลัมน์ date,unit,total,ok,warn,alert,invalid,error,ok_rate · 1 แถวต่อแผนก (U1, U2)
 *   query เดียวกับ report-row (loadReport ของ lib/report.ts · V13) · reviewer เท่านั้น · ไม่ระบุ date = วันนี้ Asia/Bangkok
 */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { toCsv } from "@/lib/report";
import { pickDate, reportRows } from "@/app/api/report/data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await requireRole(["reviewer"], req);
  if (user instanceof Response) return user;
  const date = pickDate(new URL(req.url).searchParams.get("date"));
  if (!date) return NextResponse.json({ ok: false, error: "bad_date", message: "วันที่ต้องเป็น YYYY-MM-DD" }, { status: 400 });
  const csv = toCsv(await reportRows(date));
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="report-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
