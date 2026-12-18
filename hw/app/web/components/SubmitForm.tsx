"use client";
/**
 * ฟอร์มส่งชุด · POST /api/batches (multipart: files หลายไฟล์ + urgent)
 *   201 → submit-result "รับแล้ว n ใบ" · 400 (G1 G2 G3) / 429 (G6) → แสดง message ใน submit-error (ไม่บันทึกรายการใด)
 */
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";

interface BatchResponse {
  ok?: boolean;
  n?: number;
  batch_id?: number;
  urgent?: boolean;
  message?: string;
  error?: string;
  retry_after?: number;
}

export default function SubmitForm() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [urgent, setUrgent] = useState(false);
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setResult("");
    const fd = new FormData();
    for (const f of Array.from(fileRef.current?.files ?? [])) fd.append("files", f, f.name);
    if (urgent) fd.append("urgent", "true");
    try {
      const res = await fetch("/api/batches", { method: "POST", body: fd, headers: { accept: "application/json" } });
      if (res.status === 401) {
        window.location.assign("/login?next=/submit");
        return;
      }
      const j = (await res.json().catch(() => ({}))) as BatchResponse;
      if (res.status === 201 && j.ok) {
        setResult(j.message || `รับแล้ว ${j.n ?? 0} ใบ`);
        if (fileRef.current) fileRef.current.value = "";
        setCount(0);
        setUrgent(false);
      } else {
        let msg = j.message || j.error || `ส่งไม่สำเร็จ (HTTP ${res.status})`;
        const ra = res.headers.get("Retry-After");
        if (res.status === 429 && ra && !msg.includes("วินาที")) msg += ` ลองใหม่ในอีก ${ra} วินาที`;
        setError(msg);
      }
    } catch {
      setError("เชื่อมต่อระบบไม่ได้ ลองใหม่อีกครั้ง");
    }
    setBusy(false);
  }

  return (
    <form className="form" onSubmit={onSubmit} noValidate>
      <label>
        รูปใบแจ้งหนี้ (เลือกได้หลายรูป)
        <input
          ref={fileRef}
          data-testid="submit-files"
          type="file"
          name="files"
          multiple
          accept=".jpg,.jpeg,.png"
          onChange={(e) => {
            setCount(e.target.files?.length ?? 0);
            setError("");
            setResult("");
          }}
        />
      </label>
      <p className="muted">เลือกแล้ว {count} รูป</p>
      <label className="check">
        <input
          data-testid="submit-urgent"
          type="checkbox"
          name="urgent"
          checked={urgent}
          onChange={(e) => setUrgent(e.target.checked)}
        />
        ด่วน (ครบกำหนดวันนี้ · ไม่เกิน 5 รูป)
      </label>
      {error && (
        <p className="error" role="alert" data-testid="submit-error">
          {error}
        </p>
      )}
      {result && (
        <p className="success" role="status" data-testid="submit-result">
          {result} · <Link href="/results" prefetch={false}>ดูผล</Link>
        </p>
      )}
      <button type="submit" className="btn btn-primary" data-testid="submit-send" disabled={busy}>
        {busy ? "กำลังส่ง…" : "ส่งชุดนี้"}
      </button>
    </form>
  );
}
