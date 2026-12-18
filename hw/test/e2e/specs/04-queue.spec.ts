import { test, type Page } from '@playwright/test';
import { runTc, type Tc } from '../lib/tc';
import { reset, api, postBatch, items, waitFinal, dispatcher, fillNormal, telemetry } from '../lib/api';
import { OKf, jpg, many, type FP } from '../lib/files';
import { uiLogin, uiSubmit, readRows, waitRows, byIds, readTelemetry, highlight, type Row } from '../lib/ui';
import { submitAndWait, expectRow } from '../lib/flows';
import { logMark, waitLog } from '../lib/log';

// กลุ่ม 4 · คิว G4 · G5 · G6 · /results (TEST-PLAN §4.2 · §4.3)

const kind = (r: Row) => (r.urgent === 'true' ? 'U' : 'N');
const bySeq = (rows: Row[]) => [...rows].sort((a, b) => Number(a.seq) - Number(b.seq));
const retryAfter = (p: number, n: number) => Math.max(60, Math.ceil((p + n - 200) / 8) * 60);

/** G4: หยุด → ส่งตามลำดับทาง API → ดู /results ก่อนเปิด → เปิด → เรียงตาม data-seq */
async function g4(t: Tc, page: Page, batches: { files: FP[]; urgent: boolean }[]) {
  await reset();
  await dispatcher(true);
  const st = await api('staff1');
  const ids: number[] = [];
  for (const b of batches) {
    const r = await postBatch(st, b.files, b.urgent);
    t.check(`ส่ง${b.urgent ? 'ด่วน' : 'ปกติ'} ${b.files.length} ใบ (${b.files[0].name.replace(/^.*_m0_/, '')}…)`, r.status, 201);
    ids.push(...(r.json?.items ?? []).map((i: { id: number }) => i.id));
  }
  const total = batches.reduce((a, b) => a + b.files.length, 0);
  await uiLogin(page, 'staff1');
  await page.goto('/results');
  await t.step('ก่อนเปิด Dispatcher: ทุกแถว QUEUED');
  await page.waitForTimeout(1200);
  const before = (await readRows(page)).filter(byIds(ids));
  t.check(`ก่อนเปิด: ${total} แถว QUEUED`, before.filter((r) => r.status === 'QUEUED').length, total);
  t.check('ก่อนเปิด: data-seq ว่างทุกแถว', before.filter((r) => (r.seq ?? '') !== '').length, 0);
  t.check('ก่อนเปิด: data-attempts="0" ทุกแถว', before.filter((r) => r.attempts === '0').length, total);
  await t.pause(800);
  await dispatcher(false);
  await t.step('เปิด Dispatcher → P2 → เรียงตาม data-seq');
  const rows = bySeq(await waitRows(page, total, byIds(ids)));
  await t.pause(800);
  const seqs = rows.map((r) => Number(r.seq));
  t.check(`data-seq = 1..${total} ไม่ซ้ำ ไม่ขาด`, seqs, Array.from({ length: total }, (_, i) => i + 1));
  return rows;
}

test('TC-G4-1 · ปกติ 10 → ด่วน 5 → ด่วน 5: ลำดับ 4:1 (V9)', async ({ page }, info) => {
  await runTc(page, info, 'TC-G4-1 · ปกติ 10 → ด่วน 5 → ด่วน 5: ลำดับ 4:1 (V9)', async (t) => {
    const rows = await g4(t, page, [
      { files: many(OKf, 10, 'n'), urgent: false },
      { files: many(OKf, 5, 'u'), urgent: true },
      { files: many(OKf, 5, 'u', 2, 6), urgent: true },
    ]);
    const pattern = rows.map(kind).join('');
    t.check('รูปแบบ seq 1–20 (U=ด่วน N=ปกติ)', pattern, 'UUUUNUUUUNUUNNNNNNNN');
    // ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ
    let streak = 0;
    let bad = 0;
    rows.forEach((r, i) => {
      streak = kind(r) === 'U' ? streak + 1 : 0;
      if (streak > 4 && rows.slice(i + 1).some((x) => kind(x) === 'N')) bad++;
    });
    t.check('ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ', bad, 0);
    const third = rows.filter((r) => kind(r) === 'N')[2];
    t.check('ด่วนทุกใบ seq < ปกติใบที่ 3', Math.max(...rows.filter((r) => kind(r) === 'U').map((r) => Number(r.seq))), `< ${third?.seq}`, rows.filter((r) => kind(r) === 'U').every((r) => Number(r.seq) < Number(third?.seq)));
    t.check('ปกติเรียงตามเวลารับ _n01→_n10', rows.filter((r) => kind(r) === 'N').map((r) => r.item), many(OKf, 10, 'n').map((f) => f.name));
    t.check('ด่วนเรียงตามเวลารับ _u01→_u10', rows.filter((r) => kind(r) === 'U').map((r) => r.item), many(OKf, 10, 'u').map((f) => f.name));
  });
});

