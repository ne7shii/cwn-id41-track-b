import { test, type Page } from '@playwright/test';
import { runTc, type Tc } from '../lib/tc';
import { reset, api, postBatch, items } from '../lib/api';
import { OKf, many, fromFixture, pdf, fakeJpg, type FP } from '../lib/files';
import { uiLogin, uiSubmit, readRows, readSubmitMessages, waitRows, byIds } from '../lib/ui';
import { submitAndWait, expectRow } from '../lib/flows';

// กลุ่ม 3 · ส่งชุด G1 · G2 · G3 (TEST-PLAN §4.2)

/** ส่งชุดที่คาดว่าถูกปฏิเสธทาง UI แล้วตรวจ 400 · submit-error · ไม่บันทึกรายการ (นับทั้ง API และ /results) */
async function expectRejected(t: Tc, page: Page, files: FP[], opts: { urgent?: boolean; status?: number; errorHas?: (string | RegExp)[]; label: string }) {
  const st = await api('staff1');
  const before = (await items(st)).length;
  await page.goto('/submit');
  await t.step(`${opts.label}: ส่ง ${files.length} ใบ${opts.urgent ? ' (ด่วน)' : ''}`);
  const r = await uiSubmit(page, files, { urgent: opts.urgent });
  t.check(`${opts.label}: POST /api/batches status`, r.status, opts.status ?? 400);
  t.check(`${opts.label}: submit-error แสดง`, r.uiError ?? '(ไม่แสดง)', 'มีข้อความ', !!r.uiError);
  for (const h of opts.errorHas ?? []) {
    const ok = h instanceof RegExp ? h.test(r.uiError ?? '') : (r.uiError ?? '').includes(h);
    t.check(`${opts.label}: submit-error ระบุ ${h}`, r.uiError, String(h), ok);
  }
  await t.pause(1200);
  const after = (await items(st)).length;
  t.check(`${opts.label}: ไม่บันทึกรายการ (GET /api/items เท่าเดิม)`, after, before);
  await page.goto('/results');
  await page.waitForTimeout(1200);
  t.check(`${opts.label}: /results จำนวนแถวเท่าเดิม`, (await readRows(page)).length, before);
  return r;
}

test('TC-G1-1 · ชุด 30 ใบ → 201 · 30 แถว OK ภายใน 60 วินาที', async ({ page }, info) => {
  await runTc(page, info, 'TC-G1-1 · ชุด 30 ใบ → 201 · 30 แถว OK ภายใน 60 วินาที', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    await page.goto('/submit');
    const files = many(OKf, 30);
    await page.getByTestId('submit-files').setInputFiles(files);
    await t.step('ส่ง 30 ใบ (จับเวลาตั้งแต่กด submit-send)');
    const t0 = Date.now();
    const [resp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/batches') && r.request().method() === 'POST'),
      page.getByTestId('submit-send').click(),
    ]);
    const json = await resp.json().catch(() => null);
    const msg = await readSubmitMessages(page);
    t.check('POST /api/batches status', resp.status(), 201);
    t.check('ข้อความรับแล้ว 30 ใบ', msg.uiResult, 'มี "30"', /30/.test(msg.uiResult ?? ''));
    const ids = (json?.items ?? []).map((i: { id: number }) => i.id);
    t.check('จำนวนที่รับ', ids.length, 30);
    await page.goto('/results');
    await t.step('P2 รอ 30 แถวได้สถานะสุดท้าย');
    const rows = await waitRows(page, 30, byIds(ids), 60_000);
    const sec = (Date.now() - t0) / 1000;
    t.check('30 แถวได้สถานะสุดท้ายภายใน 60 วินาที', `${sec.toFixed(1)} s`, '≤ 60 s', sec <= 60);
    t.check('ทุกแถว OK/OK', rows.filter((r) => r.status === 'OK' && r.originalStatus === 'OK').length, 30);
    t.check('data-item ไม่ซ้ำกัน', new Set(rows.map((r) => r.item)).size, 30);
  });
});

