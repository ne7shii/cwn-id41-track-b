import { test } from '@playwright/test';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runTc } from '../lib/tc';
import { reset, api, health, testApi, postBatch, items, waitFinal, dispatcher, reportCsv, todayBkk } from '../lib/api';
import { OKf, jpg } from '../lib/files';
import { uiLogin, gotoDenied } from '../lib/ui';
import { submitAndWait } from '../lib/flows';
import { APP_DIR, STUDENT_TAG } from '../lib/env';

// กลุ่ม 1 · ระบบ (TEST-PLAN §4.3 · §9)

const csvRow = (csv: string, unit: string) => csv.split('\n').find((l) => l.split(',')[1] === unit)?.trim() ?? '';

test('TC-SYS-1 · health + API ทดสอบต้องมี X-Test-Key (404) · reset ล้างข้อมูล/seq/Dispatcher', async ({ page }, info) => {
  await runTc(page, info, 'TC-SYS-1 · health + API ทดสอบต้องมี X-Test-Key (404) · reset ล้างข้อมูล/seq/Dispatcher', async (t) => {
    const h = await health();
    t.check('GET /api/health status', h.status, 200);
    t.check('GET /api/health body', (() => { try { return JSON.parse(h.text); } catch { return h.text; } })(), { status: 'ok' });
    await reset();
    // ก่อนทดสอบ key: สร้างผลที่รายงานนับได้ + ใบค้าง QUEUED 1 ใบ
    const s1 = await api('staff1');
    const rv = await api('reviewer1');
    t.check('ส่ง OKf 2 ใบ', (await postBatch(s1, [OKf('01'), OKf('02')])).status, 201);
    await waitFinal(rv, 2);
    const today = todayBkk();
    t.check('รายงานก่อนทดสอบ: U1 total 2', csvRow((await reportCsv(rv, today)).text, 'U1').split(',')[2], '2');
    await dispatcher(true);
    t.check('ส่งใบค้าง 1 ใบ (Dispatcher หยุด)', (await postBatch(s1, [OKf('03')])).status, 201);
    for (const [label, key] of [['ไม่มี key', null], ['key ผิด', 'wrong']] as const) {
      t.check(`POST /api/test/reset ${label} → 404`, (await testApi('/api/test/reset', {}, key)).status, 404);
      t.check(`POST /api/test/dispatcher {paused:false} ${label} → 404`, (await testApi('/api/test/dispatcher', { paused: false }, key)).status, 404);
    }
    await new Promise((r) => setTimeout(r, 1500));
    const after = await items(rv);
    t.check('หลังคำขอ key ผิด: ยังมี 3 แถว', after.length, 3);
    t.check('หลังคำขอ key ผิด: ใบค้างยัง QUEUED (Dispatcher ยังหยุด)', after.filter((i) => i.status === 'QUEUED').length, 1);
    t.check('หลังคำขอ key ผิด: รายงาน U1 total ยัง 2', csvRow((await reportCsv(rv, today)).text, 'U1').split(',')[2], '2');
    const ok = await testApi('/api/test/reset', {});
    t.check('POST /api/test/reset key ถูก → 200', ok.status, 200);
    t.check('หลัง reset: /api/items ว่าง', (await items(rv)).length, 0);
    t.check('หลัง reset: รายงาน U1 total 0', csvRow((await reportCsv(rv, today)).text, 'U1').split(',')[2], '0');
    const dk = await testApi('/api/test/dispatcher', { paused: false });
    t.check('POST /api/test/dispatcher key ถูก → 200', dk.status, 200);
    // ใบแรกหลัง reset ทาง UI: จบเอง (Dispatcher เปิดคืน) และ seq = 1
    const { rows } = await submitAndWait(t, 'staff1', [OKf('04')]);
    t.check('ใบแรกหลัง reset: data-seq', rows[0]?.seq, '1');
    t.check('ใบแรกหลัง reset: สถานะ OK (Dispatcher ทำงาน)', rows[0]?.status, 'OK');
    t.note('กรณี ENABLE_TEST_API=0 แยกไปสภาพแวดล้อมอื่นตามแผน (ไม่นับใน EC-3) · ไม่ได้รันในชุดนี้');
  });
});

