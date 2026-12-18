import { test, type Page } from '@playwright/test';
import fs from 'node:fs';
import { runTc, type Tc } from '../lib/tc';
import { reset, api, postBatch, items, waitFinal, override, todayBkk, itemsStatus, reportCsv } from '../lib/api';
import { OKf, WARNf, ALERTf, INVf, ERRf, many, chunk, jpg, type FP } from '../lib/files';
import { uiLogin, readRows, waitRows, byIds, readReport, waitReport, gotoDenied, highlight, type Row } from '../lib/ui';
import { submitAndWait, expectRow } from '../lib/flows';

// กลุ่ม 5 · แก้ผล G8 · รายงาน G9/G10/G11 · สิทธิ์ G12 (TEST-PLAN §4.2)

type Exp = { total?: number; ok?: number; warn?: number; alert?: number; invalid?: number; error?: number; rate?: string; flag?: 'red' | 'none' };

/** P3 ส่งทาง API (ชุดละ ≤ 30) → P5 รอครบ (reviewer1) */
async function prep(files: FP[], user = 'staff1') {
  const st = await api(user);
  for (const c of chunk(files, 30)) {
    const r = await postBatch(st, c);
    if (r.status !== 201) throw new Error(`[P3] ส่ง ${c.length} ใบ ได้ ${r.status}`);
  }
  const rv = await api('reviewer1');
  return waitFinal(rv, files.length, { timeoutMs: 60_000 });
}

/** P5: reviewer1 เปิด /report แล้วอ่าน report-row[data-unit=U1] และ [data-unit=U2] */
async function openReport(t: Tc, page: Page, login = true) {
  if (login) await uiLogin(page, 'reviewer1');
  await page.goto('/report');
  await t.step('P5 อ่าน report-row');
  await page.locator('[data-testid=report-row][data-unit="U1"]').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(600);
}

async function rateColor(page: Page, unit: string) {
  return page.evaluate((u) => {
    const tr = document.querySelector(`[data-testid=report-row][data-unit="${u}"]`);
    const c = (tr?.querySelector('.rate') ?? tr?.lastElementChild) as HTMLElement | null;
    return c ? getComputedStyle(c).color : '';
  }, unit);
}
const isRed = (rgb: string) => {
  const m = rgb.match(/(\d+),\s*(\d+),\s*(\d+)/);
  return !!m && +m[1] > 150 && +m[2] < 110 && +m[3] < 110;
};

async function checkReport(t: Tc, page: Page, unit: string, e: Exp, label = '') {
  const rows = await waitReport(page, (rs) => {
    const r = rs.find((x) => x.unit === unit);
    return !!r && (e.total === undefined || r.total === String(e.total)) && (e.rate === undefined || r.okRate === e.rate);
  }, 5000);
  const r = rows.find((x) => x.unit === unit) ?? {};
  await highlight(page, `[data-testid=report-row][data-unit="${unit}"]`);
  const p = `${label}${unit}`;
  if (e.total !== undefined) t.check(`${p}: data-total`, r.total, String(e.total));
  if (e.ok !== undefined) t.check(`${p}: data-n-ok`, r.nOk, String(e.ok));
  if (e.warn !== undefined) t.check(`${p}: data-n-warn`, r.nWarn, String(e.warn));
  if (e.alert !== undefined) t.check(`${p}: data-n-alert`, r.nAlert, String(e.alert));
  if (e.invalid !== undefined) t.check(`${p}: data-n-invalid`, r.nInvalid, String(e.invalid));
  if (e.error !== undefined) t.check(`${p}: data-n-error`, r.nError, String(e.error));
  if (e.rate !== undefined) t.check(`${p}: data-ok-rate`, r.okRate, e.rate);
  if (e.flag !== undefined) {
    t.check(`${p}: data-alert`, r.alert, e.flag);
    const color = await rateColor(page, unit);
    t.check(`${p}: สีของอัตรา (${e.flag === 'red' ? 'แดง' : 'ไม่แดง'})`, color, e.flag === 'red' ? 'สีแดง' : 'ไม่ใช่สีแดง', e.flag === 'red' ? isRed(color) : !isRed(color));
  }
  return r;
}

