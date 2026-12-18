"use client";
/**
 * สถานะระบบ (admin) · telemetry-pending = P ของ G6 · upstream-row ต่อ upstream (data-upstream · data-state · data-count)
 *   ดึง GET /api/telemetry ทุก 1 วินาที · ไม่มีข้อมูลใบแจ้งหนี้
 */
import { bangkokTime, type TelemetryView as T } from "./format";
import { usePoll } from "./usePoll";

export default function TelemetryView({ initial }: { initial: T }) {
  const { data, error } = usePoll<T>("/api/telemetry", initial, 1000);
  return (
    <>
      <div className="stats">
        <div className="stat">
          <div className="stat-label">งานปกติค้าง (QUEUED + PROCESSING)</div>
          <div className="stat-value" data-testid="telemetry-pending" data-value={data.pending}>
            {data.pending}
          </div>
          <div className="muted small">เพดาน 200 · เกินแล้วตอบ 429</div>
        </div>
      </div>
      <p className="muted small">
        {error ? <span className="error-inline">โหลดไม่สำเร็จ ({error})</span> : "อัปเดตทุก 1 วินาที"}
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>upstream</th>
              <th>สถานะ</th>
              <th className="num">ตอบสำเร็จ</th>
              <th>ผลล่าสุด</th>
              <th>สำเร็จล่าสุด</th>
              <th>เห็นล่าสุด</th>
            </tr>
          </thead>
          <tbody>
            {data.upstreams.length === 0 && (
              <tr>
                <td colSpan={6} className="empty">
                  ยังไม่มีคำขอผ่าน NGINX
                </td>
              </tr>
            )}
            {data.upstreams.map((u) => (
              <tr
                key={u.upstream}
                data-testid="upstream-row"
                data-upstream={u.upstream}
                data-state={u.state}
                data-count={u.ok_count}
                className={u.state === "down" ? "red" : undefined}
              >
                <td className="mono">{u.upstream}</td>
                <td>
                  <span className={`badge ${u.state === "up" ? "badge-ok" : "badge-alert"}`}>{u.state}</span>
                </td>
                <td className="num">{u.ok_count}</td>
                <td>{u.last_result ?? "—"}</td>
                <td className="small">{bangkokTime(u.last_ok_at)}</td>
                <td className="small">{bangkokTime(u.last_seen_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
