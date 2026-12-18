/**
 * B05 smoke · ยิงระบบที่รันอยู่จริง (web + db + nginx + mock-ai) ผ่าน HTTP แล้วอ่านผลจากฐานข้อมูล
 * ครอบคลุม: health · test API · G1 G2 G3 (400) · TD-G1-1 (30 ใบ ≤ 60 s) · V9/TD-G4-1..3 · TD-G5-1 · G6 (200 รับ / 201 → 429) · LB 2 upstream
 *
 * รัน (cwd = web/ · ต้องมี DATABASE_URL ของระบบนั้น):
 *   BASE=http://127.0.0.1:3430 TEST_KEY=hw-test-key DATABASE_URL=postgres://… npx tsx test/b05/smoke.ts
 *   หรือใน container: docker compose exec web npx tsx test/b05/smoke.ts
 * ข้อควรรู้: สคริปต์เรียก /api/test/reset (ล้างรายการทั้งหมด) · ห้ามรันกับข้อมูลจริง
 */
import assert from "node:assert/strict";
import sharp from "sharp";
import { closePool, query } from "../../lib/db";

const BASE = (process.env.BASE || "http://127.0.0.1:3430").replace(/\/+$/, "");
const KEY = process.env.TEST_KEY || "hw-test-key";
const PASS = process.env.TEST_PASSWORD || "Hw-test-pass";
const BUG = process.env.BUG_MODE === "1";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let JPG: Buffer;
const results: [string, boolean, string][] = [];

async function login(username: string): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: PASS }),
  });
  assert.equal(r.status, 200, `login ${username}`);
  const c = r.headers.get("set-cookie") ?? "";
  const m = /if_session=([^;]+)/.exec(c);
  assert.ok(m, "session cookie");
  return `if_session=${m[1]}`;
}

