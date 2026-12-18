/**
 * B07 smoke test กับระบบที่เปิดอยู่ (ต้องมี web + db + mock และ ENABLE_TEST_API=1)
 *   BASE=http://127.0.0.1:3430 npx tsx test/b07/smoke.ts
 * จะเรียก POST /api/test/reset (ลบรายการทั้งหมด) แล้วตรวจ:
 *   หน้า/ data-testid ทั้งหมดของ DESIGN §7.4 · build-stamp ทุกหน้า · /results (ใหม่อยู่บน · แผนก · ดอลลาร์ · conf_pct)
 *   override (staff 403 · reason 9 → 400 · 10 → 200 · data-original-status คงเดิม) · /report + CSV (G11) · /telemetry · สิทธิ์ G12
 */
import assert from "node:assert/strict";

const BASE = (process.env.BASE || "http://127.0.0.1:3430").replace(/\/$/, "");
const TEST_KEY = process.env.TEST_KEY || "hw-test-key";
const PASS = "Hw-test-pass";
const STAMP_RE = /data-testid="build-stamp"[^>]*>hw-41b-ra2vua · (mock|gpu) · [0-9a-f]{7} · \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/;

let failed = 0;
async function step(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${(e as Error).message}`);
  }
}

async function login(username: string): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: PASS }),
  });
  assert.equal(r.status, 200, `login ${username}`);
  const c = r.headers.get("set-cookie") || "";
  return c.split(";")[0];
}

const get = (path: string, cookie?: string) =>
  fetch(`${BASE}${path}`, { headers: cookie ? { cookie } : {}, redirect: "manual" });

function png(): Blob {
  // PNG magic + เนื้อหาเล็ก ๆ (mock อ่านผลจากชื่อไฟล์)
  const b = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(0)]);
  return new Blob([b], { type: "image/png" });
}

async function submit(cookie: string, names: string[], urgent = false) {
  const fd = new FormData();
  for (const n of names) fd.append("files", png(), n);
  if (urgent) fd.append("urgent", "true");
  return fetch(`${BASE}/api/batches`, { method: "POST", body: fd, headers: { cookie } });
}

async function waitFinal(cookie: string, n: number, timeoutMs = 60_000) {
  const t0 = Date.now();
  for (;;) {
    const j = (await (await get("/api/results", cookie)).json()) as { items: { status: string }[] };
    const done = j.items.filter((i) => !["QUEUED", "PROCESSING"].includes(i.status)).length;
    if (j.items.length >= n && done === j.items.length) return j.items;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout: ${done}/${j.items.length}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function main() {
  const reset = await fetch(`${BASE}/api/test/reset`, { method: "POST", headers: { "x-test-key": TEST_KEY } });
  assert.equal(reset.status, 200, "reset");

  const staff1 = await login("staff1");
  const staff2 = await login("staff2");
  const rev = await login("reviewer1");
  const admin = await login("admin1");

  await step("/login has testids + build-stamp", async () => {
    const h = await (await get("/login")).text();
    for (const id of ["login-username", "login-password", "login-submit"]) assert.ok(h.includes(`data-testid="${id}"`), id);
    assert.match(h, STAMP_RE);
  });

  await step("login wrong password → 401 + message", async () => {
    const r = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "staff1", password: "nope" }),
    });
    assert.equal(r.status, 401);
  });

  await step("/submit has testids (staff)", async () => {
    const h = await (await get("/submit", staff1)).text();
    for (const id of ["submit-files", "submit-urgent", "submit-send"]) assert.ok(h.includes(`data-testid="${id}"`), id);
    assert.ok(/multiple/.test(h) && h.includes('accept=".jpg,.jpeg,.png"'), "file input attrs");
    assert.match(h, STAMP_RE);
  });

  await step("submit batches", async () => {
    assert.equal((await submit(staff1, ["n10000_v700_g10700_m0_a.png", "n10000_v700_g10702_m0_b.png", "n0_v0_g0_m0_c.png"])).status, 201);
    assert.equal((await submit(staff2, ["n934579_v65421_g1000000_m0_d.png", "poison_e.png"], true)).status, 201);
    const bad = await submit(staff1, ["1.png", "2.png", "3.png", "4.png", "5.png", "6.png"], true);
    assert.equal(bad.status, 400);
  });

  let items: { id: number; filename: string; status: string; unit: string; gross_c: number | null; conf_pct: number | null }[] = [];
  await step("results final + scoped + newest first", async () => {
    items = (await waitFinal(rev, 5)) as typeof items;
    assert.equal(items.length, 5);
    assert.equal(items[0].filename, "poison_e.png", "newest on top");
    const by = Object.fromEntries(items.map((i) => [i.filename, i]));
    assert.equal(by["n10000_v700_g10700_m0_a.png"].status, "OK");
    assert.equal(by["n10000_v700_g10700_m0_a.png"].conf_pct, 90);
    assert.equal(by["n10000_v700_g10702_m0_b.png"].status, "ALERT");
    assert.equal(by["n0_v0_g0_m0_c.png"].status, "INVALID");
    assert.equal(by["n934579_v65421_g1000000_m0_d.png"].status, "WARN");
    assert.equal(by["poison_e.png"].status, "ERROR");
    const s2 = (await (await get("/api/results", staff2)).json()) as { items: { unit: string }[] };
    assert.equal(s2.items.length, 2);
    assert.ok(s2.items.every((i) => i.unit === "U2"), "staff2 sees only U2");
  });

  await step("/results HTML: result-row attrs, dollars, override-open only for reviewer", async () => {
    const h = await (await get("/results", rev)).text();
    const rows = h.match(/<tr[^>]*data-testid="result-row"[^>]*>/g) || [];
    assert.equal(rows.length, 5);
    for (const a of ["data-item", "data-unit", "data-urgent", "data-status", "data-original-status", "data-seq", "data-attempts", "data-upstream", "data-request-id"]) {
      assert.ok(rows.every((r) => r.includes(`${a}=`)), a);
    }
    assert.ok(h.includes("$107.00"), "dollars");
    assert.ok(h.includes("90%"), "conf_pct");
    const opens = (h.match(/data-testid="override-open"/g) || []).length;
    assert.equal(opens, 4, "override-open on 4 final non-ERROR rows");
    assert.match(h, STAMP_RE);
    const hs = await (await get("/results", staff1)).text();
    assert.ok(!hs.includes('data-testid="override-open"'), "staff has no override-open");
    assert.equal((hs.match(/data-testid="result-row"/g) || []).length, 3);
  });

  const target = () => items.find((i) => i.filename === "n10000_v700_g10702_m0_b.png")!;
  await step("override: staff 403 · admin 403 · no session 401", async () => {
    const body = JSON.stringify({ status: "OK", reason: "ตรวจต้นฉบับแล้วถูกต้อง" });
    const h = { "content-type": "application/json" };
    assert.equal((await fetch(`${BASE}/api/items/${target().id}/override`, { method: "POST", body, headers: { ...h, cookie: staff1 } })).status, 403);
    assert.equal((await fetch(`${BASE}/api/items/${target().id}/override`, { method: "POST", body, headers: { ...h, cookie: admin } })).status, 403);
    assert.equal((await fetch(`${BASE}/api/items/${target().id}/override`, { method: "POST", body, headers: h })).status, 401);
  });

  await step("override: reason 9 → 400 · 10 → 200 · original kept", async () => {
    const post = (reason: string, id = target().id) =>
      fetch(`${BASE}/api/items/${id}/override`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: rev },
        body: JSON.stringify({ status: "OK", reason }),
      });
    const r9 = await post("  123456789  ");
    assert.equal(r9.status, 400);
    assert.ok(((await r9.json()) as { message: string }).message);
    const r10 = await post("1234567890");
    assert.equal(r10.status, 200);
    const poison = items.find((i) => i.status === "ERROR")!;
    assert.equal((await post("1234567890", poison.id)).status, 409, "ERROR cannot be overridden");
    const h = await (await get("/results", rev)).text();
    const row = (h.match(/<tr[^>]*data-item="n10000_v700_g10702_m0_b.png"[^>]*>/) || [""])[0];
    assert.ok(row.includes('data-status="OK"'), row);
    assert.ok(row.includes('data-original-status="ALERT"'), row);
  });

  await step("/report + CSV same numbers", async () => {
    const h = await (await get("/report", rev)).text();
    assert.ok(h.includes('data-testid="report-date"') && h.includes('data-testid="report-export-csv"'));
    const rows = h.match(/<tr[^>]*data-testid="report-row"[^>]*>/g) || [];
    assert.equal(rows.length, 2);
    const u1 = rows.find((r) => r.includes('data-unit="U1"'))!;
    // U1: OK(a) + OK(b แก้แล้ว) + INVALID(c) → total 3 · ok 2 · rate 100.0
    assert.ok(u1.includes('data-total="3"') && u1.includes('data-n-ok="2"') && u1.includes('data-ok-rate="100.0"'), u1);
    const csv = await (await get("/api/report.csv", rev)).text();
    const lines = csv.trim().split("\n");
    assert.equal(lines[0], "date,unit,total,ok,warn,alert,invalid,error,ok_rate");
    assert.match(lines[1], /^\d{4}-\d{2}-\d{2},U1,3,2,0,0,1,0,100\.0$/);
    assert.match(lines[2], /^\d{4}-\d{2}-\d{2},U2,2,0,1,0,0,1,0\.0$/);
    assert.match(h, STAMP_RE);
  });

  await step("/telemetry (admin)", async () => {
    const h = await (await get("/telemetry", admin)).text();
    assert.match(h, /data-testid="telemetry-pending"[^>]*>0</);
    const rows = h.match(/<tr[^>]*data-testid="upstream-row"[^>]*>/g) || [];
    assert.ok(rows.length >= 1, "upstream-row");
    assert.ok(rows.every((r) => /data-state="(up|down)"/.test(r) && /data-count="\d+"/.test(r)));
    assert.ok(!h.includes("n10000_v700"), "no invoice data");
    assert.match(h, STAMP_RE);
  });

  await step("G12: pages redirect, APIs 401/403", async () => {
    assert.equal((await get("/results", admin)).status, 307);
    assert.equal((await get("/report", staff1)).status, 307);
    assert.equal((await get("/telemetry", staff1)).status, 307);
    assert.equal((await get("/submit", rev)).status, 307);
    assert.equal((await get("/api/report.csv", staff1)).status, 403);
    assert.equal((await get("/api/telemetry", rev)).status, 403);
    assert.equal((await get("/api/results", admin)).status, 403);
    assert.equal((await get("/api/results")).status, 401);
    assert.equal((await get("/api/me", admin)).status, 200);
  });

  console.log(failed ? `\n${failed} step(s) failed` : "\nall B07 smoke steps passed");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