test('TC-G1-2 · ชุด 31 ใบ → 400 · submit-error · 0 แถว', async ({ page }, info) => {
  await runTc(page, info, 'TC-G1-2 · ชุด 31 ใบ → 400 · submit-error · 0 แถว', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    await expectRejected(t, page, many(OKf, 31), { label: '31 ใบ', errorHas: ['30'] });
  });
});

test('TC-G1-3 · ชุด 0 ใบ → ปฏิเสธ · ชุด 1 ใบ → รับ', async ({ page }, info) => {
  await runTc(page, info, 'TC-G1-3 · ชุด 0 ใบ → ปฏิเสธ · ชุด 1 ใบ → รับ', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    await page.goto('/submit');
    await t.step('(ก) กด submit-send โดยไม่เลือกไฟล์');
    const posts: number[] = [];
    page.on('response', (r) => {
      if (r.url().includes('/api/batches') && r.request().method() === 'POST') posts.push(r.status());
    });
    await page.getByTestId('submit-send').click();
    const msg = await readSubmitMessages(page);
    t.check('(ก) submit-error แสดง', msg.uiError ?? '(ไม่แสดง)', 'มีข้อความ', !!msg.uiError);
    t.check('(ก) ไม่มีข้อความรับแล้ว', msg.uiResult, null);
    if (posts.length) t.check('(ก) ถ้าส่งถึง API ต้องได้ 400', posts, [400], posts.every((s) => s === 400));
    else t.note('(ก) หน้าเว็บปฏิเสธก่อนส่งถึง API (ไม่มี POST /api/batches)');
    await t.pause(1000);
    const st = await api('staff1');
    t.check('(ก) 0 แถว', (await items(st)).length, 0);
    const { rows } = await submitAndWait(t, 'staff1', [OKf('01')], { login: false });
    t.check('(ข) 1 แถว', rows.length, 1);
    expectRow(t, rows[0], 'OK', {}, '(ข) OKf');
  });
});

test('TC-G1-4 · ชุดว่าง (UI + API) → 400 · ชุด 29 ใบ → 201 · 29 แถว OK', async ({ page }, info) => {
  await runTc(page, info, 'TC-G1-4 · ชุดว่าง (UI + API) → 400 · ชุด 29 ใบ → 201 · 29 แถว OK', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    await page.goto('/submit');
    await t.step('ชุดว่าง 0 ใบทาง /submit');
    await page.getByTestId('submit-send').click();
    const msg = await readSubmitMessages(page);
    t.check('UI ชุดว่าง: submit-error แสดง', msg.uiError ?? '(ไม่แสดง)', 'มีข้อความ', !!msg.uiError);
    const st = await api('staff1');
    const r = await postBatch(st, []);
    t.check('API POST /api/batches ไม่มี files (staff1) status', r.status, 400);
    t.check('ชุดว่าง: ไม่บันทึก (0 แถว)', (await items(st)).length, 0);
    await t.pause(800);
    const { r: r29, rows } = await submitAndWait(t, 'staff1', many(OKf, 29), { login: false });
    t.check('ข้อความรับ 29 ใบ', r29.uiResult, 'มี "29"', /29/.test(r29.uiResult ?? ''));
    t.check('29 แถว OK/OK', rows.filter((x) => x.status === 'OK' && x.originalStatus === 'OK').length, 29);
    t.check('data-item ไม่ซ้ำ', new Set(rows.map((x) => x.item)).size, 29);
  });
});

test('TC-G2-1 · 5,242,879 และ 5,242,880 ไบต์ → รับ · 2 แถว OK', async ({ page }, info) => {
  await runTc(page, info, 'TC-G2-1 · 5,242,879 และ 5,242,880 ไบต์ → รับ · 2 แถว OK', async (t) => {
    await reset();
    const files = [fromFixture('n10000_v700_g10700_m0_5mbm1.jpg'), fromFixture('n10000_v700_g10700_m0_5mb.jpg')];
    t.check('ขนาดไฟล์ fixture', files.map((f) => f.buffer.length), [5242879, 5242880]);
    const { rows } = await submitAndWait(t, 'staff1', files);
    for (const f of files) expectRow(t, rows.find((r) => r.item === f.name), 'OK');
  });
});

