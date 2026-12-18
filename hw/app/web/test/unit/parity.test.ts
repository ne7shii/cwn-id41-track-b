// web/lib/answer.ts + rules.ts vs ai/common/answer.py + rules.py on the same inputs (must be identical).
// Skipped when python3 or ../ai/common is not available (e.g. inside the web container).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { BadJson, parseCompletion, parseFields } from "../../lib/answer";
import { statusOf } from "../../lib/rules";
import { buildRow } from "../../lib/report";
import { TD21_AMOUNTS, TD2_FILES, dollars, mockCompletion } from "./fixtures";

const here = path.dirname(fileURLToPath(import.meta.url));
const AI_COMMON = path.resolve(here, "../../../ai/common");
const hasPython =
  existsSync(path.join(AI_COMMON, "answer.py")) && spawnSync("python3", ["--version"], { encoding: "utf8" }).status === 0;

const PY = `
import json, sys
sys.path.insert(0, sys.argv[1])
from answer import BadJson, parse_fields, parse_completion
from rules import status_of, report_row
v = json.load(sys.stdin)
def safe(f, x):
    try:
        return f(x)
    except BadJson as e:
        return {"bad": True, "raw": e.raw}
print(json.dumps({
    "texts": [safe(parse_fields, t) for t in v["texts"]],
    "completions": [safe(parse_completion, c) for c in v["completions"]],
    "statuses": [status_of(a) for a in v["statuses"]],
    "reports": [report_row("2026-12-18", "U1", c) for c in v["reports"]],
}))
`;

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function vectors() {
  const rnd = mulberry32(3739948387);
  const pick = <T>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const wrap = (o: Record<string, unknown>) =>
    JSON.stringify({ invoice_no: "1", invoice_date: "2", seller: "s", client: "c", net: "$ 1,00", vat: "$ 0,00", gross: "$ 1,00", ...o });

  const texts: string[] = [];
  // amounts: TEST-DATA §2.1 + random strings over the interesting alphabet
  for (const [a] of TD21_AMOUNTS) texts.push(wrap({ gross: a }));
  const alphabet = ["$", " ", " ", " ", "\t", "\u0085", "​", "0", "1", "5", "9", ",", ".", "-", "+", "e", "a", "٣"];
  for (let i = 0; i < 1500; i++) {
    const n = Math.floor(rnd() * 12);
    let s = "";
    for (let j = 0; j < n; j++) s += pick(alphabet);
    texts.push(wrap({ net: s, vat: dollars(Math.floor(rnd() * 1e7)), gross: s.replace(/,/g, "") + ",00" + "5".repeat(Math.floor(rnd() * 3)) }));
  }
  // JSON numbers / odd types as amounts and header fields (raw text so both sides parse identical literals)
  const literals = ["107", "107.5", "1.005", "-0", "0", "1e21", "1e20", "1e16", "1e-7", "0.000001", "0.00001", "123.456", "12345678901234567890",
    "9007199254740993", "true", "false", "null", "[1, null, \"a\", [2, 3]]", "{\"a\": 1}", "\"\"", "\" \\u00a0\\u3000x\\u2028 \"", "\"\\u0085x\\u001c\"",
    "\"\\ufeffy\\u200b\"", "1.7976931348623157e308", "5e-324", "0.1", "100.0", "2.5e-5"];
  for (const l of literals) {
    const base = wrap({});
    texts.push(base.replace('"gross":"$ 1,00"', `"gross":${l}`));
    texts.push(base.replace('"invoice_no":"1"', `"invoice_no":${l}`));
    texts.push(base.replace('"net":"$ 1,00"', `"net":${l}`));
  }
  // fences, whitespace, broken JSON
  const body = wrap({ gross: "$ 8 825,67" });
  texts.push("```json\n" + body + "\n```", "```\n" + body + "```", "  ```JSON  " + body, "﻿" + body, " " + body + " ",
    "Here: ```json\n" + body + "\n``` done", "```json\n{\"a\":1}\n```", body + "x", body.slice(0, -1), "NaN", "{\"gross\": Infinity}",
    body.replace("{", "{\"gross\": 1, "), "[" + body + "]", "", "   ", "null", "{}");

  // full completions: every §2 file, fenced and re-tokenised at random boundaries with random logprobs
  const completions: unknown[] = [];
  const enc = new TextEncoder();
  for (const r of TD2_FILES) {
    completions.push(mockCompletion(r.file), mockCompletion(r.file, true));
    for (let k = 0; k < 20; k++) {
      const content = mockCompletion(r.file, rnd() < 0.3).choices[0].message.content;
      const toks = [];
      for (let i = 0; i < content.length; ) {
        const len = 1 + Math.floor(rnd() * 6);
        const t = content.slice(i, i + len);
        i += len;
        const lp = rnd() < 0.05 ? -9999 : -rnd() * rnd() * 2;
        toks.push(rnd() < 0.1 ? { token: t, logprob: lp } : { token: t, logprob: lp, bytes: Array.from(enc.encode(t)) });
      }
      completions.push({ choices: [{ message: { content }, logprobs: { content: toks } }], usage: { completion_tokens: toks.length } });
    }
  }
  // "gross": "" with the quotes merged into other tokens at every split point (must give no gross tokens)
  const empty = JSON.stringify({ invoice_no: "1", invoice_date: "2", seller: "s", client: "c", net: "$ 1,00", vat: "$ 0,00", gross: "" });
  for (let cut = 1; cut < empty.length; cut++) {
    for (const width of [1, 2, 3, 4, 6]) {
      const toks = [empty.slice(0, cut), empty.slice(cut, cut + width), empty.slice(cut + width)].filter((t) => t !== "");
      completions.push({
        choices: [{ message: { content: empty }, logprobs: { content: toks.map((t) => ({ token: t, logprob: -0.1, bytes: Array.from(enc.encode(t)) })) } }],
      });
    }
  }
  completions.push({}, { choices: [] }, { choices: [{ message: { content: "oops" } }] }, { choices: [{ message: { content: body }, logprobs: null }] });

  // rules: random values around every boundary
  const statuses = [];
  const around = [null, -1, 0, 1, 2, 10698, 10699, 10700, 10701, 10702, 999_999, 1_000_000, 1_000_001, 1_000_002];
  for (let i = 0; i < 3000; i++) {
    statuses.push({ net_c: pick([null, 0, 1, 10000, 934579]), vat_c: pick([null, 0, 700, 65420, 65421, 65422]), gross_c: pick(around), m: Math.floor(rnd() * 5) });
  }
  // report rows: every count mix with up to 40 rated items plus random large days
  const reports: { ok: number; warn: number; alert: number; invalid: number; error: number }[] = [];
  for (let d = 0; d <= 40; d++) {
    for (let ok = 0; ok <= d; ok++) reports.push({ ok, warn: d - ok - ((d - ok) >> 1), alert: (d - ok) >> 1, invalid: d % 3, error: d % 2 });
  }
  for (let i = 0; i < 500; i++) {
    const n = () => Math.floor(rnd() * 400);
    reports.push({ ok: n(), warn: n(), alert: n(), invalid: n(), error: n() });
  }
  return { texts, completions, statuses, reports };
}

