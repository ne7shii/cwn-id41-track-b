/**
 * รายงานรายวัน (G9 · G10 · G11) · /report, GET /api/report และ GET /api/report.csv ใช้ loadReport ตัวเดียวกัน (V13)
 *   วันที่ไม่ระบุ = วันนี้ตาม Asia/Bangkok
 */
import { getPool } from "@/lib/db";
import { bangkokDate, isReportDate, loadReport, type ReportRow } from "@/lib/report";
import type { ReportRowView } from "@/components/format";

/** ค่า date จาก query string · ว่าง → วันนี้ (Bangkok) · ผิดรูปแบบ → null */
export function pickDate(v: string | null | undefined): string | null {
  const s = (v ?? "").trim();
  if (!s) return bangkokDate();
  return isReportDate(s) ? s : null;
}

export function toView(r: ReportRow): ReportRowView {
  return {
    date: r.date,
    unit: r.unit,
    total: r.total,
    ok: r.ok,
    warn: r.warn,
    alert: r.alert,
    invalid: r.invalid,
    error: r.error,
    ok_rate: r.ok_rate,
    alert_flag: r.alert_flag,
  };
}

export async function reportRows(date: string): Promise<ReportRow[]> {
  return loadReport(getPool(), date);
}