test('TC-G4-2 · ด่วน 5 + ด่วน 5 ไม่มีปกติ → seq 1–10 ด่วนทั้งหมด', async ({ page }, info) => {
  await runTc(page, info, 'TC-G4-2 · ด่วน 5 + ด่วน 5 ไม่มีปกติ → seq 1–10 ด่วนทั้งหมด', async (t) => {
    const rows = await g4(t, page, [
      { files: many(OKf, 5, 'u'), urgent: true },
      { files: many(OKf, 5, 'u', 2, 6), urgent: true },
    ]);
    t.check('รูปแบบ seq 1–10', rows.map(kind).join(''), 'UUUUUUUUUU');
    t.check('เรียง _u01→_u10', rows.map((r) => r.item), many(OKf, 10, 'u').map((f) => f.name));
  });
});

test('TC-G4-3 · ปกติ 2 → ด่วน 3 → seq 1–3 ด่วน · 4–5 ปกติ', async ({ page }, info) => {
  await runTc(page, info, 'TC-G4-3 · ปกติ 2 → ด่วน 3 → seq 1–3 ด่วน · 4–5 ปกติ', async (t) => {
    const rows = await g4(t, page, [
      { files: many(OKf, 2, 'n'), urgent: false },
      { files: many(OKf, 3, 'u'), urgent: true },
    ]);
    t.check('รูปแบบ seq 1–5', rows.map(kind).join(''), 'UUUNN');
  });
});

test('TC-G5-1 · fail2 → ALERT/3 · poison → ERROR/3 · ปกติ OK/1 · ไม่มีครั้งที่ 4 (V10)', async ({ page }, info) => {
  await runTc(page, info, 'TC-G5-1 · fail2 → ALERT/3 · poison → ERROR/3 · ปกติ OK/1 · ไม่มีครั้งที่ 4 (V10)', async (t) => {
    await reset();
    const mark = logMark();
    const files = [jpg('n10000_v700_g10702_m0_fail2.jpg'), jpg('poison_x.jpg'), jpg('n10000_v700_g10700_m0.jpg')];
    const { ids, rows } = await submitAndWait(t, 'staff1', files);
    const get = (rs: Row[], n: string) => rs.find((r) => r.item === n);
    expectRow(t, get(rows, files[0].name), 'ALERT', {}, 'fail2');
    t.check('fail2: data-attempts', get(rows, files[0].name)?.attempts, '3');
    expectRow(t, get(rows, files[1].name), 'ERROR', {}, 'poison');
    t.check('poison: data-attempts', get(rows, files[1].name)?.attempts, '3');
    expectRow(t, get(rows, files[2].name), 'OK', {}, 'ปกติ');
    t.check('ปกติ: data-attempts', get(rows, files[2].name)?.attempts, '1');
    t.check('data-seq เป็น 1–3 (ลองซ้ำไม่ได้ seq ใหม่)', rows.map((r) => r.seq).sort(), ['1', '2', '3']);
    await t.step('รอเพิ่ม 5 วินาที แล้วอ่านซ้ำ');
    await page.waitForTimeout(5000);
    const again = (await readRows(page)).filter(byIds(ids));
    t.check('attempts ไม่เปลี่ยนหลังรอ 5 วินาที', again.map((r) => `${r.item}=${r.attempts}`).sort(), rows.map((r) => `${r.item}=${r.attempts}`).sort());
    const lines = (await waitLog(mark, (l) => l.length >= 7)).filter((l) => l.uri.includes('/v1/chat/completions'));
    t.check('ล็อกใหม่: status 500 = 5 บรรทัด (poison 3 + fail2 2)', lines.filter((l) => l.status === '500').length, 5);
    t.check('ล็อกใหม่: status 200 = 2 บรรทัด', lines.filter((l) => l.status === '200').length, 2);
    t.check('ล็อกใหม่: รวม 7 คำขอ (ไม่มีครั้งที่ 4)', lines.length, 7);
  });
});

