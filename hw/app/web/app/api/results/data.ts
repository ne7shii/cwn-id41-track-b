/**
 * query ของ /results และ GET /api/results (ใช้ร่วมกัน)
 *   ไม่แบ่งหน้า · ใหม่อยู่บน (received_at DESC, id DESC) · กรองแผนกด้วย unitScope (G12 · V14)
 *   ไม่อ่านคอลัมน์ image · แนบการแก้ผลล่าสุด (ผู้แก้ · เวลา · เหตุผล · สถานะก่อนแก้)
 */
import { unitScope, type SessionUser } from "@/lib/auth";
import { query } from "@/lib/db";
import type { ResultItem } from "@/components/format";

const RESULTS_SQL = `
SELECT i.id, i.filename, i.unit, i.urgent, i.status, i.model_status, i.seq, i.attempt_count,
       i.upstream, i.request_id, i.invoice_no, i.invoice_date, i.seller, i.client,
       i.net_c, i.vat_c, i.gross_c, i.conf_pct, i.m_missing, i.d_cents,
       i.received_at, i.finished_at,
       ov.reason AS ov_reason, ov.at AS ov_at, ov.old_status AS ov_old, ov.username AS ov_by, ov.n AS ov_n
  FROM items i
  LEFT JOIN LATERAL (
        SELECT o.reason, o.at, o.old_status, u.username, count(*) OVER () AS n
          FROM overrides o JOIN users u ON u.id = o.reviewer_id
         WHERE o.item_id = i.id
         ORDER BY o.at DESC, o.id DESC
         LIMIT 1) ov ON true
 WHERE ($1::text IS NULL OR i.unit = $1::text)
 ORDER BY i.received_at DESC, i.id DESC`;

interface Row {
  id: number;
  filename: string;
  unit: string;
  urgent: boolean;
  status: string;
  model_status: string | null;
  seq: number | null;
  attempt_count: number;
  upstream: string | null;
  request_id: string | null;
  invoice_no: string | null;
  invoice_date: string | null;
  seller: string | null;
  client: string | null;
  net_c: number | null;
  vat_c: number | null;
  gross_c: number | null;
  conf_pct: number | null;
  m_missing: number | null;
  d_cents: number | null;
  received_at: Date;
  finished_at: Date | null;
  ov_reason: string | null;
  ov_at: Date | null;
  ov_old: string | null;
  ov_by: string | null;
  ov_n: number | null;
}

const iso = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null);

export function toResultItem(r: Row): ResultItem {
  return {
    id: Number(r.id),
    filename: r.filename,
    unit: r.unit,
    urgent: r.urgent,
    status: r.status,
    original_status: r.model_status,
    seq: r.seq,
    attempts: r.attempt_count,
    upstream: r.upstream,
    request_id: r.request_id,
    invoice_no: r.invoice_no,
    invoice_date: r.invoice_date,
    seller: r.seller,
    client: r.client,
    net_c: r.net_c,
    vat_c: r.vat_c,
    gross_c: r.gross_c,
    conf_pct: r.conf_pct,
    m: r.m_missing,
    d: r.d_cents,
    received_at: iso(r.received_at) as string,
    finished_at: iso(r.finished_at),
    override:
      r.ov_at && r.ov_by
        ? { by: r.ov_by, at: iso(r.ov_at) as string, reason: r.ov_reason ?? "", old_status: r.ov_old ?? "" }
        : null,
    n_overrides: Number(r.ov_n ?? 0),
  };
}

/** รายการทั้งหมดที่ผู้ใช้นี้มีสิทธิ์เห็น (admin → throw ตาม unitScope) */
export async function loadResults(user: SessionUser): Promise<ResultItem[]> {
  const unit = unitScope(user);
  const rows = await query<Row>(RESULTS_SQL, [unit]);
  return rows.map(toResultItem);
}