function tsSide(v: ReturnType<typeof vectors>) {
  const safe = <T>(f: () => T) => {
    try {
      return f();
    } catch (e) {
      if (e instanceof BadJson) return { bad: true, raw: e.raw ?? null };
      throw e;
    }
  };
  return {
    texts: v.texts.map((t) => safe(() => parseFields(t))),
    completions: v.completions.map((c) => safe(() => parseCompletion(c))),
    statuses: v.statuses.map((a) => statusOf(a as Parameters<typeof statusOf>[0])),
    reports: v.reports.map((c) => buildRow("2026-12-18", "U1", c)),
  };
}

test("answer.ts / rules.ts and answer.py / rules.py give identical results", { skip: !hasPython && "python3 or ai/common not found" }, () => {
  const v = vectors();
  const ts = tsSide(v);
  const py = JSON.parse(
    execFileSync("python3", ["-I", "-B", "-c", PY, AI_COMMON], { input: JSON.stringify(v), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }),
  );
  for (let i = 0; i < v.texts.length; i++) assert.deepEqual(py.texts[i], ts.texts[i], `text #${i}: ${JSON.stringify(v.texts[i])}`);
  for (let i = 0; i < v.completions.length; i++) assert.deepEqual(py.completions[i], ts.completions[i], `completion #${i}`);
  for (let i = 0; i < v.reports.length; i++) assert.deepEqual(py.reports[i], ts.reports[i], `report ${JSON.stringify(v.reports[i])}`);
  if (process.env.BUG_MODE !== "1") {
    for (let i = 0; i < v.statuses.length; i++) assert.equal(py.statuses[i], ts.statuses[i], `status ${JSON.stringify(v.statuses[i])}`);
  }
  // sanity: the vectors really exercise both outcomes
  assert.ok(ts.texts.some((r) => "bad" in r) && ts.texts.some((r) => !("bad" in r)));
  assert.ok(ts.texts.filter((r) => !("bad" in r) && (r as { gross_c: number | null }).gross_c !== null).length > 100);
  assert.ok(new Set(ts.statuses).size === 4);
  assert.ok(ts.reports.some((r) => r.ok_rate === "NA") && ts.reports.some((r) => r.alert_flag === "red") && ts.reports.some((r) => r.alert_flag === "none" && r.ok_rate !== "NA"));
  const emptyGross = ts.completions.filter((c) => !("bad" in c) && c.raw.text.includes('"gross":""'));
  assert.ok(emptyGross.length > 100 && emptyGross.every((c) => !("bad" in c) && c.raw.logprobs.length === 0 && c.answer.conf_pct === 0));
});