/** P6 แก้ผลทาง UI (reviewer1 อยู่ที่ /results) · คืน response (ถ้ามี) + override-error + กล่องยังเปิดหรือไม่ */
async function uiOverride(t: Tc, page: Page, id: number | string, status: string, reason: string) {
  if (!new URL(page.url()).pathname.startsWith('/results')) await page.goto('/results');
  const row = page.locator(`[data-testid=result-row][data-id="${id}"]`);
  await row.waitFor({ timeout: 10_000 });
  await t.step(`P6 แก้ผล id ${id} → ${status} · เหตุผล "${reason}"`);
  await row.getByTestId('override-open').click();
  await page.getByTestId('override-status').selectOption(status);
  await page.getByTestId('override-reason').fill(reason);
  const respP = page
    .waitForResponse((r) => r.url().includes(`/api/items/${id}/override`) && r.request().method() === 'POST', { timeout: 4000 })
    .catch(() => null);
  await page.getByTestId('override-submit').click();
  const resp = await respP;
  let json: any = null;
  if (resp) json = await resp.json().catch(() => null);
  await page.waitForTimeout(600);
  const errLoc = page.getByTestId('override-error');
  const err = (await errLoc.isVisible().catch(() => false)) ? ((await errLoc.textContent()) ?? '').trim() : null;
  const open = await page.getByTestId('override-status').isVisible().catch(() => false);
  await t.pause(500);
  if (open) {
    const cancel = page.getByTestId('override-cancel');
    if (err && (await cancel.isVisible().catch(() => false))) await cancel.click();
    else if (err) await page.keyboard.press('Escape');
  }
  return { status: resp?.status() ?? null, json, err, open };
}

const rowById = async (page: Page, id: number | string) => (await readRows(page)).find((r) => String(r.id) === String(id));

// ---------- G8 ----------

test('TC-G8-1 · เหตุผล 9 ตัว → override-error · ไม่แก้', async ({ page }, info) => {
  await runTc(page, info, 'TC-G8-1 · เหตุผล 9 ตัว → override-error · ไม่แก้', async (t) => {
    await reset();
    const { ids } = await submitAndWait(t, 'staff1', [OKf('01')]);
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    const o = await uiOverride(t, page, ids[0], 'WARN', 'blurry-09');
    t.check('override-error แสดง', o.err ?? '(ไม่แสดง)', 'มีข้อความ (≥ 10 ตัวอักษร)', !!o.err && /10/.test(o.err));
    t.check('กล่องยังเปิด', o.open, true);
    if (o.status !== null) t.check('ถ้าส่งถึง API ต้องได้ 400', o.status, 400);
    await page.waitForTimeout(1200);
    const r = await rowById(page, ids[0]);
    t.check('แถวยัง data-status="OK"', r?.status, 'OK');
    t.check('แถวยัง data-original-status="OK"', r?.originalStatus, 'OK');
  });
});

