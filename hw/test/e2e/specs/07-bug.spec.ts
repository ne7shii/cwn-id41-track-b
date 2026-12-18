import { test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { runTc, type Tc } from '../lib/tc';
import { reset, api, postBatch, waitFinal, dispatcher, fillNormal, type Item } from '../lib/api';
import { OKf, jpg, many, type FP } from '../lib/files';
import { EXPECT_BUGS, RUN_DIR, RUN_LABEL, BUG_MODE } from '../lib/env';

// กลุ่ม 7 · TC-BUG-1 probe 8 กติกา (R1–R4 · G3–G6) · ผลคาดตามเอกสารทั้ง 2 โหมด
// EXPECT_BUGS=0 (ค่าตั้งต้น · BUG_MODE=0): ต้องไม่ผ่าน 0/8 · EXPECT_BUGS=1 (BUG_MODE=1 · D5): เป้า V17 ≥ 3/8

type Point = { point: string; expected: string; actual: string; ok: boolean };
type Rule = { rule: string; points: Point[]; error: string | null };

async function statusProbe(files: [FP, string][]): Promise<Point[]> {
  await reset();
  const st = await api('staff1');
  const r = await postBatch(st, files.map((f) => f[0]));
  if (r.status !== 201) return [{ point: 'ส่งชุด probe', expected: '201', actual: String(r.status), ok: false }];
  const its = await waitFinal(await api('reviewer1'), files.length);
  return files.map(([f, exp]) => {
    const it = its.find((i) => i.filename === f.name);
    const act = it ? it.status : '(ไม่พบ)';
    return { point: `${f.name.replace(/\.jpg$/, '')} → ${exp}`, expected: exp, actual: act, ok: act === exp };
  });
}

const probes: [string, () => Promise<Point[]>][] = [
  ['R1', () => statusProbe([[jpg('n10000_v700_g10701_m0.jpg'), 'OK'], [jpg('n10000_v700_g10702_m0.jpg'), 'ALERT'], [jpg('n10000_v700_g10698_m0.jpg'), 'ALERT']])],
  ['R2', () => statusProbe([[jpg('n934579_v65420_g999999_m0.jpg'), 'OK'], [jpg('n934579_v65421_g1000000_m0.jpg'), 'WARN'], [jpg('n934579_v65422_g1000001_m0.jpg'), 'WARN']])],
  ['R3', () => statusProbe([[jpg('n10000_v700_g10700_m1.jpg'), 'WARN'], [jpg('n10000_v700_g10700_m2.jpg'), 'ALERT']])],
  ['R4', () => statusProbe([[jpg('n0_v0_g0_m0.jpg'), 'INVALID'], [jpg('n1_v0_g1_m0.jpg'), 'OK'], [jpg('n2_v0_g2_m0.jpg'), 'OK']])],
  [
    'G3',
    async () => {
      await reset();
      const st = await api('staff1');
      const a = await postBatch(st, many(OKf, 5, 'u'), true);
      const b = await postBatch(st, many(OKf, 6, 'v'), true);
      const its = a.status === 201 ? await waitFinal(await api('reviewer1'), 5) : [];
      return [
        { point: 'ด่วน 5 → 201', expected: '201', actual: String(a.status), ok: a.status === 201 },
        { point: 'ด่วน 6 → 400', expected: '400', actual: String(b.status), ok: b.status === 400 },
        { point: 'ด่วน 5: data-urgent=true ครบ', expected: '5', actual: String(its.filter((i) => i.urgent === true).length), ok: its.filter((i) => i.urgent === true).length === 5 },
      ];
    },
  ],
  [
    'G4',
    async () => {
      await reset();
      await dispatcher(true);
      const st = await api('staff1');
      const s = [await postBatch(st, many(OKf, 10, 'n')), await postBatch(st, many(OKf, 5, 'u'), true), await postBatch(st, many(OKf, 5, 'u', 2, 6), true)];
      await dispatcher(false);
      const its = (await waitFinal(await api('reviewer1'), 20)).sort((x: Item, y: Item) => (x.seq ?? 0) - (y.seq ?? 0));
      const pat = its.map((i) => (i.urgent ? 'U' : 'N')).join('');
      return [
        { point: 'ส่ง 3 ชุด', expected: '201,201,201', actual: s.map((x) => x.status).join(','), ok: s.every((x) => x.status === 201) },
        { point: 'รูปแบบ seq 1–20', expected: 'UUUUNUUUUNUUNNNNNNNN', actual: pat, ok: pat === 'UUUUNUUUUNUUNNNNNNNN' },
      ];
    },
  ],
  [
    'G5',
    async () => {
      await reset();
      const st = await api('staff1');
      const f = [jpg('n10000_v700_g10702_m0_fail2.jpg'), jpg('poison_x.jpg')];
      const r = await postBatch(st, f);
      if (r.status !== 201) return [{ point: 'ส่งชุด probe', expected: '201', actual: String(r.status), ok: false }];
      const its = await waitFinal(await api('reviewer1'), 2);
      const a = its.find((i) => i.filename === f[0].name);
      const b = its.find((i) => i.filename === f[1].name);
      return [
        { point: 'fail2 → ALERT/3', expected: 'ALERT/3', actual: `${a?.status}/${a?.attempts}`, ok: `${a?.status}/${a?.attempts}` === 'ALERT/3' },
        { point: 'poison → ERROR/3', expected: 'ERROR/3', actual: `${b?.status}/${b?.attempts}`, ok: `${b?.status}/${b?.attempts}` === 'ERROR/3' },
      ];
    },
  ],
  [
    'G6',
    async () => {
      await reset();
      await dispatcher(true);
      const st = await api('staff1');
      await fillNormal(st, 199, 'p');
      const a = await postBatch(st, [OKf('x1')]);
      const b = await postBatch(st, [OKf('x2')]);
      await dispatcher(false);
      return [
        { point: 'P 199 + 1 → 201', expected: '201', actual: String(a.status), ok: a.status === 201 },
        { point: 'P 200 + 1 → 429 · Retry-After 60', expected: '429 · 60', actual: `${b.status} · ${b.headers['retry-after']}`, ok: b.status === 429 && b.headers['retry-after'] === '60' },
      ];
    },
  ],
];

test('TC-BUG-1 · probe 8 กติกา (R1–R4 · G3–G6) · BUG_MODE=0 ต้องไม่ผ่าน 0/8', async ({ page }, info) => {
  test.setTimeout(120_000);
  await runTc(page, info, 'TC-BUG-1 · probe 8 กติกา (R1–R4 · G3–G6) · BUG_MODE=0 ต้องไม่ผ่าน 0/8', async (t: Tc) => {
    const rules: Rule[] = [];
    for (const [rule, fn] of probes) {
      await t.live(`probe ${rule}`);
      try {
        rules.push({ rule, points: await fn(), error: null });
      } catch (e) {
        // ปัญหาสคริปต์/ระบบทดสอบ (P0 ล้ม · timeout) แยกจากบั๊กจริง
        rules.push({ rule, points: [], error: (e as Error).message });
        await dispatcher(false).catch(() => {});
      }
      const r = rules[rules.length - 1];
      const bad = r.points.filter((p) => !p.ok);
      const label = `${rule}: ${r.points.map((p) => p.point).join(' · ') || '(probe ล้ม)'}`;
      const actual = r.error ? `ระบบทดสอบผิดพลาด: ${r.error}` : bad.length ? bad.map((p) => `${p.point} ได้ ${p.actual}`).join(' · ') : 'ผ่านทุกจุด';
      if (EXPECT_BUGS) t.info(label, actual, 'ผ่านทุกจุด (ตามเอกสาร)', !r.error && bad.length === 0);
      else t.check(label, actual, 'ผ่านทุกจุด (ตามเอกสาร)', !r.error && bad.length === 0);
    }
    const failedRules = rules.filter((r) => !r.error && r.points.some((p) => !p.ok)).map((r) => r.rule);
    const errored = rules.filter((r) => r.error).map((r) => r.rule);
    t.check('probe ที่ระบบทดสอบผิดพลาด (ไม่นับเป็นบั๊ก)', errored, []);
    if (EXPECT_BUGS) t.check('กติกาที่ไม่ผ่าน (V17 ≥ 3/8)', `${failedRules.length}/8 ${failedRules.join(',')}`, '≥ 3/8', failedRules.length >= 3);
    else t.check('กติกาที่ไม่ผ่าน (BUG_MODE=0)', `${failedRules.length}/8 ${failedRules.join(',')}`, '0/8', failedRules.length === 0);
    const out = { run: RUN_LABEL, bug_mode_in_env_file: BUG_MODE, expect_bugs: EXPECT_BUGS, at_utc: new Date().toISOString(), failed_rules: failedRules, errored_rules: errored, rules };
    fs.mkdirSync(RUN_DIR, { recursive: true });
    fs.writeFileSync(path.join(RUN_DIR, `tc-bug-1-probe-${RUN_LABEL}.json`), JSON.stringify(out, null, 2));
    t.note(`ผลราย probe: ${path.join(RUN_DIR, `tc-bug-1-probe-${RUN_LABEL}.json`)}`);
  });
});
