#!/usr/bin/env node
// D06 · เทียบผลรายข้อ BUG_MODE=0 (test/evidence/run/results-run1.json, run2) กับ BUG_MODE=1 (bughunt/results-bug1.json, bug2)
// ใช้: node test/evidence/bughunt/compare.mjs → bughunt/compare-run1-bug1.json
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); const app = path.resolve(here, '../../..');
function load(f) {
  const m = new Map(); if (!fs.existsSync(f)) return m;
  (function walk(ss) { for (const s of ss || []) { for (const sp of s.specs || []) for (const t of sp.tests) { const r = t.results.at(-1); if (r) m.set(sp.title.split(' ')[0], { title: sp.title, status: r.status }); } walk(s.suites); } })(JSON.parse(fs.readFileSync(f, 'utf8')).suites);
  return m;
}
const r1 = load(path.join(app, 'test/evidence/run/results-run1.json')), r2 = load(path.join(app, 'test/evidence/run/results-run2.json'));
const b1 = load(path.join(here, 'results-bug1.json')), b2 = load(path.join(here, 'results-bug2.json'));
const rows = [...b1.keys()].map((id) => ({ id, title: b1.get(id).title, bug0_run1: r1.get(id)?.status, bug0_run2: r2.get(id)?.status, bug1: b1.get(id).status, bug2: b2.get(id)?.status ?? null }));
const regress = rows.filter((r) => r.bug0_run1 === 'passed' && r.bug0_run2 === 'passed' && r.bug1 !== 'passed');
const out = { made_utc: new Date().toISOString(), total: rows.length, bug1_passed: rows.filter((r) => r.bug1 === 'passed').length, bug1_failed: rows.filter((r) => r.bug1 !== 'passed').map((r) => r.id), pass_in_bug0_fail_in_bug1: regress.map((r) => r.id), fail_in_both: rows.filter((r) => r.bug0_run1 !== 'passed' && r.bug1 !== 'passed').map((r) => r.id), fail_bug0_pass_bug1: rows.filter((r) => r.bug0_run1 !== 'passed' && r.bug1 === 'passed').map((r) => r.id), rows };
fs.writeFileSync(path.join(here, 'compare-run1-bug1.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ...out, rows: undefined }, null, 1));
