"use client";
/**
 * รายงานรายวัน · report-date · report-row ต่อแผนก · report-export-csv (GET /api/report.csv?date=…)
 *   ดึง GET /api/report?date=… ทุก 1 วินาที · เปลี่ยนวันที่ → อัปเดต ?date= ใน URL
 */
import { useState } from "react";
import type { ReportRowView } from "./format";
import { usePoll } from "./usePoll";

const UNIT_NAME: Record<string, string> = { U1: "จัดซื้อ", U2: "คลังสินค้า" };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default function ReportView({
  initialDate,
  initialRows,
  today,
}: {
  initialDate: string;
  initialRows: ReportRowView[];
  today: string;
}) {
  const [date, setDate] = useState(initialDate);
  const { data, error } = usePoll<{ date: string; rows: ReportRowView[] }>(
    `/api/report?date=${encodeURIComponent(date)}`,
    { date: initialDate, rows: initialRows },
    1000,
  );
  const rows = data.date === date ? data.rows : [];

  function changeDate(v: string) {
    if (!DATE_RE.test(v)) return;
    setDate(v);
    const url = new URL(window.location.href);
    url.searchParams.set("date", v);
    window.history.replaceState(null, "", url.toString());
  }

  return (
    <>
      <div className="toolbar">
        <label className="inline">
          วันที่ (Asia/Bangkok)
          <input
            data-testid="report-date"
            type="date"
            value={date}
            max="9999-12-31"
            onChange={(e) => changeDate(e.target.value)}
          />
        </label>
        {date !== today && (
          <button type="button" className="btn btn-ghost btn-small" onClick={() => changeDate(today)}>
            วันนี้
          </button>
        )}
        <a
          className="btn btn-primary"
          data-testid="report-export-csv"
          href={`/api/report.csv?date=${encodeURIComponent(date)}`}
          download={`report-${date}.csv`}
        >
          ดาวน์โหลด CSV
        </a>
        <span className="muted small">
          {error ? <span className="error-inline">โหลดไม่สำเร็จ ({error})</span> : "อัปเดตทุก 1 วินาที · ใช้สถานะหลังแก้ผล"}
        </span>
      </div>

      <div className="table-wrap">
        <table className="table report">
          <thead>
            <tr>
              <th>แผนก</th>
              <th className="num">ทั้งหมด</th>
              <th className="num">OK</th>
              <th className="num">WARN</th>
              <th className="num">ALERT</th>
              <th className="num">INVALID</th>
              <th className="num">ERROR</th>
              <th className="num">อัตราปกติ (%)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.unit}
                data-testid="report-row"
                data-date={r.date}
                data-unit={r.unit}
                data-ok-rate={r.ok_rate}
                data-alert={r.alert_flag}
                data-total={r.total}
                data-n-ok={r.ok}
                data-n-warn={r.warn}
                data-n-alert={r.alert}
                data-n-invalid={r.invalid}
                data-n-error={r.error}
                className={r.alert_flag === "red" ? "red" : undefined}
              >
                <td>
                  {r.unit} · {UNIT_NAME[r.unit] ?? ""}
                </td>
                <td className="num">{r.total}</td>
                <td className="num">{r.ok}</td>
                <td className="num">{r.warn}</td>
                <td className="num">{r.alert}</td>
                <td className="num">{r.invalid}</td>
                <td className="num">{r.error}</td>
                <td className="num rate">{r.ok_rate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        อัตราปกติ = OK ÷ (OK + WARN + ALERT) × 100 ปัดครึ่งขึ้นทศนิยม 1 ตำแหน่ง · ไม่มีตัวหาร = NA · ต่ำกว่า 80.0 แสดงเป็นสีแดง
      </p>
    </>
  );
}
