#!/usr/bin/env node
// สร้างตารางผลรายข้อ + สรุป Exit Criteria จากผลรันดิบ (JSON reporter) แล้วแทนที่ช่วง AUTO ใน test/TEST-REPORT.md
// ใช้: node scripts/make-report.mjs [RUN_A=run1] [RUN_B=run2]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(here, '../../..');
const RUN_DIR = path.join(APP, 'test/evidence/run');
const REPORT = path.join(APP, 'test/TEST-REPORT.md');
const PLAN = path.join(APP, 'test/TEST-PLAN.md');
const A = process.argv[2] || 'run1';
const B = process.argv[3] || 'run2';

function load(label) {
  const f = path.join(RUN_DIR, `results-${label}.json`);
  if (!fs.existsSync(f)) return null;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const out = new Map();
  (function walk(suites) {
    for (const s of suites || []) {
      for (const sp of s.specs || []) {
        for (const t of sp.tests) {
          const r = t.results[t.results.length - 1];
          const id = sp.title.split(' ')[0];
          let checks = null;
          const ck = path.join(RUN_DIR, `checks-${label}`, `${id}.json`);
          if (fs.existsSync(ck)) checks = JSON.parse(fs.readFileSync(ck, 'utf8'));
          out.set(id, { id, title: sp.title, file: sp.file, status: r?.status ?? 'missing', duration: (r?.duration ?? 0) / 1000, error: r?.error?.message ?? null, checks });
        }
      }
      walk(s.suites);
    }
  })(j.suites);
  return { tests: out, stats: j.stats };
}

const planIds = fs
  .readFileSync(PLAN, 'utf8')
  .split('\n')
  .filter((l) => /^\| TC-/.test(l))
  .map((l) => l.match(/^\| (TC-[A-Z0-9]+-\d+)/)[1]);
const minimum = ['TC-R1-1', 'TC-R1-2', 'TC-R1-3', 'TC-R1-4', 'TC-R2-1', 'TC-R2-2', 'TC-R2-3', 'TC-R3-1', 'TC-R3-2', 'TC-R3-3', 'TC-R4-1', 'TC-R4-2', 'TC-R4-3', 'TC-PRI-1', 'TC-PRI-2', 'TC-MOCK-1'];
const ruleTc = planIds.filter((id) => /^TC-(R\d|PRI|G\d+)-/.test(id) || id === 'TC-MOCK-1' || id === 'TC-MOCK-2');

