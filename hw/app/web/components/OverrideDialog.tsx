"use client";
/**
 * กล่องแก้ผล (reviewer) · override-status · override-reason · override-submit · override-error
 *   POST /api/items/:id/override {status, reason} · ถูกปฏิเสธ (เช่น เหตุผล < 10 ตัวอักษร) → แสดง message ใน override-error
 */
import { useEffect, useState, type FormEvent } from "react";
import { OVERRIDE_STATUSES, bangkokTime, dollars, reasonLength, type ResultItem } from "./format";

export default function OverrideDialog({
  item,
  onClose,
  onSaved,
}: {
  item: ResultItem;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [status, setStatus] = useState<string>(
    (OVERRIDE_STATUSES as readonly string[]).includes(item.status) ? item.status : "OK",
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/items/${item.id}/override`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ status, reason }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (res.ok && j.ok) {
        onSaved();
        return;
      }
      setError(j.message || j.error || `บันทึกไม่สำเร็จ (HTTP ${res.status})`);
    } catch {
      setError("เชื่อมต่อระบบไม่ได้ ลองใหม่อีกครั้ง");
    }
    setBusy(false);
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="override-title" data-testid="override-dialog">
        <h2 id="override-title">แก้ผล · {item.filename}</h2>
        <dl className="facts">
          <dt>ผลเดิมของระบบ</dt>
          <dd data-testid="override-original">{item.original_status ?? "—"}</dd>
          <dt>สถานะตอนนี้</dt>
          <dd>{item.status}</dd>
          <dt>เลขที่ · วันที่</dt>
          <dd>
            {item.invoice_no ?? "null"} · {item.invoice_date ?? "null"}
          </dd>
          <dt>ยอด (ก่อนภาษี + ภาษี = รวม)</dt>
          <dd>
            {dollars(item.net_c)} + {dollars(item.vat_c)} = {dollars(item.gross_c)} · conf {item.conf_pct ?? "—"}% · M{" "}
            {item.m ?? "—"} · D {item.d ?? "—"}¢
          </dd>
          {item.override && (
            <>
              <dt>แก้ล่าสุด</dt>
              <dd>
                {item.override.old_status} → {item.status} โดย {item.override.by} · {bangkokTime(item.override.at)}
              </dd>
            </>
          )}
        </dl>
        <form className="form" onSubmit={onSubmit} noValidate>
          <label>
            สถานะใหม่
            <select data-testid="override-status" value={status} onChange={(e) => setStatus(e.target.value)}>
              {OVERRIDE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label>
            เหตุผล (อย่างน้อย 10 ตัวอักษร)
            <textarea
              data-testid="override-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          </label>
          <p className="muted small">{reasonLength(reason)} ตัวอักษร (ไม่นับช่องว่างหัวท้าย)</p>
          {error && (
            <p className="error" role="alert" data-testid="override-error">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="button" className="btn btn-ghost" onClick={onClose} data-testid="override-cancel">
              ยกเลิก
            </button>
            <button type="submit" className="btn btn-primary" data-testid="override-submit" disabled={busy}>
              {busy ? "กำลังบันทึก…" : "บันทึก"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