test('TC-G2-2 · ไฟล์ 5,242,881 ไบต์ในชุด 3 ใบ → 400 ทั้งชุด · 0 แถว', async ({ page }, info) => {
  await runTc(page, info, 'TC-G2-2 · ไฟล์ 5,242,881 ไบต์ในชุด 3 ใบ → 400 ทั้งชุด · 0 แถว', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    const big = fromFixture('n10000_v700_g10700_m0_5mb1.jpg');
    t.check('ขนาดไฟล์ fixture', big.buffer.length, 5242881);
    await expectRejected(t, page, [big, OKf('01'), OKf('02')], { label: '5mb1 + OKf 2', errorHas: ['n10000_v700_g10700_m0_5mb1.jpg', '5 MB'] });
  });
});

test('TC-G2-3 · PDF จริง / fake.jpg (ข้อความ) → 400 ทั้งชุด · 0 แถว', async ({ page }, info) => {
  await runTc(page, info, 'TC-G2-3 · PDF จริง / fake.jpg (ข้อความ) → 400 ทั้งชุด · 0 แถว', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    await expectRejected(t, page, [pdf(), OKf('01')], { label: '(ก) invoice.pdf + OKf', errorHas: ['invoice.pdf', /JPG|PNG/] });
    await expectRejected(t, page, [fakeJpg(), OKf('02')], { label: '(ข) fake.jpg + OKf', errorHas: ['fake.jpg', /JPG|PNG/] });
  });
});

test('TC-G3-1 · ด่วน 4 · ด่วน 5 · ปกติ 1 → 201 · data-urgent ถูก', async ({ page }, info) => {
  await runTc(page, info, 'TC-G3-1 · ด่วน 4 · ด่วน 5 · ปกติ 1 → 201 · data-urgent ถูก', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    const ids: number[] = [];
    for (const [files, urgent] of [[many(OKf, 4, 'u'), true], [many(OKf, 5, 'u', 2, 5), true], [[OKf('n01')], false]] as const) {
      await page.goto('/submit');
      await t.step(`ส่ง${urgent ? 'ด่วน' : 'ปกติ'} ${files.length} ใบ`);
      const r = await uiSubmit(page, files as FP[], { urgent });
      t.check(`${urgent ? 'ด่วน' : 'ปกติ'} ${files.length} ใบ → status`, r.status, 201);
      ids.push(...(r.json?.items ?? []).map((i: { id: number }) => i.id));
      await t.pause(400);
    }
    await page.goto('/results');
    await t.step('P2 รอ 10 แถว');
    const rows = await waitRows(page, 10, byIds(ids));
    t.check('แถว data-urgent="true"', rows.filter((r) => r.urgent === 'true').map((r) => r.item).sort(), many(OKf, 9, 'u').map((f) => f.name).sort());
    t.check('แถว data-urgent="false"', rows.filter((r) => r.urgent === 'false').map((r) => r.item), ['n10000_v700_g10700_m0_n01.jpg']);
    t.check('ทุกแถว OK', rows.filter((r) => r.status === 'OK' && r.originalStatus === 'OK').length, 10);
  });
});

test('TC-G3-2 · ด่วน 6 → 400 · ปกติ 6 ใบเดิม → 201', async ({ page }, info) => {
  await runTc(page, info, 'TC-G3-2 · ด่วน 6 → 400 · ปกติ 6 ใบเดิม → 201', async (t) => {
    await reset();
    await uiLogin(page, 'staff1');
    const files = many(OKf, 6, 'u');
    await expectRejected(t, page, files, { urgent: true, label: 'ด่วน 6', errorHas: ['ชุดด่วนส่งได้ไม่เกิน 5 ใบ'] });
    const { rows } = await submitAndWait(t, 'staff1', files, { login: false, urgent: false });
    t.check('ปกติ 6: 6 แถว data-urgent="false"', rows.filter((r) => r.urgent === 'false').length, 6);
    t.check('ปกติ 6: ทุกแถว OK', rows.filter((r) => r.status === 'OK').length, 6);
  });
});