test('TC-SYS-2 · build-stamp ทุกหน้า', async ({ page }, info) => {
  await runTc(page, info, 'TC-SYS-2 · build-stamp ทุกหน้า', async (t) => {
    await reset();
    const re = new RegExp(`^${STUDENT_TAG} · mock · ([0-9a-f]{7}) · (\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ)$`);
    let gitSha: string | null = null;
    if (fs.existsSync(path.join(APP_DIR, '.git')) || fs.existsSync(path.join(APP_DIR, '..', '.git'))) {
      try {
        gitSha = execSync('git rev-parse --short=7 HEAD', { cwd: APP_DIR }).toString().trim();
      } catch {
        gitSha = null;
      }
    }
    const pages: [string, string | null][] = [['/login', null], ['/submit', 'staff1'], ['/results', 'reviewer1'], ['/report', 'reviewer1'], ['/telemetry', 'admin1']];
    let who: string | null = null;
    for (const [p, user] of pages) {
      if (user && user !== who) {
        await uiLogin(page, user);
        who = user;
      }
      await page.goto(p);
      await t.step(`อ่าน build-stamp ที่ ${p}`);
      const stamp = ((await page.getByTestId('build-stamp').textContent({ timeout: 5000 }).catch(() => null)) ?? '').trim();
      const m = stamp.match(re);
      t.check(`${p}: รูปแบบ build-stamp`, stamp, `${STUDENT_TAG} · mock · <7 hex> · <YYYY-MM-DDTHH:MM:SSZ>`, !!m);
      if (m) {
        const skew = Math.abs(Date.parse(m[2]) - Date.now()) / 1000;
        t.check(`${p}: เวลา UTC ห่างเครื่องทดสอบ ≤ 120 s`, `${skew.toFixed(0)} s`, '≤ 120 s', skew <= 120);
        if (gitSha) t.check(`${p}: commit = git rev-parse --short=7 HEAD`, m[1], gitSha);
      }
      await t.pause(500);
    }
    if (!gitSha) t.note('โฟลเดอร์ app ไม่ใช่ git repo → ตรวจ commit กับ git ไม่ได้ (ข้อจำกัดสภาพแวดล้อม · EXPLORATION F4-10 พบ 0000000)');
  });
});

test('TC-AUTH-1 · รหัสผิด / ผู้ใช้ไม่มี → login-error · 401 · ไม่มีเซสชัน', async ({ page }, info) => {
  await runTc(page, info, 'TC-AUTH-1 · รหัสผิด / ผู้ใช้ไม่มี → login-error · 401 · ไม่มีเซสชัน', async (t) => {
    for (const [u, p] of [['staff1', 'wrong-pass'], ['nobody', 'Hw-test-pass']]) {
      await page.context().clearCookies();
      await page.goto('/login');
      await t.step(`login ${u} / ${p === 'wrong-pass' ? 'รหัสผิด' : 'ผู้ใช้ไม่มี'}`);
      await page.getByTestId('login-username').fill(u);
      await page.getByTestId('login-password').fill(p);
      const [resp] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.request().method() === 'POST'),
        page.getByTestId('login-submit').click(),
      ]);
      t.check(`${u}: POST /api/auth/login status`, resp.status(), 401);
      const err = page.getByTestId('login-error');
      await err.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      t.check(`${u}: login-error แสดง`, await err.isVisible().catch(() => false), true);
      t.check(`${u}: URL ยังเป็น /login`, new URL(page.url()).pathname, '/login');
      await t.pause(800);
      await page.goto('/results');
      t.check(`${u}: ไม่มีเซสชัน (เปิด /results ถูกพาไป /login)`, new URL(page.url()).pathname, '/login');
      await t.pause(400);
    }
  });
});

test('TC-AUTH-2 · login ครบ 4 บัญชี → หน้าหลักของบทบาท → logout', async ({ page }, info) => {
  await runTc(page, info, 'TC-AUTH-2 · login ครบ 4 บัญชี → หน้าหลักของบทบาท → logout', async (t) => {
    const roles: [string, string, string][] = [
      ['staff1', '/submit', 'submit-files'],
      ['staff2', '/submit', 'submit-files'],
      ['reviewer1', '/report', 'report-date'],
      ['admin1', '/telemetry', 'telemetry-pending'],
    ];
    for (const [u, home, tid] of roles) {
      await t.step(`login ${u}`);
      await uiLogin(page, u).catch(() => {});
      t.check(`${u}: login สำเร็จ (URL ไม่ใช่ /login)`, new URL(page.url()).pathname, '≠ /login', !new URL(page.url()).pathname.startsWith('/login'));
      await page.goto(home);
      await t.step(`${u} เปิด ${home}`);
      t.check(`${u}: เห็น ${tid} ที่ ${home}`, await page.getByTestId(tid).first().isVisible().catch(() => false), true);
      await t.pause(500);
      const btn = page.getByRole('button', { name: 'ออกจากระบบ' });
      if (await btn.isVisible().catch(() => false)) {
        await btn.click();
        await page.waitForURL((u2) => u2.pathname.startsWith('/login'), { timeout: 5000 }).catch(() => {});
      } else {
        await page.request.post('/api/auth/logout');
        t.note(`${u}: ไม่พบปุ่มออกจากระบบ → ใช้ POST /api/auth/logout`);
      }
      const d = await gotoDenied(page, home);
      t.check(`${u}: หลัง logout เปิด ${home} ถูกพาไป /login`, d.url, '/login…', d.url.startsWith('/login'));
      await t.pause(300);
    }
  });
});