test('TC-G8-2 · เหตุผล 10 ตัว → แก้ได้ · เก็บสถานะเดิม ผู้แก้ เวลา เหตุผล', async ({ page }, info) => {
  await runTc(page, info, 'TC-G8-2 · เหตุผล 10 ตัว → แก้ได้ · เก็บสถานะเดิม ผู้แก้ เวลา เหตุผล', async (t) => {
    await reset();
    const { ids } = await submitAndWait(t, 'staff1', [OKf('01')]);
    const id = ids[0];
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    await page.locator(`[data-testid=result-row][data-id="${id}"]`).waitFor();
    const before = (await rowById(page, id))!;
    const o = await uiOverride(t, page, id, 'WARN', 'blurry-010');
    t.check('POST override status', o.status, 200);
    t.check('ไม่มี override-error', o.err, null);
    t.check('กล่องปิด', o.open, false);
    const ov = o.json?.override ?? o.json ?? {};
    t.check('response: สถานะเดิม (old_status)', ov.old_status, 'OK');
    t.check('response: original_status', ov.original_status, 'OK');
    t.check('response: new_status', ov.new_status, 'WARN');
    t.check('response: ผู้แก้', ov.by, 'reviewer1');
    t.check('response: เหตุผล', ov.reason, 'blurry-010');
    const skew = Math.abs(Date.parse(ov.at ?? '') - Date.now()) / 1000;
    t.check('response: เวลาแก้ (ISO ห่าง ≤ 120 s)', ov.at, '≤ 120 s', Number.isFinite(skew) && skew <= 120);
    await page.waitForTimeout(1300);
    const after = (await rowById(page, id))!;
    t.check('แถว data-status', after?.status, 'WARN');
    t.check('แถว data-original-status', after?.originalStatus, 'OK');
    t.check('data-gross-c ไม่เปลี่ยน', after?.grossC, before.grossC);
    const keep = (r: Row) => Object.fromEntries(Object.entries(r.cells).filter(([k]) => !['สถานะ', 'แก้ผล'].includes(k)));
    t.check('ยอด · หัวใบ · conf ไม่เปลี่ยน', keep(after), keep(before));
    // เปิดผลใหม่ด้วยเซสชันใหม่ของ reviewer1
    await t.step('เซสชันใหม่ reviewer1 · reload /results + GET /api/items');
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    await page.locator(`[data-testid=result-row][data-id="${id}"]`).waitFor();
    const re = await rowById(page, id);
    await highlight(page, `[data-testid=result-row][data-id="${id}"]`);
    t.check('เซสชันใหม่: แถว WARN / เดิม OK', `${re?.status} / ${re?.originalStatus}`, 'WARN / OK');
    const rv = await api('reviewer1');
    const it = (await items(rv)).find((i) => i.id === id);
    t.check('API: status / original_status', `${it?.status} / ${it?.original_status}`, 'WARN / OK');
    t.check('API: gross_c ไม่เปลี่ยน', it?.gross_c, 10700);
    const h = (it?.override ?? {}) as Record<string, string>;
    t.check('API: override.by', h.by, 'reviewer1');
    t.check('API: override.reason', h.reason, 'blurry-010');
    t.check('API: override.old_status', h.old_status, 'OK');
    t.check('API: override.at = เวลาใน response', h.at, ov.at);
    t.check('API: n_overrides', it?.n_overrides, 1);
    t.note('ประวัติที่ API เปิดเผย: override ล่าสุด (old/new/original_status · by · at · reason) + n_overrides · ไม่มี endpoint ประวัติทุกครั้ง → ยืนยันได้เฉพาะครั้งล่าสุด');
    await t.pause(600);
  });
});

test('TC-G8-3 · เหตุผล 11 ตัว / ไทย 10 code point → รับ · ไทย 9 / 9 หลัง trim → ปฏิเสธ', async ({ page }, info) => {
  await runTc(page, info, 'TC-G8-3 · เหตุผล 11 ตัว / ไทย 10 code point → รับ · ไทย 9 / 9 หลัง trim → ปฏิเสธ', async (t) => {
    await reset();
    const { ids } = await submitAndWait(t, 'staff1', many(OKf, 4));
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    const cases: [string, boolean][] = [
      ['blurry-0011', true],
      ['ภาพเบลอมาก', true],
      ['ภาพเบลอมา', false],
      ['  abcdefghi  ', false],
    ];
    t.check('จำนวน code point ของเหตุผลไทย', [...'ภาพเบลอมาก'].length + '/' + [...'ภาพเบลอมา'].length, '10/9');
    for (let i = 0; i < cases.length; i++) {
      const [reason, accept] = cases[i];
      const o = await uiOverride(t, page, ids[i], 'WARN', reason);
      const label = JSON.stringify(reason);
      if (accept) {
        t.check(`${label}: รับ (200)`, o.status, 200);
        t.check(`${label}: ไม่มี override-error`, o.err, null);
      } else {
        t.check(`${label}: override-error แสดง`, o.err ?? '(ไม่แสดง)', 'มีข้อความ', !!o.err);
        if (o.status !== null) t.check(`${label}: API ปฏิเสธ (400)`, o.status, 400);
      }
      await page.waitForTimeout(1100);
      const r = await rowById(page, ids[i]);
      t.check(`${label}: แถว status/original`, `${r?.status}/${r?.originalStatus}`, accept ? 'WARN/OK' : 'OK/OK');
    }
  });
});

