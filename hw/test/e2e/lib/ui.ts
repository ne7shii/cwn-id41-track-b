import type { Page } from '@playwright/test';
import { PASSWORD } from './env';
import type { FP } from './files';
import { FINAL } from './api';

export type Row = {
  id: string;
  item: string;
  unit: string;
  urgent: string;
  status: string;
  originalStatus: string;
  seq: string;
  attempts: string;
  upstream: string;
  requestId: string;
  grossC?: string;
  confPct?: string;
  cells: Record<string, string>;
  hasOverride: boolean;
};

/** login ทาง UI · ล้างคุกกี้ก่อน (สลับบทบาทในหน้าเดียวกันเพื่อให้ได้วิดีโอเดียวต่อ TC) */
export async function uiLogin(page: Page, user: string, password = PASSWORD) {
  await page.context().clearCookies();
  await page.goto('/login');
  await page.getByTestId('login-username').fill(user);
  await page.getByTestId('login-password').fill(password);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.request().method() === 'POST'),
    page.getByTestId('login-submit').click(),
  ]);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10_000 });
}

export type UiSubmit = { status: number; headers: Record<string, string>; json: any; uiResult: string | null; uiError: string | null };

/** P1 ส่งทาง UI: setInputFiles → (ติ๊กด่วน) → submit-send → เก็บ response ของ POST /api/batches */
export async function uiSubmit(page: Page, files: FP[], opts: { urgent?: boolean } = {}): Promise<UiSubmit> {
  if (!new URL(page.url()).pathname.startsWith('/submit')) await page.goto('/submit');
  await page.getByTestId('submit-files').setInputFiles(files);
  await page.getByTestId('submit-urgent').setChecked(!!opts.urgent);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/batches') && r.request().method() === 'POST', { timeout: 20_000 }),
    page.getByTestId('submit-send').click(),
  ]);
  let json: any = null;
  try {
    json = await resp.json();
  } catch {
    json = null;
  }
  const msg = await readSubmitMessages(page);
  return { status: resp.status(), headers: resp.headers(), json, ...msg };
}

export async function readSubmitMessages(page: Page) {
  await page
    .locator('[data-testid=submit-result], [data-testid=submit-error]')
    .first()
    .waitFor({ state: 'visible', timeout: 5000 })
    .catch(() => {});
  const err = page.getByTestId('submit-error');
  const res = page.getByTestId('submit-result');
  const uiError = (await err.count()) && (await err.first().isVisible()) ? ((await err.first().textContent()) ?? '').trim() : null;
  const uiResult = (await res.count()) && (await res.first().isVisible()) ? ((await res.first().textContent()) ?? '').trim() : null;
  return { uiResult, uiError };
}

export async function readRows(page: Page): Promise<Row[]> {
  return page.evaluate(() => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-testid=result-row]')];
    const table = rows[0]?.closest('table');
    const ths = table ? [...table.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').trim()) : [];
    return rows.map((tr) => {
      const cells: Record<string, string> = {};
      tr.querySelectorAll('td').forEach((td, i) => (cells[ths[i] ?? String(i)] = (td.textContent ?? '').trim()));
      return { ...(tr.dataset as any), cells, hasOverride: !!tr.querySelector('[data-testid=override-open]') };
    });
  });
}

/** P2 รอผลบน /results: แถวตาม filter ≥ n และทุกแถวได้สถานะสุดท้าย (หน้ารีเฟรชเองทุก 1 วินาที) */
export async function waitRows(page: Page, n: number, filter: (r: Row) => boolean = () => true, timeoutMs = 60_000): Promise<Row[]> {
  if (!new URL(page.url()).pathname.startsWith('/results')) await page.goto('/results');
  const end = Date.now() + timeoutMs;
  let last: Row[] = [];
  while (Date.now() < end) {
    last = (await readRows(page)).filter(filter);
    if (last.length >= n && last.every((r) => FINAL.includes(r.status))) return last;
    await page.waitForTimeout(300);
  }
  throw new Error(`[P2] timeout ${timeoutMs / 1000}s: เห็น ${last.length}/${n} แถว · สถานะ ${[...new Set(last.map((r) => r.status))].join(',')}`);
}

export const byIds = (ids: (number | string)[]) => {
  const s = new Set(ids.map(String));
  return (r: Row) => s.has(String(r.id));
};

export async function readReport(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid=report-row]')].map((tr) => ({ ...(tr.dataset as any) })),
  ) as Promise<Record<string, string>[]>;
}

export async function waitReport(page: Page, pred: (rows: Record<string, string>[]) => boolean, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs;
  let rows = await readReport(page);
  while (!pred(rows) && Date.now() < end) {
    await page.waitForTimeout(300);
    rows = await readReport(page);
  }
  return rows;
}

export async function readTelemetry(page: Page) {
  return page.evaluate(() => {
    const p = document.querySelector<HTMLElement>('[data-testid=telemetry-pending]');
    return {
      pending: p ? (p.dataset.value ?? (p.textContent ?? '').trim()) : null,
      pendingText: p ? (p.textContent ?? '').trim() : null,
      upstreams: [...document.querySelectorAll<HTMLElement>('[data-testid=upstream-row]')].map((r) => ({ ...(r.dataset as any) })),
      text: document.body.innerText,
    };
  });
}

/** เปิดหน้าแล้วตรวจว่าถูกพากลับ /login หรือได้ 403 (README-hw §4) */
export async function gotoDenied(page: Page, path: string) {
  const resp = await page.goto(path);
  const url = new URL(page.url());
  const status = resp?.status() ?? 0;
  return { denied: url.pathname.startsWith('/login') || status === 403, url: url.pathname + url.search, status };
}

/** ไฮไลต์แถวในวิดีโอ (ตกแต่งภาพเท่านั้น ไม่เปลี่ยนข้อมูล) */
export async function highlight(page: Page, selector: string, color = '#ff9800') {
  await page
    .evaluate(
      ([sel, c]) => {
        document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
          el.style.outline = `3px solid ${c}`;
          el.style.outlineOffset = '-3px';
        });
        document.querySelector<HTMLElement>(sel)?.scrollIntoView({ block: 'center' });
      },
      [selector, color],
    )
    .catch(() => {});
}
