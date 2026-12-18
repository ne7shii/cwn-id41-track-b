/**
 * web/components/format.ts · ตัวช่วยแบบ pure (ใช้ได้ทั้งฝั่ง server และ client)
 *   ยอดเงินเซนต์ → ดอลลาร์ · ตรวจเหตุผลแก้ผล (G8) · สถานะที่แก้ได้ · ชนิดข้อมูลแถวผล
 */

/** สถานะที่ผู้ตรวจทานเลือกได้ (override-status) */
export const OVERRIDE_STATUSES = ["OK", "WARN", "ALERT", "INVALID"] as const;
export type OverrideStatus = (typeof OVERRIDE_STATUSES)[number];

/** G8: เหตุผลอย่างน้อย 10 code point หลังตัดช่องว่างหัวท้าย */
export const REASON_MIN = 10;
export const REASON_MAX = 2000;
export const REASON_ERROR = `เหตุผลต้องมีอย่างน้อย ${REASON_MIN} ตัวอักษร`;

export function reasonLength(reason: unknown): number {
  return typeof reason === "string" ? [...reason.trim()].length : 0;
}

export function reasonOk(reason: unknown): boolean {
  return reasonLength(reason) >= REASON_MIN;
}

export function isOverrideStatus(s: unknown): s is OverrideStatus {
  return typeof s === "string" && (OVERRIDE_STATUSES as readonly string[]).includes(s);
}

/** แถวที่แก้ผลได้ = สถานะสุดท้ายที่ไม่ใช่ ERROR */
export function canOverride(status: string): boolean {
  return isOverrideStatus(status);
}

/** เซนต์ (จำนวนเต็ม) → "$1,234.56" · ติดลบ → "-$5.00" · null → "—" (คิดแบบจำนวนเต็ม ไม่ใช้ทศนิยมลอยตัว) */
export function dollars(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return "—";
  const c = Math.round(cents);
  const neg = c < 0;
  const abs = Math.abs(c);
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const frac = String(abs % 100).padStart(2, "0");
  return `${neg ? "-" : ""}$${whole}.${frac}`;
}

/** Date | string → "YYYY-MM-DD HH:MM:SS" ตามเวลาไทย (UTC+7) */
export function bangkokTime(at: string | Date | null | undefined): string {
  if (!at) return "—";
  const t = typeof at === "string" ? Date.parse(at) : at.getTime();
  if (Number.isNaN(t)) return "—";
  return new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");
}

export interface ResultOverride {
  by: string;
  at: string;
  reason: string;
  old_status: string;
}

/** แถวของ /results (JSON จาก GET /api/results) */
export interface ResultItem {
  id: number;
  filename: string;
  unit: string;
  urgent: boolean;
  status: string;
  original_status: string | null;
  seq: number | null;
  attempts: number;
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
  m: number | null;
  d: number | null;
  received_at: string;
  finished_at: string | null;
  override: ResultOverride | null;
  n_overrides: number;
}

/** แถวของ /report (ตรงกับ ReportRow ของ lib/report.ts) */
export interface ReportRowView {
  date: string;
  unit: string;
  total: number;
  ok: number;
  warn: number;
  alert: number;
  invalid: number;
  error: number;
  ok_rate: string;
  alert_flag: "red" | "none";
}

/** แถวของ /telemetry */
export interface UpstreamRowView {
  upstream: string;
  ok_count: number;
  last_result: string | null;
  last_ok_at: string | null;
  last_seen_at: string | null;
  state: "up" | "down";
}

export interface TelemetryView {
  pending: number;
  upstreams: UpstreamRowView[];
}
