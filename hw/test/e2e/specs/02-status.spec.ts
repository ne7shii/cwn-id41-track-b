import { test } from '@playwright/test';
import { runTc } from '../lib/tc';
import { reset } from '../lib/api';
import { jpg, png, scan, type FP } from '../lib/files';
import { submitAndWait, expectRow, HEAD } from '../lib/flows';
import { logMark, waitLog } from '../lib/log';

// กลุ่ม 2 · สถานะ R1–R4 / G7 / mock (TEST-PLAN §3 · §4.1) · ทุกข้อ: P0 → P1 staff1 ปกติ → P2 → อ่านแถว

type One = { id: string; title: string; file: FP; status: string; cells: Record<string, string | RegExp>; notMock?: string[]; allMock?: boolean };

const minimum: One[] = [
  { id: 'TC-R1-1', title: 'R1 D=0 ต่ำกว่าเส้น → OK', file: jpg('n10000_v700_g10700_m0.jpg'), status: 'OK', cells: { 'D (¢)': '0' } },
  { id: 'TC-R1-2', title: 'R1 D=1 เท่ากับเส้น (ด้านเกิน) → OK', file: jpg('n10000_v700_g10701_m0.jpg'), status: 'OK', cells: { 'D (¢)': '1' } },
  { id: 'TC-R1-3', title: 'R1 D=2 สูงกว่าเส้น (ด้านเกิน) → ALERT', file: jpg('n10000_v700_g10702_m0.jpg'), status: 'ALERT', cells: { 'D (¢)': '2' } },
  { id: 'TC-R1-4', title: 'R1 D=2 ด้านขาด → ALERT', file: jpg('n10000_v700_g10698_m0.jpg'), status: 'ALERT', cells: { 'D (¢)': '2' } },
  { id: 'TC-R2-1', title: 'R2 gross_c 999,999 → OK', file: jpg('n934579_v65420_g999999_m0.jpg'), status: 'OK', cells: { ยอดรวม: '$9,999.99' } },
  { id: 'TC-R2-2', title: 'R2 gross_c 1,000,000 → WARN', file: jpg('n934579_v65421_g1000000_m0.jpg'), status: 'WARN', cells: { ยอดรวม: '$10,000.00' } },
  { id: 'TC-R2-3', title: 'R2 gross_c 1,000,001 → WARN', file: jpg('n934579_v65422_g1000001_m0.jpg'), status: 'WARN', cells: { ยอดรวม: '$10,000.01' } },
  { id: 'TC-R3-1', title: 'R3 M=0 → OK · หัวใบ 4 ช่อง MOCK', file: jpg('n10000_v700_g10700_m0.jpg'), status: 'OK', cells: { M: '0' }, allMock: true },
  { id: 'TC-R3-2', title: 'R3 M=1 (invoice_no null) → WARN', file: jpg('n10000_v700_g10700_m1.jpg'), status: 'WARN', cells: { M: '1' }, notMock: ['เลขที่'] },
  { id: 'TC-R3-3', title: 'R3 M=2 → ALERT', file: jpg('n10000_v700_g10700_m2.jpg'), status: 'ALERT', cells: { M: '2' }, notMock: ['เลขที่', 'วันที่'] },
  { id: 'TC-R4-1', title: 'R4 gross null → INVALID', file: jpg('n0_v0_g0_m0.jpg'), status: 'INVALID', cells: { ยอดรวม: '—', 'D (¢)': '—' } },
  { id: 'TC-R4-2', title: 'R4 gross_c 1 (เท่ากับเส้น) → OK', file: jpg('n1_v0_g1_m0.jpg'), status: 'OK', cells: { ยอดรวม: '$0.01' } },
  { id: 'TC-R4-3', title: 'R4 gross_c 2 → OK', file: jpg('n2_v0_g2_m0.jpg'), status: 'OK', cells: { ยอดรวม: '$0.02' } },
  { id: 'TC-PRI-1', title: 'G7 R2(WARN)+R3 M2(ALERT) → ALERT', file: jpg('n934579_v65421_g1000000_m2.jpg'), status: 'ALERT', cells: { M: '2', ยอดรวม: '$10,000.00' } },
  { id: 'TC-PRI-2', title: 'G7 R4(INVALID)+R3 M2(ALERT) → INVALID', file: jpg('n10000_v700_g0_m2.jpg'), status: 'INVALID', cells: { M: '2', ยอดรวม: '—' } },
  { id: 'TC-MOCK-1', title: 'ชื่อไม่ตรงรูปแบบ scan.jpg → ค่าตั้งต้น OK', file: scan(), status: 'OK', cells: { ยอดรวม: '$107.00', 'D (¢)': '0', M: '0' } },
  // §4.1
  { id: 'TC-R1-5', title: 'R1 D=1 ด้านขาด → OK', file: jpg('n10000_v700_g10699_m0.jpg'), status: 'OK', cells: { 'D (¢)': '1' } },
  { id: 'TC-PRI-3', title: 'G7 R2 WARN + R3 M1 WARN → WARN', file: jpg('n934579_v65421_g1000000_m1.jpg'), status: 'WARN', cells: { M: '1', ยอดรวม: '$10,000.00' } },
];