test('TC-G5-2 · poison ได้ ERROR แล้วส่งไฟล์เดิมเป็นชุดใหม่ได้', async ({ page }, info) => {
  await runTc(page, info, 'TC-G5-2 · poison ได้ ERROR แล้วส่งไฟล์เดิมเป็นชุดใหม่ได้', async (t) => {
    await reset();
    const f = jpg('poison_x.jpg');
    const first = await submitAndWait(t, 'staff1', [f]);
    expectRow(t, first.rows[0], 'ERROR', {}, 'แถวเดิม');
    t.check('แถวเดิม attempts', first.rows[0]?.attempts, '3');
    await page.goto('/submit');
    const second = await submitAndWait(t, 'staff1', [f], { login: false });
    t.check('ชุดใหม่ได้ 201', second.r.status, 201);
    const all = (await readRows(page)).filter((r) => r.item === f.name);
    t.check('มี 2 แถว data-item="poison_x.jpg" ต่าง data-id', new Set(all.map((r) => r.id)).size, 2);
    const old = all.find((r) => String(r.id) === String(first.ids[0]));
    const neu = all.find((r) => String(r.id) === String(second.ids[0]));
    t.check('แถวเดิมยัง ERROR/3', `${old?.status}/${old?.attempts}`, 'ERROR/3');
    t.check('แถวใหม่จบ ERROR/3', `${neu?.status}/${neu?.attempts}`, 'ERROR/3');
  });
});

async function adminPending(t: Tc, page: Page, label: string) {
  await uiLogin(page, 'admin1');
  await page.goto('/telemetry');
  await t.step(`admin1 อ่าน telemetry-pending (${label})`);
  await page.waitForTimeout(1300);
  const tel = await readTelemetry(page);
  await highlight(page, '[data-testid=telemetry-pending]');
  await t.pause(700);
  return Number(tel.pending);
}

test('TC-G6-1 · P 180 + 19 → 201 (199) · + 1 ทาง UI → 201 (200)', async ({ page }, info) => {
  await runTc(page, info, 'TC-G6-1 · P 180 + 19 → 201 (199) · + 1 ทาง UI → 201 (200)', async (t) => {
    await reset();
    await dispatcher(true);
    const st = await api('staff1');
    await fillNormal(st, 180, 'p');
    t.check('+19 (P + n = 199) status', (await postBatch(st, many(OKf, 19, 'q'))).status, 201);
    t.markGif();
    t.check('telemetry-pending หลัง +19', await adminPending(t, page, 'P=199'), 199);
    await uiLogin(page, 'staff1');
    await page.goto('/submit');
    await t.step('staff1 ส่ง 1 ใบทาง UI (P + n = 200)');
    const r = await uiSubmit(page, [OKf('r01')]);
    t.check('+1 ทาง UI (P + n = 200) status', r.status, 201);
    await t.pause(800);
    t.check('telemetry-pending หลัง +1', await adminPending(t, page, 'P=200'), 200);
  });
});

test('TC-G6-2 · P 200 + 1 ทาง UI → 429 · Retry-After 60 · ไม่บันทึก (V11)', async ({ page }, info) => {
  await runTc(page, info, 'TC-G6-2 · P 200 + 1 ทาง UI → 429 · Retry-After 60 · ไม่บันทึก (V11)', async (t) => {
    await reset();
    await dispatcher(true);
    const st = await api('staff1');
    await fillNormal(st, 200, 'p');
    const rv = await api('reviewer1');
    t.markGif();
    await uiLogin(page, 'staff1');
    await page.goto('/submit');
    await t.step('staff1 ส่ง 1 ใบทาง UI ขณะ P = 200');
    const r = await uiSubmit(page, [OKf('x01')]);
    t.check('POST /api/batches status', r.status, 429);
    t.check('header Retry-After', r.headers['retry-after'], '60');
    t.check('submit-error', r.uiError, 'รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที');
    await t.pause(1500);
    t.check('ไม่มีแถวใหม่ (ยัง 200 แถว)', (await items(rv)).length, 200);
    t.check('telemetry-pending ยัง 200', await adminPending(t, page, 'หลัง 429'), 200);
  });
});

