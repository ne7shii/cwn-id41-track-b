import type { Tc } from './tc';
import type { FP } from './files';
import { uiLogin, uiSubmit, waitRows, byIds, highlight, type Row, type UiSubmit } from './ui';

/** P1 (UI) + ยืนยัน 201/จำนวน/ไม่มี submit-error + P2 รอแถวใหม่ (ตาม data-id ที่ได้จาก response) */
export async function submitAndWait(
  t: Tc,
  user: string,
  files: FP[],
  opts: { urgent?: boolean; login?: boolean; timeoutMs?: number } = {},
): Promise<{ r: UiSubmit; ids: number[]; rows: Row[] }> {
  const page = t.page;
  if (opts.login !== false) {
    await t.step(`P1 login ${user}`);
    await uiLogin(page, user);
  }
  await page.goto('/submit');
  await t.step(`P1 ${user} ส่ง${opts.urgent ? 'ด่วน' : 'ปกติ'} ${files.length} ใบ`);
  const r = await uiSubmit(page, files, opts);
  t.check(`[${user}] POST /api/batches (${files.length} ใบ) status`, r.status, 201);
  t.check(`[${user}] จำนวนที่รับ = ที่ส่ง`, r.json?.n ?? r.json?.items?.length ?? null, files.length);
  t.check(`[${user}] ไม่มี submit-error`, r.uiError, null);
  await t.pause(600);
  if (r.status !== 201 || !Array.isArray(r.json?.items)) throw new Error(`[P1] ส่งไม่สำเร็จ: ${r.status} ${JSON.stringify(r.json)}`);
  const ids: number[] = r.json.items.map((i: { id: number }) => i.id);
  await page.goto('/results');
  await t.step('P2 รอแถวใหม่ได้สถานะสุดท้าย');
  const rows = await waitRows(page, ids.length, byIds(ids), opts.timeoutMs ?? 60_000);
  await highlight(page, ids.map((i) => `[data-testid=result-row][data-id="${i}"]`).join(','));
  await t.pause(800);
  return { r, ids, rows };
}

/** "แถวได้ X" = data-status X และ data-original-status X (TEST-PLAN §2.4) */
export function expectRow(t: Tc, row: Row | undefined, status: string, cells: Record<string, string | RegExp> = {}, label?: string) {
  const name = label ?? row?.item ?? '?';
  if (!row) {
    t.check(`${name}: มีแถว`, 'ไม่พบแถว', 'มีแถว', false);
    return;
  }
  t.check(`${name}: data-status`, row.status, status);
  t.check(`${name}: data-original-status`, row.originalStatus, status);
  for (const [k, v] of Object.entries(cells)) {
    const actual = row.cells[k];
    if (v instanceof RegExp) t.check(`${name}: คอลัมน์ ${k}`, actual, String(v), v.test(actual ?? ''));
    else t.check(`${name}: คอลัมน์ ${k}`, actual, v);
  }
}

export const HEAD = ['เลขที่', 'วันที่', 'ผู้ขาย', 'ผู้ซื้อ'];
