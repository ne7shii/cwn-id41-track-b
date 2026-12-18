// R1–R4 + G7 (status of one invoice) and the batch limits used by POST /api/batches.
// BUG_MODE is read only in this file.

const BUG = process.env.BUG_MODE === "1";

export const D_ALERT_ABOVE  = BUG ? 0 : 1;                 // BUG-1
export const GROSS_WARN_MIN = BUG ? 1_000_001 : 1_000_000; // BUG-2
export const URGENT_MAX     = 5;
export const QUEUE_CAP      = BUG ? 201 : 200;             // BUG-3 (ใช้ใน POST /api/batches)

const RANK = { OK: 0, WARN: 1, ALERT: 2, INVALID: 3 } as const;
type S = keyof typeof RANK;
const max = (a: S, b: S): S => (RANK[b] > RANK[a] ? b : a);

export function statusOf(a: { net_c: number | null; vat_c: number | null; gross_c: number | null; m: number }): S {
  if (a.gross_c === null || a.gross_c <= 0) return "INVALID";                        // R4
  let s: S = "OK";
  if (a.net_c !== null && a.vat_c !== null &&
      Math.abs(a.net_c + a.vat_c - a.gross_c) > D_ALERT_ABOVE) s = max(s, "ALERT");  // R1
  if (a.gross_c >= GROSS_WARN_MIN) s = max(s, "WARN");                               // R2
  if (a.m === 1) s = max(s, "WARN");                                                 // R3
  else if (a.m >= 2) s = max(s, "ALERT");
  return s;                                                                          // G7 ด้วย max()
}

// ---- helpers for other modules (no BUG_MODE logic below) ----

/** Status the model/rules can give (override dialog uses the same four). */
export type RuleStatus = S;
export const RULE_STATUSES: readonly RuleStatus[] = ["OK", "WARN", "ALERT", "INVALID"];
/** Every final status of an item (ERROR comes from G5, not from the rules). */
export const FINAL_STATUSES = ["OK", "WARN", "ALERT", "INVALID", "ERROR"] as const;
export type FinalStatus = (typeof FINAL_STATUSES)[number];

/** G7 order INVALID > ALERT > WARN > OK. */
export function maxStatus(a: RuleStatus, b: RuleStatus): RuleStatus {
  return max(a, b);
}

/** G6: a normal batch of n items is refused when p (pending normal items) + n exceeds QUEUE_CAP. Urgent batches skip G6. */
export function queueRejects(p: number, n: number, urgent: boolean): boolean {
  return !urgent && p + n > QUEUE_CAP;
}

/** G6 Retry-After in seconds (formula is always based on 200). */
export function retryAfterSec(p: number, n: number): number {
  return Math.max(60, Math.ceil((p + n - 200) / 8) * 60);
}
