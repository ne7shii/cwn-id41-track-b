// Daily report per unit: G9 (ok rate) · G10 (red) · G11 (CSV). Integer arithmetic only.

export const UNITS = ["U1", "U2"] as const;
export type Unit = (typeof UNITS)[number];

export const CSV_HEADER = "date,unit,total,ok,warn,alert,invalid,error,ok_rate";
/** G10: red when the rate (× 10) is below 800, i.e. below 80.0. */
export const RED_BELOW_R10 = 800;

export type Counts = { ok: number; warn: number; alert: number; invalid: number; error: number };
export type ReportRow = Counts & {
  date: string;
  unit: string;
  total: number;
  /** rate × 10 (79.9 → 799) · null when OK + WARN + ALERT = 0 */
  ok_rate10: number | null;
  /** data-ok-rate: "79.9" or "NA" */
  ok_rate: string;
  /** data-alert */
  alert_flag: "red" | "none";
};

export function emptyCounts(): Counts {
  return { ok: 0, warn: 0, alert: 0, invalid: 0, error: 0 };
}

/** Count final statuses (status after overrides). QUEUED / PROCESSING / unknown values are ignored. */
export function countStatuses(statuses: Iterable<string>): Counts {
  const c = emptyCounts();
  for (const s of statuses) {
    if (s === "OK") c.ok++;
    else if (s === "WARN") c.warn++;
    else if (s === "ALERT") c.alert++;
    else if (s === "INVALID") c.invalid++;
    else if (s === "ERROR") c.error++;
  }
  return c;
}

/** G9: d = ok + warn + alert · d = 0 → null · r10 = floor((2000 × ok + d) / (2 × d)) (round half up to 1 decimal). */
export function okRate10(c: Pick<Counts, "ok" | "warn" | "alert">): number | null {
  const d = c.ok + c.warn + c.alert;
  if (d === 0) return null;
  const num = 2000 * c.ok + d;
  const den = 2 * d;
  return (num - (num % den)) / den;
}

/** r10 → "79.9" · null → "NA". */
export function formatRate(r10: number | null): string {
  if (r10 === null) return "NA";
  const frac = r10 % 10;
  return `${(r10 - frac) / 10}.${frac}`;
}

/** G10: "red" when the rate is below 80.0 · NA → "none". */
export function alertOf(r10: number | null): "red" | "none" {
  return r10 !== null && r10 < RED_BELOW_R10 ? "red" : "none";
}

export function buildRow(date: string, unit: string, c: Counts): ReportRow {
  const r10 = okRate10(c);
  return {
    date,
    unit,
    total: c.ok + c.warn + c.alert + c.invalid + c.error,
    ok: c.ok,
    warn: c.warn,
    alert: c.alert,
    invalid: c.invalid,
    error: c.error,
    ok_rate10: r10,
    ok_rate: formatRate(r10),
    alert_flag: alertOf(r10),
  };
}

/** One row per unit (U1, U2 — always both, zeros when nothing was sent). */
export function buildReport(date: string, counts: Partial<Record<string, Partial<Counts>>>): ReportRow[] {
  return UNITS.map((u) => buildRow(date, u, { ...emptyCounts(), ...(counts[u] ?? {}) }));
}

/** G11 CSV (header + one line per row, "\n" line ends). */
export function toCsv(rows: readonly ReportRow[]): string {
  const lines = rows.map((r) =>
    [r.date, r.unit, r.total, r.ok, r.warn, r.alert, r.invalid, r.error, r.ok_rate].join(","),
  );
  return [CSV_HEADER, ...lines].join("\n") + "\n";
}

// ---- Asia/Bangkok day (UTC+7, no DST) ----

const BKK_OFFSET_MS = 7 * 3600 * 1000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** YYYY-MM-DD of an instant in Asia/Bangkok (16:59:59Z → same day · 17:00:00Z → next day). */
export function bangkokDate(at: Date = new Date()): string {
  return new Date(at.getTime() + BKK_OFFSET_MS).toISOString().slice(0, 10);
}

export function isReportDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

/** UTC instants [from, to) of a Bangkok calendar day · null when the date is not YYYY-MM-DD. */
export function bangkokDayRange(date: string): { from: Date; to: Date } | null {
  if (!isReportDate(date)) return null;
  const from = new Date(Date.parse(`${date}T00:00:00Z`) - BKK_OFFSET_MS);
  return { from, to: new Date(from.getTime() + 24 * 3600 * 1000) };
}

// ---- query shared by /report and /api/report.csv ----

/** $1 = from, $2 = to (timestamptz) · counts final status (after overrides) by the day the item was sent. */
export const REPORT_SQL = `
SELECT u.unit,
       count(i.id) FILTER (WHERE i.status = 'OK')::int      AS ok,
       count(i.id) FILTER (WHERE i.status = 'WARN')::int    AS warn,
       count(i.id) FILTER (WHERE i.status = 'ALERT')::int   AS alert,
       count(i.id) FILTER (WHERE i.status = 'INVALID')::int AS invalid,
       count(i.id) FILTER (WHERE i.status = 'ERROR')::int   AS error
  FROM (VALUES ('U1'), ('U2')) AS u(unit)
  LEFT JOIN items i
         ON i.unit = u.unit
        AND i.received_at >= $1
        AND i.received_at <  $2
 GROUP BY u.unit
 ORDER BY u.unit`;

/** Minimal client shape (pg Pool / PoolClient fit). */
export type Queryable = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };

/** Report rows of one Bangkok day. Throws on a malformed date. */
export async function loadReport(db: Queryable, date: string): Promise<ReportRow[]> {
  const range = bangkokDayRange(date);
  if (!range) throw new Error(`invalid report date: ${date}`);
  const res = await db.query(REPORT_SQL, [range.from.toISOString(), range.to.toISOString()]);
  const byUnit: Record<string, Counts> = {};
  for (const r of res.rows) {
    byUnit[String(r.unit)] = {
      ok: Number(r.ok),
      warn: Number(r.warn),
      alert: Number(r.alert),
      invalid: Number(r.invalid),
      error: Number(r.error),
    };
  }
  return buildReport(date, byUnit);
}