test('TC-G6-3 · P 200: ด่วน 5 → 201 (ไม่นับ) · staff2 ปกติ 1 → 429', async ({ page }, info) => {
  await runTc(page, info, 'TC-G6-3 · P 200: ด่วน 5 → 201 (ไม่นับ) · staff2 ปกติ 1 → 429', async (t) => {
    await reset();
    await dispatcher(true);
    const st = await api('staff1');
    await fillNormal(st, 200, 'p');
    t.markGif();
    await uiLogin(page, 'staff1');
    await page.goto('/submit');
    await t.step('staff1 ติ๊กด่วน ส่ง 5 ใบ ขณะ P = 200');
    const r = await uiSubmit(page, many(OKf, 5, 'u'), { urgent: true });
    t.check('ด่วน 5 → status', r.status, 201);
    t.check('ด่วน 5 → ไม่มี submit-error', r.uiError, null);
    await t.pause(800);
    t.check('telemetry-pending ยัง 200 (ด่วนไม่นับ)', await adminPending(t, page, 'หลังด่วน 5'), 200);
    const s2 = await api('staff2');
    const r2 = await postBatch(s2, [OKf('s2')]);
    t.check('staff2 (U2) ปกติ 1 → status (P นับทั้งระบบ)', r2.status, 429);
    t.check('staff2 → Retry-After', r2.headers['retry-after'], '60');
  });
});

test('TC-G6-4 · สูตร Retry-After ขั้นละ 8 ใบ · ชุดที่ถูกปฏิเสธไม่เพิ่ม P', async ({ page }, info) => {
  await runTc(page, info, 'TC-G6-4 · สูตร Retry-After ขั้นละ 8 ใบ · ชุดที่ถูกปฏิเสธไม่เพิ่ม P', async (t) => {
    await reset();
    await dispatcher(true);
    const st = await api('staff1');
    const ad = await api('admin1');
    await fillNormal(st, 190, 'p');
    const pend = async () => (await telemetry(ad)).pending;
    t.check('P เริ่ม', await pend(), 190);
    let k = 0;
    for (const [n, ra] of [[18, '60'], [19, '120'], [30, '180']] as const) {
      const r = await postBatch(st, many(OKf, n, `a${k++}_`));
      t.check(`P 190 + ${n} = ${190 + n} → status`, r.status, 429);
      t.check(`P 190 + ${n} → Retry-After`, r.headers['retry-after'], ra);
      t.check(`pending หลัง +${n} (ไม่เปลี่ยน)`, await pend(), 190);
    }
    t.check('ชุด 10 (P + n = 200) → status', (await postBatch(st, many(OKf, 10, 'b'))).status, 201);
    t.check('pending = 200', await pend(), 200);
    for (const n of [30, 7, 8, 9, 15, 16, 17, 23, 24, 25]) {
      const r = await postBatch(st, many(OKf, n, `c${n}_`));
      t.check(`P 200 + ${n} = ${200 + n} → 429 · Retry-After`, `${r.status} · ${r.headers['retry-after']}`, `429 · ${retryAfter(200, n)}`);
    }
    t.check('pending หลังทุกชุดที่ถูกปฏิเสธ', await pend(), 200);
    t.markGif();
    await adminPending(t, page, 'จบ TC-G6-4');
  });
});