for (const c of minimum) {
  test(`${c.id} · ${c.title}`, async ({ page }, info) => {
    await runTc(page, info, `${c.id} · ${c.title}`, async (t) => {
      await reset();
      const { rows } = await submitAndWait(t, 'staff1', [c.file]);
      const row = rows.find((r) => r.item === c.file.name);
      expectRow(t, row, c.status, c.cells);
      if (c.allMock) for (const h of HEAD) t.check(`${c.file.name}: ${h}`, row?.cells[h], 'MOCK');
      if (c.notMock) for (const h of c.notMock) t.check(`${c.file.name}: ${h} ไม่ใช่ MOCK`, row?.cells[h], '≠ MOCK', row?.cells[h] !== 'MOCK');
    });
  });
}

test('TC-R3-4 · R3 M=3 และ M=4 → ALERT ทั้งคู่', async ({ page }, info) => {
  await runTc(page, info, 'TC-R3-4 · R3 M=3 และ M=4 → ALERT ทั้งคู่', async (t) => {
    await reset();
    const files = [jpg('n10000_v700_g10700_m3.jpg'), jpg('n10000_v700_g10700_m4.jpg')];
    const { rows } = await submitAndWait(t, 'staff1', files);
    const m3 = rows.find((r) => r.item === files[0].name);
    const m4 = rows.find((r) => r.item === files[1].name);
    expectRow(t, m3, 'ALERT', { M: '3' });
    expectRow(t, m4, 'ALERT', { M: '4' });
    for (const h of HEAD) t.check(`m4: ${h} ไม่ใช่ MOCK`, m4?.cells[h], '≠ MOCK', !!m4 && m4.cells[h] !== 'MOCK');
  });
});

test('TC-MOCK-2 · ส่วนต่อท้าย _a และ PNG จริง', async ({ page }, info) => {
  await runTc(page, info, 'TC-MOCK-2 · ส่วนต่อท้าย _a และ PNG จริง', async (t) => {
    await reset();
    const files = [jpg('n10000_v700_g10702_m0_a.jpg'), png('n10000_v700_g10700_m1.png')];
    const { rows } = await submitAndWait(t, 'staff1', files);
    expectRow(t, rows.find((r) => r.item === files[0].name), 'ALERT', { 'D (¢)': '2' });
    expectRow(t, rows.find((r) => r.item === files[1].name), 'WARN', { M: '1' });
  });
});