test('TC-G8-4 · สิทธิ์แก้ผล: staff/admin 403 · ไม่ล็อกอิน 401 · แถว ERROR แก้ไม่ได้ · ห้ามตั้ง ERROR', async ({ page }, info) => {
  await runTc(page, info, 'TC-G8-4 · สิทธิ์แก้ผล: staff/admin 403 · ไม่ล็อกอิน 401 · แถว ERROR แก้ไม่ได้ · ห้ามตั้ง ERROR', async (t) => {
    await reset();
    const { rows } = await submitAndWait(t, 'staff1', [OKf('01'), jpg('poison_x.jpg')]);
    const okRow = rows.find((r) => r.status === 'OK')!;
    const errRow = rows.find((r) => r.status === 'ERROR')!;
    t.check('เตรียม: มีแถว OK และ ERROR', `${okRow?.status}/${errRow?.status}`, 'OK/ERROR');
    await t.step('staff1 ดู /results');
    t.check('staff1 ไม่เห็น override-open', await page.getByTestId('override-open').count(), 0);
    const s1 = await api('staff1');
    const ad = await api('admin1');
    const anon = await api();
    t.check('API override ด้วย staff1', (await override(s1, okRow.id, 'WARN', 'reason-long-enough')).status, 403);
    t.check('API override ด้วย admin1', (await override(ad, okRow.id, 'WARN', 'reason-long-enough')).status, 403);
    t.check('API override ไม่ล็อกอิน', (await override(anon, okRow.id, 'WARN', 'reason-long-enough')).status, 401);
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    await page.locator(`[data-testid=result-row][data-id="${errRow.id}"]`).waitFor();
    await t.step('reviewer1: แถว ERROR ไม่มี override-open');
    await highlight(page, `[data-testid=result-row][data-id="${errRow.id}"]`);
    t.check('แถว ERROR ไม่มี override-open', await page.locator(`[data-testid=result-row][data-id="${errRow.id}"] [data-testid=override-open]`).count(), 0);
    await page.locator(`[data-testid=result-row][data-id="${okRow.id}"]`).getByTestId('override-open').click();
    const opts = await page.getByTestId('override-status').locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    t.check('override-status มีตัวเลือกเฉพาะ', opts, ['OK', 'WARN', 'ALERT', 'INVALID']);
    await t.pause(800);
    await page.getByTestId('override-cancel').click().catch(() => page.keyboard.press('Escape'));
    const rv = await api('reviewer1');
    const e1 = await override(rv, errRow.id, 'OK', 'reason-long-enough');
    t.check('API แก้แถว ERROR → 4xx', e1.status, '4xx', e1.status >= 400 && e1.status < 500);
    const e2 = await override(rv, okRow.id, 'ERROR', 'reason-long-enough');
    t.check('API ส่ง status:"ERROR" → 4xx', e2.status, '4xx', e2.status >= 400 && e2.status < 500);
    const after = await items(rv);
    t.check('แถว ERROR ยัง ERROR', after.find((i) => String(i.id) === String(errRow.id))?.status, 'ERROR');
    t.check('แถว OK ยัง OK', after.find((i) => String(i.id) === String(okRow.id))?.status, 'OK');
  });
});

// ---------- G9 / G10 / G11 ----------

test('TC-G9-1 · 4·0·1·3·2 → total 10 · 80.0 (ไม่นับ INVALID/ERROR) · U2 NA', async ({ page }, info) => {
  await runTc(page, info, 'TC-G9-1 · 4·0·1·3·2 → total 10 · 80.0 (ไม่นับ INVALID/ERROR) · U2 NA', async (t) => {
    await reset();
    await prep([...many(OKf, 4), ALERTf('01'), ...many(INVf, 3), ...many(ERRf, 2)]);
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 10, ok: 4, warn: 0, alert: 1, invalid: 3, error: 2, rate: '80.0', flag: 'none' });
    await checkReport(t, page, 'U2', { total: 0, rate: 'NA', flag: 'none' });
  });
});