const a = load(A);
const b = load(B);
if (!a) throw new Error(`ไม่พบ results-${A}.json`);
const gifs = (() => {
  const f = path.join(RUN_DIR, `gif-summary-${A}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { files: {} };
})();
const triage = (() => {
  const f = path.join(RUN_DIR, `triage-${A}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
})();

const th = (s) => (s === 'passed' ? 'ผ่าน' : s === 'missing' ? '—' : 'ไม่ผ่าน');
const lines = [];
lines.push(`| # | Test Case | ผล ${A} | เวลา (s) | GIF | ขนาด GIF | ผล ${B} | ข้อตรวจผ่าน | ข้อที่ไม่ผ่าน / สาเหตุ |`);
lines.push('|---|---|---|---|---|---|---|---|---|');
planIds.forEach((id, i) => {
  const r = a.tests.get(id);
  const r2 = b?.tests.get(id);
  const g = gifs.files[id];
  const ch = r?.checks?.checks?.filter((c) => !c.info) ?? [];
  const failed = ch.filter((c) => !c.ok);
  let why = '';
  if (r && r.status !== 'passed') {
    const tri = triage[id];
    const detail = failed.map((c) => `${c.label} (คาด ${c.expected} · ได้ ${c.actual})`).join('; ') || (r.checks?.error ?? r.error ?? '').split('\n')[0];
    why = `${tri ? `**${tri.category}** · ` : ''}${detail.replace(/\|/g, '\\|').slice(0, 300)}`;
  }
  const gifCell = g?.file ? `[${path.basename(g.file)}](../${g.file})` : '(ไม่มี)';
  const gifInfo = g?.bytes ? `${(g.bytes / 1024).toFixed(0)} KB · ${g.len_s}s · ${g.fps} fps` : '—';
  lines.push(`| ${i + 1} | ${r?.title.replace(/\|/g, '\\|') ?? id} | ${th(r?.status ?? 'missing')} | ${r ? r.duration.toFixed(1) : '—'} | ${gifCell} | ${gifInfo} | ${b ? th(r2?.status ?? 'missing') : '—'} | ${ch.length - failed.length}/${ch.length} | ${why} |`);
});

const pass = (ids, run) => ids.filter((id) => run.tests.get(id)?.status === 'passed').length;
const totalA = planIds.length;
const passA = pass(planIds, a);
const passB = b ? pass(planIds, b) : null;
const same = b ? planIds.filter((id) => (a.tests.get(id)?.status === 'passed') === (b.tests.get(id)?.status === 'passed')).length : null;
const diff = b ? planIds.filter((id) => (a.tests.get(id)?.status === 'passed') !== (b.tests.get(id)?.status === 'passed')) : [];
const gifList = planIds.map((id) => gifs.files[id]).filter((g) => g?.bytes);
const gifTotal = gifList.reduce((s, g) => s + g.bytes, 0);
const gifOk = gifList.filter((g) => g.bytes <= 3 * 1024 * 1024 && g.len_s <= 20.05 && g.dims?.startsWith('960,')).length;
const gif10 = gifList.filter((g) => g.fps === 10).length;
const durA = (a.stats?.duration ?? 0) / 1000;
const durB = b ? (b.stats?.duration ?? 0) / 1000 : null;

const ec = [];
ec.push('| รหัส | เกณฑ์ | ผลจริง | สถานะ |');
ec.push('|---|---|---|---|');
const yes = (c) => (c ? '✅ ผ่าน' : '❌ ไม่ผ่าน');
ec.push(`| EC-1 | TC ขั้นต่ำ 16/16 | ${pass(minimum, a)}/16 | ${yes(pass(minimum, a) === 16)} |`);
ec.push(`| EC-2 | TC กติกา 59/59 | ${pass(ruleTc, a)}/${ruleTc.length} | ${yes(pass(ruleTc, a) === ruleTc.length)} |`);
ec.push(`| EC-3 | ทั้งหมด ≥ 95 % (≥ 70/73) | ${passA}/${totalA} (${((passA / totalA) * 100).toFixed(1)} %) | ${yes(passA >= Math.ceil(totalA * 0.95))} |`);
ec.push(`| EC-6 | FR 23/23 · BR 16/16 มี TC ที่รันจริงและมีผล | ทุก TC ใน Traceability ถูกรันและมีผล (${a.tests.size}/${totalA}) | ${yes(planIds.every((id) => a.tests.has(id)))} |`);
ec.push(`| EC-7 | GIF 73/73 · ≤ 20 s · ≤ 3 MB · กว้าง 960 · รวม ≤ 60 MB (เกณฑ์บล็อก D05 เข้มกว่าแผน 81 MB) | ${gifList.length}/${totalA} ไฟล์ · ตามเพดาน ${gifOk}/${gifList.length} · 10 fps ${gif10}/${gifList.length} · รวม ${(gifTotal / 1024 / 1024).toFixed(2)} MB | ${yes(gifList.length === totalA && gifOk === totalA && gifTotal <= 60 * 1024 * 1024)} |`);
ec.push(`| EC-8 | รัน 2 รอบผลรายข้อตรงกัน ≥ 97 % | ${b ? `${same}/${totalA} ตรงกัน${diff.length ? ` · ต่าง: ${diff.join(', ')}` : ''}` : 'ยังไม่รันรอบ 2'} | ${b ? yes(same >= Math.ceil(totalA * 0.97)) : '—'} |`);
ec.push(`| EC-9 | เวลารันทั้งชุด ≤ 20 นาที | ${A}: ${(durA / 60).toFixed(1)} นาที${durB !== null ? ` · ${B}: ${(durB / 60).toFixed(1)} นาที` : ''} | ${yes(durA <= 1200 && (durB === null || durB <= 1200))} |`);

const block = [
  `<!-- AUTO:START (สร้างโดย test/e2e/scripts/make-report.mjs ${new Date().toISOString()}) -->`,
  '',
  `### ตารางผลรายข้อ (${totalA} TC · ${A} = รอบหลักที่ใช้ทำ GIF · ${B} = รอบตรวจความนิ่ง)`,
  '',
  ...lines,
  '',
  `สรุป ${A}: ผ่าน **${passA}/${totalA}**${b ? ` · ${B}: ผ่าน **${passB}/${totalA}**` : ''} · GIF ${gifList.length} ไฟล์ รวม ${(gifTotal / 1024 / 1024).toFixed(2)} MB`,
  '',
  '### Exit Criteria ที่คำนวณจากผลรันดิบ',
  '',
  ...ec,
  '',
  '<!-- AUTO:END -->',
].join('\n');

let rep = fs.existsSync(REPORT) ? fs.readFileSync(REPORT, 'utf8') : '';
if (rep.includes('<!-- AUTO:START')) rep = rep.replace(/<!-- AUTO:START[\s\S]*?<!-- AUTO:END -->/, block);
else rep = rep + '\n' + block + '\n';
fs.writeFileSync(REPORT, rep);
fs.writeFileSync(path.join(RUN_DIR, `summary-${A}.json`), JSON.stringify({ run_a: A, run_b: b ? B : null, total: totalA, pass_a: passA, pass_b: passB, same, diff, gif_count: gifList.length, gif_total_bytes: gifTotal, dur_a_s: durA, dur_b_s: durB, failed_a: planIds.filter((id) => a.tests.get(id)?.status !== 'passed') }, null, 2));
console.log(`เขียน ${path.relative(APP, REPORT)} · ${A} ผ่าน ${passA}/${totalA}${b ? ` · ${B} ผ่าน ${passB}/${totalA} · ตรงกัน ${same}/${totalA}` : ''}`);