test('TC-ANS-1 · ทุกคอลัมน์และแอตทริบิวต์ของแถว + request id ในล็อก NGINX', async ({ page }, info) => {
  await runTc(page, info, 'TC-ANS-1 · ทุกคอลัมน์และแอตทริบิวต์ของแถว + request id ในล็อก NGINX', async (t) => {
    await reset();
    const mark = logMark();
    const files = [jpg('n10000_v700_g10702_m2.jpg'), jpg('n10000_v700_g0_m0.jpg')];
    const { rows } = await submitAndWait(t, 'staff1', files);
    const a = rows.find((r) => r.item === files[0].name);
    const b = rows.find((r) => r.item === files[1].name);
    expectRow(t, a, 'ALERT', { ก่อนภาษี: '$100.00', ภาษี: '$7.00', ยอดรวม: '$107.02', 'D (¢)': '2', M: '2', conf: /^90\s*%?$/ }, 'ใบแรก');
    t.check('ใบแรก: เลขที่ ไม่ใช่ MOCK (null)', a?.cells['เลขที่'], '≠ MOCK', !!a && a.cells['เลขที่'] !== 'MOCK');
    t.check('ใบแรก: วันที่ ไม่ใช่ MOCK (null)', a?.cells['วันที่'], '≠ MOCK', !!a && a.cells['วันที่'] !== 'MOCK');
    t.check('ใบแรก: ผู้ขาย', a?.cells['ผู้ขาย'], 'MOCK');
    t.check('ใบแรก: ผู้ซื้อ', a?.cells['ผู้ซื้อ'], 'MOCK');
    t.check('ใบแรก: data-gross-c', a?.grossC, '10702');
    t.check('ใบแรก: data-conf-pct', a?.confPct, '90');
    expectRow(t, b, 'INVALID', { ยอดรวม: '—' }, 'ใบที่สอง');
    const seqs = rows.map((r) => r.seq).sort();
    t.check('data-seq ของ 2 แถว = 1,2 (ไม่ซ้ำ)', seqs, ['1', '2']);
    const lines = await waitLog(mark, (l) => rows.every((r) => l.some((x) => x.requestId === r.requestId)));
    for (const [n, r] of [['ใบแรก', a], ['ใบที่สอง', b]] as const) {
      if (!r) continue;
      t.check(`${n}: data-item = ชื่อไฟล์`, r.item, n === 'ใบแรก' ? files[0].name : files[1].name);
      t.check(`${n}: data-unit`, r.unit, 'U1');
      t.check(`${n}: data-urgent`, r.urgent, 'false');
      t.check(`${n}: data-attempts`, r.attempts, '1');
      t.check(`${n}: data-upstream ลงท้าย :8001/:8002`, r.upstream, '/:800[12]$/', /:800[12]$/.test(r.upstream));
      t.check(`${n}: data-request-id 32 hex`, r.requestId, '/^[0-9a-f]{32}$/', /^[0-9a-f]{32}$/.test(r.requestId));
      const hit = lines.filter((l) => l.requestId === r.requestId);
      t.check(`${n}: request id พบใน nginx_access.log (status 200)`, hit.map((l) => l.status), ['200']);
    }
  });
});

test('TC-G7-1 · ชุดผสม 6 ใบ คิดสถานะอิสระ (INVALID > ALERT > WARN > OK)', async ({ page }, info) => {
  await runTc(page, info, 'TC-G7-1 · ชุดผสม 6 ใบ คิดสถานะอิสระ (INVALID > ALERT > WARN > OK)', async (t) => {
    await reset();
    const exp: [FP, string][] = [
      [jpg('n934579_v65421_g1000002_m0.jpg'), 'ALERT'], // R1 + R2
      [jpg('n10000_v700_g10702_m1.jpg'), 'ALERT'], // R1 + R3 M1
      [jpg('n10000_v700_g10700_m0_01.jpg'), 'OK'],
      [jpg('n10000_v700_g10700_m1_01.jpg'), 'WARN'],
      [jpg('n10000_v700_g10702_m0_01.jpg'), 'ALERT'],
      [jpg('n0_v0_g0_m0_01.jpg'), 'INVALID'],
    ];
    const { rows } = await submitAndWait(t, 'staff1', exp.map((e) => e[0]));
    for (const [f, s] of exp) expectRow(t, rows.find((r) => r.item === f.name), s);
  });
});
