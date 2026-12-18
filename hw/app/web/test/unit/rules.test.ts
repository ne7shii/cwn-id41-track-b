// Unit tests of web/lib/rules.ts (R1–R4 · G7 · TEST-DATA §2) and BUG_MODE.
// Expectations follow the BUG_MODE of this process; bugmode is also checked in child processes below.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  D_ALERT_ABOVE,
  GROSS_WARN_MIN,
  QUEUE_CAP,
  URGENT_MAX,
  maxStatus,
  queueRejects,
  retryAfterSec,
  statusOf,
} from "../../lib/rules";
import { parseCompletion, parseFields } from "../../lib/answer";
import { TD2_FILES, mockCompletion } from "./fixtures";

const BUG = process.env.BUG_MODE === "1";
const here = path.dirname(fileURLToPath(import.meta.url));

test("constants match BUGS-SECRET.md for this BUG_MODE", () => {
  assert.equal(D_ALERT_ABOVE, BUG ? 0 : 1);
  assert.equal(GROSS_WARN_MIN, BUG ? 1_000_001 : 1_000_000);
  assert.equal(URGENT_MAX, 5);
  assert.equal(QUEUE_CAP, BUG ? 201 : 200);
});

test("TEST-DATA §2: file name → mock reply → answer → status", () => {
  for (const r of TD2_FILES) {
    const p = parseCompletion(mockCompletion(r.file));
    assert.equal(p.d, r.d, `${r.id} D`);
    const s = statusOf({ ...p.answer, m: p.m });
    assert.equal(s, BUG && r.bug ? r.bug : r.status, `${r.id} ${r.file}`);
    assert.equal(p.answer.conf_pct, 90, `${r.id} conf_pct`);
  }
});

test("TD-R4-4 / TD-R4-5: gross 0 or negative → INVALID", () => {
  const f = (gross: string) =>
    parseFields(JSON.stringify({ invoice_no: "1", invoice_date: "2", seller: "s", client: "c", net: "$ 0,00", vat: "$ 0,00", gross }));
  const zero = f("$ 0,00");
  assert.equal(zero.gross_c, 0);
  assert.equal(statusOf({ ...zero, m: 0 }), "INVALID");
  const neg = f("$ -5,00");
  assert.equal(neg.gross_c, -500);
  assert.equal(statusOf({ ...neg, m: 0 }), "INVALID");
});

test("R1 is skipped when net or vat is null · G7 order", () => {
  assert.equal(statusOf({ net_c: null, vat_c: 700, gross_c: 99999, m: 0 }), "OK");
  assert.equal(statusOf({ net_c: 1, vat_c: null, gross_c: 99999, m: 0 }), "OK");
  assert.equal(statusOf({ net_c: null, vat_c: null, gross_c: null, m: 4 }), "INVALID");
  assert.equal(statusOf({ net_c: 0, vat_c: 0, gross_c: 2_000_000, m: 1 }), "ALERT"); // R1 + R2 + R3
  assert.equal(maxStatus("WARN", "OK"), "WARN");
  assert.equal(maxStatus("ALERT", "INVALID"), "INVALID");
  assert.equal(maxStatus("ALERT", "WARN"), "ALERT");
});

test("G6 helpers (TEST-DATA §3 G6 rows)", () => {
  assert.equal(queueRejects(199, 1, false), false); // TD-G6-1
  assert.equal(queueRejects(200, 1, false), !BUG); // TD-G6-2 (BUG-3 accepts)
  assert.equal(queueRejects(200, 2, false), true);
  assert.equal(queueRejects(180, 19, false), false); // TD-G6-3
  assert.equal(queueRejects(200, 5, true), false); // TD-G6-4 urgent skips G6
  assert.equal(queueRejects(190, 30, false), true); // TD-G6-5
  assert.equal(retryAfterSec(200, 1), 60);
  assert.equal(retryAfterSec(190, 30), 180);
  assert.equal(retryAfterSec(200, 30), 240);
});

/** Statuses of every §2 row computed in a child process with the given BUG_MODE. */
function statusesWith(bugMode: string): Record<string, string> {
  const execArgv = process.execArgv.filter((a) => !a.startsWith("--test"));
  const out = execFileSync(process.execPath, [...execArgv, path.join(here, "print-statuses.ts")], {
    env: { ...process.env, BUG_MODE: bugMode },
    encoding: "utf8",
  });
  return JSON.parse(out);
}

test("BUG_MODE=0 passes every boundary row · BUG_MODE=1 is wrong only on g10701 · g10699 · g1000000_m0", () => {
  const ok = statusesWith("0");
  const bug = statusesWith("1");
  for (const r of TD2_FILES) assert.equal(ok[r.id], r.status, `BUG_MODE=0 ${r.id}`);
  const wrong = TD2_FILES.filter((r) => bug[r.id] !== r.status).map((r) => r.file);
  assert.deepEqual(wrong, ["n10000_v700_g10701_m0.jpg", "n10000_v700_g10699_m0.jpg", "n934579_v65421_g1000000_m0.jpg"]);
  assert.equal(bug["TD-R1-2"], "ALERT");
  assert.equal(bug["TD-R1-5"], "ALERT");
  assert.equal(bug["TD-R2-2"], "OK");
  assert.equal(bug.QUEUE_CAP, "201");
  assert.equal(ok.QUEUE_CAP, "200");
});