test('TC-G9-2 · INVALID × 2 → NA · none', async ({ page }, info) => {
  await runTc(page, info, 'TC-G9-2 · INVALID × 2 → NA · none', async (t) => {
    await reset();
    await prep(many(INVf, 2));
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 2, invalid: 2, rate: 'NA', flag: 'none' });
  });
});

test('TC-G9-3 · 7 OK + 9 WARN → 43.8 (ปัดครึ่งขึ้น) · red', async ({ page }, info) => {
  await runTc(page, info, 'TC-G9-3 · 7 OK + 9 WARN → 43.8 (ปัดครึ่งขึ้น) · red', async (t) => {
    await reset();
    await prep([...many(OKf, 7), ...many(WARNf, 9)]);
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 16, ok: 7, warn: 9, rate: '43.8', flag: 'red' });
  });
});

test('TC-G9-4 · ใช้สถานะหลังแก้: ALERT→WARN 80.0 none · OK→ALERT 60.0 red', async ({ page }, info) => {
  await runTc(page, info, 'TC-G9-4 · ใช้สถานะหลังแก้: ALERT→WARN 80.0 none · OK→ALERT 60.0 red', async (t) => {
    await reset();
    const its = await prep([...many(OKf, 4), ALERTf('01')]);
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 5, ok: 4, alert: 1, rate: '80.0', flag: 'none' }, 'ก่อนแก้ ');
    const alertId = its.find((i) => i.status === 'ALERT')!.id;
    const okId = its.find((i) => i.status === 'OK')!.id;
    await page.goto('/results');
    t.check('แก้ ALERT → WARN', (await uiOverride(t, page, alertId, 'WARN', 'checked-by-reviewer')).status, 200);
    await page.goto('/report');
    await page.reload();
    await checkReport(t, page, 'U1', { ok: 4, warn: 1, alert: 0, rate: '80.0', flag: 'none' }, 'หลังแก้ครั้งที่ 1 ');
    await page.goto('/results');
    t.check('แก้ OK → ALERT', (await uiOverride(t, page, okId, 'ALERT', 'totals-mismatch')).status, 200);
    await page.goto('/report');
    await page.reload();
    await checkReport(t, page, 'U1', { ok: 3, warn: 1, alert: 1, rate: '60.0', flag: 'red' }, 'หลังแก้ครั้งที่ 2 ');
  });
});

test('TC-G9-5 · report-date ตั้งต้น = วันนี้ Asia/Bangkok · แยก U1/U2 · เมื่อวาน = 0', async ({ page }, info) => {
  await runTc(page, info, 'TC-G9-5 · report-date ตั้งต้น = วันนี้ Asia/Bangkok · แยก U1/U2 · เมื่อวาน = 0', async (t) => {
    await reset();
    await submitAndWait(t, 'staff1', [OKf('01')]);
    await submitAndWait(t, 'staff2', [WARNf('01')]);
    const rv = await api('reviewer1');
    await waitFinal(rv, 2);
    await openReport(t, page);
    const today = todayBkk();
    t.check('report-date ตั้งต้น = วันนี้ (Asia/Bangkok)', await page.getByTestId('report-date').inputValue(), today);
    t.check('จำนวน report-row', (await readReport(page)).length, 2);
    await checkReport(t, page, 'U1', { total: 1, rate: '100.0', flag: 'none' });
    await checkReport(t, page, 'U2', { total: 1, warn: 1, rate: '0.0', flag: 'red' });
    const yday = todayBkk(-1);
    await t.step(`เปลี่ยน report-date เป็น ${yday}`);
    await page.getByTestId('report-date').fill(yday);
    await waitReport(page, (rs) => rs.length > 0 && rs.every((r) => r.date === yday || r.total === '0'), 8000);
    await page.waitForTimeout(800);
    await checkReport(t, page, 'U1', { total: 0, rate: 'NA', flag: 'none' }, 'เมื่อวาน ');
    await checkReport(t, page, 'U2', { total: 0, rate: 'NA', flag: 'none' }, 'เมื่อวาน ');
  });
});