const testApi = (p: string, body?: unknown) =>
  fetch(`${BASE}/api/test/${p}`, {
    method: "POST",
    headers: { "x-test-key": KEY, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const reset = async () => assert.equal((await testApi("reset")).status, 200);
const pause = async (paused: boolean) => assert.equal((await testApi("dispatcher", { paused })).status, 200);

async function send(cookie: string, files: { name: string; data?: Buffer }[], urgent = false) {
  const fd = new FormData();
  for (const f of files) fd.append("files", new File([new Uint8Array(f.data ?? JPG)], f.name, { type: "image/jpeg" }));
  if (urgent) fd.append("urgent", "true");
  const r = await fetch(`${BASE}/api/batches`, { method: "POST", body: fd, headers: { cookie } });
  return { status: r.status, retryAfter: r.headers.get("retry-after"), body: (await r.json()) as Record<string, unknown> };
}
const many = (n: number, prefix = "n10000_v700_g10700_m0") =>
  Array.from({ length: n }, (_, i) => ({ name: `${prefix}_${String(i + 1).padStart(2, "0")}.jpg` }));

type Row = { filename: string; urgent: boolean; status: string; seq: number | null; attempt_count: number; upstream: string | null; request_id: string | null };
const rows = () =>
  query<Row>("SELECT filename, urgent, status, seq, attempt_count, upstream, request_id FROM items ORDER BY id");
async function waitFinal(timeoutMs = 60_000): Promise<Row[]> {
  const t0 = Date.now();
  for (;;) {
    const r = await rows();
    if (r.length > 0 && r.every((x) => !["QUEUED", "PROCESSING"].includes(x.status))) return r;
    if (Date.now() - t0 > timeoutMs) throw new Error("items not final in time");
    await sleep(200);
  }
}

async function check(name: string, fn: () => Promise<string | void>) {
  try {
    const note = (await fn()) ?? "";
    results.push([name, true, note]);
    console.log(`PASS  ${name}${note ? ` · ${note}` : ""}`);
  } catch (e) {
    results.push([name, false, (e as Error).message]);
    console.log(`FAIL  ${name} · ${(e as Error).message}`);
  }
}

async function seqPattern(cookie: string, plan: [number, boolean][]): Promise<string> {
  await reset();
  await pause(true);
  let k = 0;
  for (const [n, urgent] of plan) assert.equal((await send(cookie, many(n, `${urgent ? "U" : "N"}${k++}`), urgent)).status, 201);
  await pause(false);
  const r = await waitFinal();
  return r
    .sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
    .map((x) => (x.urgent ? "U" : "N"))
    .join("");
}

async function main() {
  JPG = await sharp({ create: { width: 64, height: 90, channels: 3, background: "#dde" } }).jpeg().toBuffer();

  await check("GET /api/health = 200 {status:ok}", async () => {
    const r = await fetch(`${BASE}/api/health`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { status: "ok" });
  });
  await check("test API ไม่มี X-Test-Key → 404", async () => {
    const r = await fetch(`${BASE}/api/test/reset`, { method: "POST" });
    assert.equal(r.status, 404);
  });

  const staff1 = await login("staff1");
  const admin1 = await login("admin1");

  await check("G12: admin POST /api/batches → 403 · ไม่ login → 401", async () => {
    assert.equal((await send(admin1, many(1))).status, 403);
    assert.equal((await send("", many(1))).status, 401);
  });

  await check("G1 G2 G3 → 400 ไม่บันทึก", async () => {
    await reset();
    await pause(true);
    assert.equal((await send(staff1, [])).status, 400);
    assert.equal((await send(staff1, many(31))).status, 400);
    const big = Buffer.concat([JPG, Buffer.alloc(5_242_881 - JPG.length)]);
    assert.equal((await send(staff1, [...many(2), { name: "x_5mb1.jpg", data: big }])).status, 400);
    assert.equal((await send(staff1, [{ name: "invoice.pdf", data: Buffer.from("%PDF-1.4\n") }, ...many(1)])).status, 400);
    assert.equal((await send(staff1, [{ name: "fake.jpg", data: Buffer.from("hello") }])).status, 400);
    const u6 = await send(staff1, many(6), true);
    assert.equal(u6.status, 400);
    assert.equal(u6.body.message, "ชุดด่วนส่งได้ไม่เกิน 5 ใบ");
    assert.equal((await rows()).length, 0);
    const ok5mb = Buffer.concat([JPG, Buffer.alloc(5_242_880 - JPG.length)]);
    assert.equal((await send(staff1, [{ name: "n10000_v700_g10700_m0_5mb.jpg", data: ok5mb }])).status, 201);
    assert.equal((await send(staff1, many(5), true)).status, 201);
  });

  await check("TD-G1-1: 30 ใบได้ OK ครบภายใน 60 s · upstream 2 ตัว", async () => {
    await reset();
    const t0 = Date.now();
    assert.equal((await send(staff1, many(30))).status, 201);
    const r = await waitFinal(60_000);
    const sec = (Date.now() - t0) / 1000;
    assert.ok(r.every((x) => x.status === "OK" && x.attempt_count === 1));
    assert.ok(r.every((x) => /^[0-9a-f]{32}$/.test(x.request_id ?? "")), "X-Request-Id 32 hex");
    const ups = await query<{ upstream: string; ok_count: number }>("SELECT upstream, ok_count FROM upstream_stats ORDER BY upstream");
    assert.equal(ups.length, 2, JSON.stringify(ups));
    assert.ok(ups.every((u) => u.ok_count > 0), JSON.stringify(ups));
    return `${sec.toFixed(1)} s · ${ups.map((u) => `${u.upstream}=${u.ok_count}`).join(" ")}`;
  });

  await check("V9 / TD-G4-1 seq", async () => {
    const p = await seqPattern(staff1, [[10, false], [5, true], [5, true]]);
    assert.equal(p, "UUUUNUUUUNUUNNNNNNNN");
    return p;
  });
  await check("TD-G4-2 seq", async () => {
    const p = await seqPattern(staff1, [[5, true], [5, true]]);
    assert.equal(p, "UUUUUUUUUU");
    return p;
  });
  await check("TD-G4-3 seq", async () => {
    const p = await seqPattern(staff1, [[2, false], [3, true]]);
    assert.equal(p, "UUUNN");
    return p;
  });

  await check("TD-G5-1: fail2 → ALERT 3 · poison → ERROR 3 · ปกติ → OK 1", async () => {
    await reset();
    assert.equal(
      (await send(staff1, [{ name: "n10000_v700_g10702_m0_fail2.jpg" }, { name: "poison_x.jpg" }, { name: "n10000_v700_g10700_m0.jpg" }]))
        .status,
      201,
    );
    const r = await waitFinal();
    assert.deepEqual(
      r.map((x) => [x.status, x.attempt_count]),
      [["ALERT", 3], ["ERROR", 3], ["OK", 1]],
    );
  });

  await check(`G6: P 199 + 1 รับ · P 200 + 1 → ${BUG ? "รับ (BUG-3)" : "429 Retry-After 60"} · ด่วนรับ`, async () => {
    await reset();
    await pause(true);
    for (let i = 0; i < 6; i++) assert.equal((await send(staff1, many(30))).status, 201);
    assert.equal((await send(staff1, many(19))).status, 201);
    assert.equal((await send(staff1, many(1))).status, 201);
    const r = await send(staff1, many(1));
    if (BUG) assert.equal(r.status, 201);
    else {
      assert.equal(r.status, 429);
      assert.equal(r.retryAfter, "60");
      assert.equal(r.body.message, "รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที");
    }
    assert.equal((await send(staff1, many(5), true)).status, 201);
    await reset();
  });

  await closePool();
  const failed = results.filter((r) => !r[1]);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (e) => {
  console.error(e);
  await closePool().catch(() => undefined);
  process.exit(1);
});