test('TC-G6-5 · P 190 + 3 ชุด × 10 พร้อมกัน → [201, 429, 429] · pending 200', async ({ page }, info) => {
  await runTc(page, info, 'TC-G6-5 · P 190 + 3 ชุด × 10 พร้อมกัน → [201, 429, 429] · pending 200', async (t) => {
    await reset();
    await dispatcher(true);
    const st = await api('staff1');
    await fillNormal(st, 190, 'p');
    const ctxs = [await api('staff1'), await api('staff1'), await api('staff1')];
    const res = await Promise.all(ctxs.map((c, i) => postBatch(c, many(OKf, 10, `z${i}_`))));
    t.check('status เรียงแล้ว', res.map((r) => r.status).sort(), [201, 429, 429]);
    const ad = await api('admin1');
    t.check('pending จบที่ 200 พอดี', (await telemetry(ad)).pending, 200);
    t.markGif();
    t.check('telemetry-pending (UI)', await adminPending(t, page, 'หลังส่งพร้อมกัน'), 200);
  });
});

test('TC-RES-1 · /results 330 แถวหน้าเดียว · ใหม่อยู่บน · รีเฟรชเอง', async ({ page }, info) => {
  test.setTimeout(150_000);
  await runTc(page, info, 'TC-RES-1 · /results 330 แถวหน้าเดียว · ใหม่อยู่บน · รีเฟรชเอง', async (t) => {
    await reset();
    const st = await api('staff1');
    let lastIds: number[] = [];
    for (let b = 1; b <= 11; b++) {
      const r = await postBatch(st, many(OKf, 30, `b${String(b).padStart(2, '0')}_`));
      if (r.status !== 201) throw new Error(`ชุดที่ ${b} ได้ ${r.status}`);
      lastIds = r.json.items.map((i: { id: number }) => i.id);
      await waitFinal(st, b * 30); // ชุดถัดไปหลังชุดก่อนจบ
    }
    t.markGif();
    await uiLogin(page, 'staff1');
    await page.goto('/results');
    await t.step('นับแถว 330 · ตรวจลำดับ');
    await page.waitForTimeout(1500);
    const rows = await readRows(page);
    t.check('จำนวน result-row ในหน้าเดียว', rows.length, 330);
    const pager = await page.locator('nav[aria-label*="page" i], .pagination, [data-testid*="page" i]').count();
    const nextLinks = await page.getByRole('link', { name: /ถัดไป|next|หน้าถัดไป/i }).count();
    t.check('ไม่มีตัวแบ่งหน้า', pager + nextLinks, 0);
    const ids = rows.map((r) => Number(r.id));
    t.check('data-id เรียงมากไปน้อย (ใหม่อยู่บน)', ids.every((v, i) => i === 0 || ids[i - 1] > v), true);
    t.check('ชุดสุดท้ายอยู่บนสุด 30 แถว', ids.slice(0, 30).sort((a, b) => a - b), [...lastIds].sort((a, b) => a - b));
    await dispatcher(true);
    const live = await postBatch(st, [OKf('live')]);
    t.check('ส่ง _live (Dispatcher หยุด)', live.status, 201);
    await t.step('ไม่ reload: เห็น _live เป็น QUEUED บนสุด');
    const liveName = OKf('live').name;
    let top: Row | undefined;
    for (let i = 0; i < 20; i++) {
      top = (await readRows(page))[0];
      if (top?.item === liveName) break;
      await page.waitForTimeout(250);
    }
    t.check('แถว _live อยู่บนสุด', top?.item, liveName);
    t.check('แถว _live เป็น QUEUED', top?.status, 'QUEUED');
    await highlight(page, `[data-testid=result-row][data-item="${liveName}"]`);
    await t.pause(600);
    await dispatcher(false);
    const t0 = Date.now();
    await t.step('เปิด Dispatcher · รอโดยไม่ reload');
    let st2 = '';
    while (Date.now() - t0 < 10_000) {
      st2 = (await readRows(page)).find((r) => r.item === liveName)?.status ?? '';
      if (st2 === 'OK') break;
      await page.waitForTimeout(100);
    }
    const sec = (Date.now() - t0) / 1000;
    t.check('_live เปลี่ยนเป็น OK เองโดยไม่ reload', st2, 'OK');
    t.note(`เวลาที่ _live เปลี่ยนเป็น OK โดยไม่ reload: ${sec.toFixed(1)} s (เกณฑ์วินิจฉัย ≤ 3 s · ไม่ใช่ข้อกำหนดตายตัว)`);
    await highlight(page, `[data-testid=result-row][data-item="${liveName}"]`, '#1b7f3b');
    await t.pause(800);
  });
});