test('TC-G9-6 · ปัดครึ่งขึ้น 6.25 → 6.3 · 80.77 → 80.8 · แก้ OK→ALERT 4/0/1 → 3/0/2 = 60.0 red', async ({ page }, info) => {
  await runTc(page, info, 'TC-G9-6 · ปัดครึ่งขึ้น 6.25 → 6.3 · 80.77 → 80.8 · แก้ OK→ALERT 4/0/1 → 3/0/2 = 60.0 red', async (t) => {
    await reset();
    await prep([OKf('01'), ...many(WARNf, 15)]);
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 16, ok: 1, warn: 15, rate: '6.3', flag: 'red' }, '(ก) ');
    await reset();
    await prep([...many(OKf, 21), ...many(WARNf, 5)]);
    await page.reload();
    await checkReport(t, page, 'U1', { total: 26, ok: 21, warn: 5, rate: '80.8', flag: 'none' }, '(ข) ');
    await reset();
    const its = await prep([...many(OKf, 4), ALERTf('01')]);
    await page.reload();
    await checkReport(t, page, 'U1', { total: 5, rate: '80.0', flag: 'none' }, '(ค) ก่อนแก้ ');
    await page.goto('/results');
    t.check('แก้ OK → ALERT', (await uiOverride(t, page, its.find((i) => i.status === 'OK')!.id, 'ALERT', 'totals-mismatch')).status, 200);
    await page.goto('/report');
    await page.reload();
    await checkReport(t, page, 'U1', { ok: 3, warn: 0, alert: 2, rate: '60.0', flag: 'red' }, '(ค) หลังแก้ ');
  });
});

const g10data = (ok: number, warn: number) => [...many(OKf, ok, '', 3), ...many(WARNf, warn, '', 3)];

test('TC-G10-1 · 107 OK + 27 WARN → 79.9 · red', async ({ page }, info) => {
  await runTc(page, info, 'TC-G10-1 · 107 OK + 27 WARN → 79.9 · red', async (t) => {
    await reset();
    await prep(g10data(107, 27));
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 134, ok: 107, warn: 27, rate: '79.9', flag: 'red' });
  });
});

test('TC-G10-2 · 4 OK + 1 ALERT → 80.0 · none (เท่ากับเกณฑ์)', async ({ page }, info) => {
  await runTc(page, info, 'TC-G10-2 · 4 OK + 1 ALERT → 80.0 · none (เท่ากับเกณฑ์)', async (t) => {
    await reset();
    await prep([...many(OKf, 4), ALERTf('01')]);
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 5, ok: 4, alert: 1, rate: '80.0', flag: 'none' });
  });
});

test('TC-G10-3 · 109 OK + 27 WARN → 80.1 · none', async ({ page }, info) => {
  await runTc(page, info, 'TC-G10-3 · 109 OK + 27 WARN → 80.1 · none', async (t) => {
    await reset();
    await prep(g10data(109, 27));
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 136, ok: 109, warn: 27, rate: '80.1', flag: 'none' });
  });
});

test('TC-G10-4 · 79.9 red → แก้ WARN→OK 1 แถว → 80.6 · none', async ({ page }, info) => {
  await runTc(page, info, 'TC-G10-4 · 79.9 red → แก้ WARN→OK 1 แถว → 80.6 · none', async (t) => {
    await reset();
    const its = await prep(g10data(107, 27));
    t.markGif();
    await openReport(t, page);
    await checkReport(t, page, 'U1', { total: 134, rate: '79.9', flag: 'red' }, 'ก่อนแก้ ');
    await page.goto('/results');
    t.check('แก้ WARN → OK', (await uiOverride(t, page, its.find((i) => i.status === 'WARN')!.id, 'OK', 'verified-manually')).status, 200);
    await page.goto('/report');
    await page.reload();
    await checkReport(t, page, 'U1', { ok: 108, warn: 26, rate: '80.6', flag: 'none' }, 'หลังแก้ ');
  });
});

