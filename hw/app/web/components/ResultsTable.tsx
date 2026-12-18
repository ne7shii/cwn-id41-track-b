"use client";
/**
 * ตารางผล /results · ไม่แบ่งหน้า · ใหม่อยู่บน · ดึง GET /api/results ทุก 1 วินาที
 * result-row มีแอตทริบิวต์ครบตาม DESIGN §7.4 · reviewer เห็นปุ่ม override-open ที่แถวสถานะ OK/WARN/ALERT/INVALID
 */
import { useMemo, useState } from "react";
import { bangkokTime, canOverride, dollars, type ResultItem } from "./format";
import { usePoll } from "./usePoll";
import OverrideDialog from "./OverrideDialog";

const STATUS_LABEL: Record<string, string> = {
  QUEUED: "รอคิว",
  PROCESSING: "กำลังอ่าน",
  OK: "ปกติ",
  WARN: "เตือน",
  ALERT: "ต้องจัดการ",
  INVALID: "ใช้ไม่ได้",
  ERROR: "อ่านไม่สำเร็จ",
};

const ORDER = ["QUEUED", "PROCESSING", "OK", "WARN", "ALERT", "INVALID", "ERROR"];

function StatusBadge({ s }: { s: string | null }) {
  if (!s) return <span className="muted">—</span>;
  return (
    <span className={`badge badge-${s.toLowerCase()}`} title={STATUS_LABEL[s] ?? s}>
      {s}
    </span>
  );
}

const text = (v: string | null) => (v === null || v === "" ? <span className="muted">null</span> : v);

export default function ResultsTable({
  initial,
  canEdit,
  scope,
}: {
  initial: ResultItem[];
  canEdit: boolean;
  scope: string;
}) {
  const { data, error, updatedAt, refresh } = usePoll<{ items: ResultItem[] }>("/api/results", { items: initial }, 1000);
  const [editing, setEditing] = useState<ResultItem | null>(null);
  const items = data.items;

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const it of items) c[it.status] = (c[it.status] ?? 0) + 1;
    return c;
  }, [items]);

  return (
    <>
      <div className="toolbar">
        <span>
          แผนก: <b>{scope === "ALL" ? "ทุกแผนก" : scope}</b> · ทั้งหมด <b data-testid="results-count">{items.length}</b> ใบ
        </span>
        <span className="chips">
          {ORDER.filter((s) => counts[s]).map((s) => (
            <span key={s} className={`badge badge-${s.toLowerCase()}`}>
              {s} {counts[s]}
            </span>
          ))}
        </span>
        <span className="muted small">
          {error ? <span className="error-inline">โหลดไม่สำเร็จ ({error}) กำลังลองใหม่</span> : "อัปเดตทุก 1 วินาที"}
          {updatedAt ? ` · ล่าสุด ${new Date(updatedAt).toLocaleTimeString("th-TH", { hour12: false })}` : ""}
        </span>
      </div>

      <div className="table-wrap">
        <table className="table results">
          <thead>
            <tr>
              <th>รับเมื่อ</th>
              <th>ไฟล์</th>
              <th>แผนก</th>
              <th>สถานะ</th>
              <th>เลขที่</th>
              <th>วันที่</th>
              <th>ผู้ขาย</th>
              <th>ผู้ซื้อ</th>
              <th className="num">ก่อนภาษี</th>
              <th className="num">ภาษี</th>
              <th className="num">ยอดรวม</th>
              <th className="num">conf</th>
              <th className="num">M</th>
              <th className="num">D (¢)</th>
              <th className="num">seq</th>
              <th className="num">ส่ง</th>
              <th>แก้ผล</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 && (
              <tr>
                <td colSpan={17} className="empty">
                  ยังไม่มีรายการ
                </td>
              </tr>
            )}
            {items.map((it) => (
              <tr
                key={it.id}
                data-testid="result-row"
                data-id={it.id}
                data-item={it.filename}
                data-unit={it.unit}
                data-urgent={it.urgent ? "true" : "false"}
                data-status={it.status}
                data-original-status={it.original_status ?? ""}
                data-seq={it.seq ?? ""}
                data-attempts={it.attempts}
                data-upstream={it.upstream ?? ""}
                data-request-id={it.request_id ?? ""}
                data-gross-c={it.gross_c ?? ""}
                data-conf-pct={it.conf_pct ?? ""}
                className={`row-${it.status.toLowerCase()}`}
              >
                <td className="nowrap small">{bangkokTime(it.received_at)}</td>
                <td className="file" title={it.filename}>
                  {it.urgent && <span className="badge badge-urgent">ด่วน</span>} {it.filename}
                </td>
                <td>{it.unit}</td>
                <td className="nowrap">
                  <StatusBadge s={it.status} />
                  {it.original_status && it.original_status !== it.status && (
                    <span className="small muted" title="ผลเดิมของระบบ">
                      {" "}
                      (เดิม {it.original_status})
                    </span>
                  )}
                  {it.override && (
                    <div
                      className="small muted override-note"
                      data-testid="override-info"
                      title={it.override.reason}
                    >
                      แก้โดย {it.override.by} · {bangkokTime(it.override.at)}
                      <br />“{it.override.reason}”
                    </div>
                  )}
                  {it.status === "ERROR" && <div className="small error-inline">ส่งครบ {it.attempts} ครั้ง ส่งใบใหม่เป็นชุดใหม่</div>}
                </td>
                <td>{it.original_status && it.original_status !== "ERROR" ? text(it.invoice_no) : ""}</td>
                <td>{it.original_status && it.original_status !== "ERROR" ? text(it.invoice_date) : ""}</td>
                <td className="clip">{it.original_status && it.original_status !== "ERROR" ? text(it.seller) : ""}</td>
                <td className="clip">{it.original_status && it.original_status !== "ERROR" ? text(it.client) : ""}</td>
                <td className="num" data-testid="cell-net">{dollars(it.net_c)}</td>
                <td className="num" data-testid="cell-vat">{dollars(it.vat_c)}</td>
                <td className="num" data-testid="cell-gross">{dollars(it.gross_c)}</td>
                <td className="num" data-testid="cell-conf">{it.conf_pct === null ? "—" : `${it.conf_pct}%`}</td>
                <td className="num">{it.m ?? "—"}</td>
                <td className="num">{it.d ?? "—"}</td>
                <td className="num">{it.seq ?? "—"}</td>
                <td className="num">{it.attempts}</td>
                <td>
                  {canEdit && canOverride(it.status) && (
                    <button type="button" className="btn btn-small" data-testid="override-open" onClick={() => setEditing(it)}>
                      แก้ผล
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <OverrideDialog
          item={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
