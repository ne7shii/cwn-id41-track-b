// Unit tests of web/lib/report.ts (G9 · G10 · G11 · TEST-DATA §3.1).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CSV_HEADER,
  REPORT_SQL,
  alertOf,
  bangkokDate,
  bangkokDayRange,
  buildReport,
  buildRow,
  countStatuses,
  formatRate,
  isReportDate,
  loadReport,
  okRate10,
  toCsv,
  type Queryable,
} from "../../lib/report";
import { parseCompletion } from "../../lib/answer";
import { statusOf } from "../../lib/rules";
import { G9_1, TD31, TD_G11_1_CSV, mockCompletion, type Override, type Send } from "./fixtures";

/** Final status of one sent file: mock reply → answer → R1–R4/G7 · poison fails all 3 attempts (G5) → ERROR. */
function finalStatus(file: string): string {
  if (file.includes("poison")) return "ERROR";
  const p = parseCompletion(mockCompletion(file));
  return statusOf({ ...p.answer, m: p.m });
}

/** Statuses of the day after sending `sends` and applying `overrides` (each to the first row with status `from`). */
function dayStatuses(sends: readonly Send[], overrides: readonly Override[] = []): string[] {
  const out: string[] = [];
  for (const [file, n] of sends) for (let i = 0; i < n; i++) out.push(finalStatus(file));
  for (const [from, to] of overrides) {
    const i = out.indexOf(from);
    assert.ok(i >= 0, `no ${from} row to override`);
    out[i] = to;
  }
  return out;
}

test("TEST-DATA §3.1 every row: files + overrides → counts · data-ok-rate · data-alert · data-total", () => {
  for (const r of TD31) {
    const row = buildRow("2026-12-18", "U1", countStatuses(dayStatuses(r.sends, r.overrides)));
    assert.deepEqual([row.ok, row.warn, row.alert, row.invalid, row.error], [...r.counts], `${r.id} counts`);
    assert.equal(row.ok_rate, r.rate, `${r.id} data-ok-rate`);
    assert.equal(row.alert_flag, r.alert, `${r.id} data-alert`);
    assert.equal(row.total, r.total, `${r.id} data-total`);
  }
  // G9-4: the override keeps the denominator (ALERT → WARN stays inside ok + warn + alert)
  const g94 = TD31.find((r) => r.id === "TD-G9-4")!;
  assert.equal(okRate10(countStatuses(dayStatuses(g94.sends))), okRate10(countStatuses(dayStatuses(g94.sends, g94.overrides))));
});

test("G9 rounding half up with integers (REQUIREMENTS examples)", () => {
  const rate = (ok: number, d: number) => formatRate(okRate10({ ok, warn: d - ok, alert: 0 }));
  assert.equal(rate(1, 16), "6.3"); // 6.25
  assert.equal(rate(7, 16), "43.8"); // 43.75
  assert.equal(rate(21, 26), "80.8"); // 80.769…
  assert.equal(rate(107, 134), "79.9");
  assert.equal(rate(109, 136), "80.1");
  assert.equal(rate(0, 3), "0.0");
  assert.equal(rate(5, 5), "100.0");
  assert.equal(rate(1, 3), "33.3");
  assert.equal(rate(2, 3), "66.7");
  assert.equal(okRate10({ ok: 0, warn: 0, alert: 0 }), null);
  assert.equal(formatRate(null), "NA");
  // every rate with up to 200 items equals the exact rational rounding
  for (let d = 1; d <= 200; d++) {
    for (let ok = 0; ok <= d; ok++) {
      const r10 = okRate10({ ok, warn: d - ok, alert: 0 })!;
      // r10 is the largest integer with r10 ≤ 1000·ok/d + 1/2  ⇔  2·d·r10 ≤ 2000·ok + d < 2·d·(r10 + 1)
      assert.ok(2 * d * r10 <= 2000 * ok + d && 2000 * ok + d < 2 * d * (r10 + 1), `${ok}/${d}`);
    }
  }
});

test("G10 red below 80.0 only", () => {
  assert.equal(alertOf(799), "red");
  assert.equal(alertOf(800), "none");
  assert.equal(alertOf(801), "none");
  assert.equal(alertOf(null), "none");
  assert.equal(alertOf(0), "red");
});

test("countStatuses uses final statuses only", () => {
  assert.deepEqual(countStatuses(["OK", "OK", "WARN", "ALERT", "INVALID", "ERROR", "QUEUED", "PROCESSING"]), {
    ok: 2, warn: 1, alert: 1, invalid: 1, error: 1,
  });
});

test("TD-G11-1: TD-G9-1 data → CSV header and rows (U2 with nothing sent → zeros and NA)", () => {
  const today = bangkokDate();
  const rows = buildReport(today, { U1: countStatuses(dayStatuses(G9_1)) });
  assert.equal(toCsv(rows), TD_G11_1_CSV.replaceAll("<date>", today));
  assert.equal(CSV_HEADER, "date,unit,total,ok,warn,alert,invalid,error,ok_rate");
  // the page rows (report-row data-*) are the same rows the CSV is made from
  assert.deepEqual(rows.map((r) => [r.unit, r.total, r.ok_rate, r.alert_flag]), [
    ["U1", 10, "80.0", "none"],
    ["U2", 0, "NA", "none"],
  ]);
});

test("Asia/Bangkok day: 16:59:59Z same day · 17:00:00Z next day", () => {
  assert.equal(bangkokDate(new Date("2026-12-18T16:59:59.999Z")), "2026-12-18");
  assert.equal(bangkokDate(new Date("2026-12-18T17:00:00.000Z")), "2026-12-19");
  assert.equal(bangkokDate(new Date("2026-12-31T17:00:00Z")), "2027-01-01");
  const r = bangkokDayRange("2026-12-19")!;
  assert.equal(r.from.toISOString(), "2026-12-18T17:00:00.000Z");
  assert.equal(r.to.toISOString(), "2026-12-19T17:00:00.000Z");
  assert.equal(bangkokDayRange("2026-02-30"), null);
  assert.equal(bangkokDayRange("18/12/2026"), null);
  assert.equal(isReportDate("2024-02-29"), true);
  assert.equal(isReportDate("2026-13-01"), false);
});

test("loadReport runs REPORT_SQL with the Bangkok day range and builds both units", async () => {
  const calls: { sql: string; params?: unknown[] }[] = [];
  const db: Queryable = {
    async query(sql, params) {
      calls.push({ sql, params });
      return {
        rows: [
          { unit: "U1", ok: 107, warn: 27, alert: 0, invalid: 0, error: 0 },
          { unit: "U2", ok: 0, warn: 0, alert: 0, invalid: 0, error: 0 },
        ],
      };
    },
  };
  const rows = await loadReport(db, "2026-12-18");
  assert.equal(calls[0].sql, REPORT_SQL);
  assert.deepEqual(calls[0].params, ["2026-12-17T17:00:00.000Z", "2026-12-18T17:00:00.000Z"]);
  assert.deepEqual(rows.map((r) => [r.unit, r.total, r.ok_rate, r.alert_flag]), [
    ["U1", 134, "79.9", "red"],
    ["U2", 0, "NA", "none"],
  ]);
  await assert.rejects(loadReport(db, "bad"));
});