test('TC-G11-1 · ดาวน์โหลด CSV · หัวคอลัมน์ · 1 แถวต่อแผนก · ตรงกับ report-row', async ({ page }, info) => {
  await runTc(page, info, 'TC-G11-1 · ดาวน์โหลด CSV · หัวคอลัมน์ · 1 แถวต่อแผนก · ตรงกับ report-row', async (t) => {
    await reset();
    await prep([...many(OKf, 4), ALERTf('01'), ...many(INVf, 3), ...many(ERRf, 2)]);
    t.markGif();
    await openReport(t, page);
    const today = todayBkk();
    const rr = await readReport(page);
    await t.step('คลิก report-export-csv');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 10_000 }), page.getByTestId('report-export-csv').click()]);
    const csv = fs.readFileSync((await dl.path())!, 'utf8');
    const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== '');
    t.check('ชื่อไฟล์ที่ดาวน์โหลด', dl.suggestedFilename(), `มี ${today}`, dl.suggestedFilename().includes(today));
    t.check('บรรทัดแรก (หัวคอลัมน์)', lines[0], 'date,unit,total,ok,warn,alert,invalid,error,ok_rate');
    t.check('จำนวนบรรทัดข้อมูล (1 แถวต่อแผนก)', lines.length - 1, 2);
    t.check('แถว U1', lines.find((l) => l.split(',')[1] === 'U1'), `${today},U1,10,4,0,1,3,2,80.0`);
    t.check('แถว U2', lines.find((l) => l.split(',')[1] === 'U2'), `${today},U2,0,0,0,0,0,0,NA`);
    for (const u of ['U1', 'U2']) {
      const r = rr.find((x) => x.unit === u)!;
      const fromRow = [r?.date ?? today, u, r?.total, r?.nOk, r?.nWarn, r?.nAlert, r?.nInvalid, r?.nError, r?.okRate].join(',');
      t.check(`CSV ${u} ตรงกับแอตทริบิวต์ report-row`, lines.find((l) => l.split(',')[1] === u), fromRow);
    }
    await page.setContent(`<pre style="font:16px monospace;padding:16px">${csv.replace(/</g, '&lt;')}</pre>`);
    await t.pause(1200);
  });
});

// ---------- G12 ----------

test('TC-G12-1 · staff2 เห็นเฉพาะ U2 (หน้า + API) · staff1 เห็นเฉพาะ U1', async ({ page }, info) => {
  await runTc(page, info, 'TC-G12-1 · staff2 เห็นเฉพาะ U2 (หน้า + API) · staff1 เห็นเฉพาะ U1', async (t) => {
    await reset();
    await submitAndWait(t, 'staff1', many(OKf, 2));
    await submitAndWait(t, 'staff2', [WARNf('01')]);
    const rv = await api('reviewer1');
    await waitFinal(rv, 3);
    await page.goto('/results');
    await t.step('staff2 เปิด /results');
    await page.waitForTimeout(1200);
    const rows2 = await readRows(page);
    t.check('staff2: 1 แถว data-unit="U2"', rows2.map((r) => r.unit), ['U2']);
    const body = await page.locator('body').innerText();
    t.check('staff2: หน้าไม่มีชื่อไฟล์ของ U1', /n10000_v700_g10700_m0_0[12]\.jpg/.test(body), false);
    t.check('staff2: ไม่มี override-open', await page.getByTestId('override-open').count(), 0);
    const s2 = await api('staff2');
    const apiItems = await items(s2);
    t.check('staff2: GET /api/items เฉพาะ U2', apiItems.map((i) => `${i.unit}:${i.filename}`), ['U2:n10000_v700_g10700_m1_01.jpg']);
    await uiLogin(page, 'staff1');
    await page.goto('/results');
    await t.step('staff1 เปิด /results');
    await page.waitForTimeout(1200);
    const rows1 = await readRows(page);
    t.check('staff1: เฉพาะ 2 แถว U1', rows1.map((r) => r.unit), ['U1', 'U1']);
  });
});

