import { request, type APIRequestContext } from '@playwright/test';
import { BASE_URL, TEST_KEY, PASSWORD } from './env';
import { type FP, chunk, many, OKf } from './files';

export const FINAL = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];
export type Item = {
  id: number;
  filename: string;
  unit: string;
  urgent: boolean;
  status: string;
  original_status: string;
  seq: number | null;
  attempts: number;
  upstream: string | null;
  request_id: string | null;
  gross_c: number | null;
  conf_pct: number | null;
  m: number | null;
  d: number | null;
  override: null | Record<string, unknown>;
  n_overrides: number;
  [k: string]: unknown;
};
export type BatchResult = { status: number; headers: Record<string, string>; json: any };

const sessions: APIRequestContext[] = [];

/** APIRequestContext แยกต่อบัญชี (TEST-PLAN P3) · user ว่าง = ไม่มีเซสชัน */
export async function api(user?: string): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: BASE_URL });
  sessions.push(ctx);
  if (user) {
    const r = await ctx.post('/api/auth/login', { data: { username: user, password: PASSWORD } });
    if (r.status() !== 200) throw new Error(`[P3] login ${user} ทาง API ได้ ${r.status()}`);
  }
  return ctx;
}

export async function disposeAll() {
  while (sessions.length) await sessions.pop()!.dispose().catch(() => {});
}

export async function testApi(path: string, body: unknown, key: string | null = TEST_KEY) {
  const ctx = await request.newContext({ baseURL: BASE_URL });
  try {
    const headers: Record<string, string> = {};
    if (key !== null) headers['X-Test-Key'] = key;
    const r = await ctx.post(path, { headers, data: body ?? {} });
    return { status: r.status(), text: await r.text() };
  } finally {
    await ctx.dispose();
  }
}

export async function health() {
  const ctx = await request.newContext({ baseURL: BASE_URL });
  try {
    const r = await ctx.get('/api/health');
    return { status: r.status(), text: await r.text() };
  } finally {
    await ctx.dispose();
  }
}

/** P0 reset + ยืนยัน health 200 และ items ของ reviewer1 = 0 แถว */
export async function reset() {
  const r = await testApi('/api/test/reset', {});
  if (r.status !== 200) throw new Error(`[P0] reset ได้ ${r.status} ${r.text}`);
  const h = await health();
  if (h.status !== 200) throw new Error(`[P0] health ได้ ${h.status}`);
  const rv = await api('reviewer1');
  const n = (await items(rv)).length;
  if (n !== 0) throw new Error(`[P0] หลัง reset ยังมี ${n} แถว`);
}

/** P4 หยุด/เปิด Dispatcher */
export async function dispatcher(paused: boolean) {
  const r = await testApi('/api/test/dispatcher', { paused });
  if (r.status !== 200) throw new Error(`[P4] dispatcher paused=${paused} ได้ ${r.status}`);
  return r;
}

/** P3 POST /api/batches multipart ช่อง files (หลายค่า) + urgent=true */
export async function postBatch(ctx: APIRequestContext, files: FP[], urgent = false): Promise<BatchResult> {
  const fd = new FormData();
  for (const f of files) fd.append('files', new File([f.buffer], f.name, { type: f.mimeType }));
  if (urgent) fd.append('urgent', 'true');
  const r = await ctx.post('/api/batches', { multipart: fd });
  let json: any = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status(), headers: r.headers(), json };
}

export async function items(ctx: APIRequestContext): Promise<Item[]> {
  const r = await ctx.get('/api/items');
  if (r.status() !== 200) throw new Error(`GET /api/items ได้ ${r.status()}`);
  return ((await r.json()).items ?? []) as Item[];
}

export async function itemsStatus(ctx: APIRequestContext) {
  const r = await ctx.get('/api/items');
  return { status: r.status(), body: await r.text() };
}

/** P5/P2 ทาง API: รอให้มีแถว ≥ n (ตาม filter) และทุกแถวได้สถานะสุดท้าย */
export async function waitFinal(
  ctx: APIRequestContext,
  n: number,
  opts: { timeoutMs?: number; filter?: (i: Item) => boolean } = {},
): Promise<Item[]> {
  const end = Date.now() + (opts.timeoutMs ?? 60_000);
  let last: Item[] = [];
  while (Date.now() < end) {
    last = (await items(ctx)).filter(opts.filter ?? (() => true));
    if (last.length >= n && last.every((i) => FINAL.includes(i.status))) return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  const pending = last.filter((i) => !FINAL.includes(i.status)).length;
  throw new Error(`[P2/P5] timeout: พบ ${last.length}/${n} แถว · ยังไม่จบ ${pending}`);
}

export async function override(ctx: APIRequestContext, id: number | string, status: string, reason: string) {
  const r = await ctx.post(`/api/items/${id}/override`, { data: { status, reason } });
  let json: any = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status(), json };
}

export async function telemetry(ctx: APIRequestContext) {
  const r = await ctx.get('/api/telemetry');
  return (await r.json()) as { pending: number; upstreams: { upstream: string; ok_count: number; state: string; last_result: string }[] };
}

export async function reportCsv(ctx: APIRequestContext, date: string) {
  const r = await ctx.get(`/api/report.csv?date=${date}`);
  return { status: r.status(), text: await r.text() };
}

/** ส่งชุดปกติ OKf ทีละ 30 จนครบ total (เตรียม P สำหรับ G6) · คืน status ของทุกชุด */
export async function fillNormal(ctx: APIRequestContext, total: number, prefix: string) {
  const files = many(OKf, total, prefix, 3);
  const statuses: number[] = [];
  for (const c of chunk(files, 30)) statuses.push((await postBatch(ctx, c)).status);
  if (statuses.some((s) => s !== 201)) throw new Error(`[P3] เตรียม P=${total} ได้ status ${statuses.join(',')}`);
  return statuses;
}

export function todayBkk(offsetDays = 0) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(Date.now() + offsetDays * 86_400_000));
}