test('TC-G12-2 · admin1: เฉพาะ /telemetry · ส่งงาน/CSV 403', async ({ page }, info) => {
  await runTc(page, info, 'TC-G12-2 · admin1: เฉพาะ /telemetry · ส่งงาน/CSV 403', async (t) => {
    await reset();
    await uiLogin(page, 'admin1');
    for (const p of ['/submit', '/results', '/report']) {
      await t.step(`admin1 เปิด ${p}`);
      const d = await gotoDenied(page, p);
      t.check(`admin1 เปิด ${p} → /login หรือ 403`, `${d.url} (${d.status})`, '/login… หรือ 403', d.denied);
      await t.pause(400);
    }
    await page.goto('/telemetry');
    await t.step('admin1 เปิด /telemetry');
    t.check('/telemetry เปิดได้', new URL(page.url()).pathname, '/telemetry');
    t.check('เห็น telemetry-pending', await page.getByTestId('telemetry-pending').isVisible().catch(() => false), true);
    const ad = await api('admin1');
    const r = await postBatch(ad, [OKf('01')]);
    t.check('POST /api/batches ด้วย admin1', r.status, 403);
    const rv = await api('reviewer1');
    t.check('ไม่มีแถวใหม่', (await items(rv)).length, 0);
    t.check('GET /api/report.csv ด้วย admin1', (await reportCsv(ad, todayBkk())).status, 403);
    await t.pause(600);
  });
});

test('TC-G12-3 · staff1 เปิด /telemetry /report ไม่ได้ · CSV 403', async ({ page }, info) => {
  await runTc(page, info, 'TC-G12-3 · staff1 เปิด /telemetry /report ไม่ได้ · CSV 403', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    for (const [p, tid] of [['/telemetry', 'telemetry-pending'], ['/report', 'report-row']]) {
      await t.step(`staff1 เปิด ${p}`);
      const d = await gotoDenied(page, p);
      t.check(`staff1 เปิด ${p} → /login หรือ 403`, `${d.url} (${d.status})`, '/login… หรือ 403', d.denied);
      t.check(`staff1 ไม่เห็น ${tid}`, await page.getByTestId(tid).count(), 0);
      await t.pause(500);
    }
    const s1 = await api('staff1');
    t.check('GET /api/report.csv ด้วย staff1', (await reportCsv(s1, todayBkk())).status, 403);
  });
});

test('TC-G12-4 · reviewer1 เห็นทุกแผนก แต่ส่งงาน/telemetry ไม่ได้ · ไม่ล็อกอิน → /login · 401', async ({ page }, info) => {
  await runTc(page, info, 'TC-G12-4 · reviewer1 เห็นทุกแผนก แต่ส่งงาน/telemetry ไม่ได้ · ไม่ล็อกอิน → /login · 401', async (t) => {
    await reset();
    await submitAndWait(t, 'staff1', [OKf('01')]);
    await submitAndWait(t, 'staff2', [OKf('02')]);
    await uiLogin(page, 'reviewer1');
    await page.goto('/results');
    await t.step('reviewer1 เปิด /results');
    await page.waitForTimeout(1200);
    const rows = await readRows(page);
    t.check('reviewer1 เห็นแถว U1 และ U2', [...new Set(rows.map((r) => r.unit))].sort(), ['U1', 'U2']);
    t.check('ทุกแถวมี override-open', rows.filter((r) => r.hasOverride).length, rows.length);
    for (const p of ['/submit', '/telemetry']) {
      const d = await gotoDenied(page, p);
      t.check(`reviewer1 เปิด ${p} → /login หรือ 403`, `${d.url} (${d.status})`, '/login… หรือ 403', d.denied);
      await t.pause(300);
    }
    const rv = await api('reviewer1');
    const n0 = (await items(rv)).length;
    t.check('POST /api/batches ด้วย reviewer1', (await postBatch(rv, [OKf('03')])).status, 403);
    t.check('ไม่มีใบใหม่ (GET /api/items เท่าเดิม)', (await items(rv)).length, n0);
    await page.context().clearCookies();
    for (const p of ['/submit', '/results', '/report', '/telemetry']) {
      await t.step(`ไม่ล็อกอิน เปิด ${p}`);
      await page.goto(p);
      t.check(`ไม่ล็อกอิน ${p} → /login`, new URL(page.url()).pathname, '/login');
      await t.pause(300);
    }
    const anon = await api();
    t.check('ไม่ล็อกอิน GET /api/items', (await itemsStatus(anon)).status, 401);
  });
});
