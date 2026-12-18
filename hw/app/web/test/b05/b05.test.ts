/**
 * B05 tests · POST /api/batches (G1 G2 G3 G6) · image.ts · Dispatcher (G4 G5 · upstream_stats) · test API · health
 *
 * รัน (cwd = web/):
 *   npx tsx --test test/b05/b05.test.ts                         → เฉพาะส่วนที่ไม่ใช้ฐานข้อมูล
 *   DATABASE_URL=postgres://…/test B05_RESET_DB=1 npx tsx --test test/b05/b05.test.ts
 *     → ทั้งหมด (ลบ/สร้าง schema public ใหม่ · ใช้ฐานทดสอบเท่านั้น)
 * ส่วนที่ใช้ฐานข้อมูลเปิด AI ปลอมใน process (รูปแบบเดียวกับ mock-ai · DESIGN §7.3) แล้วรัน Dispatcher จริง
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { mockCompletion } from "../unit/fixtures";

// ค่า env ต้องตั้งก่อน import โมดูลที่อ่านค่า (BUG_MODE ใน rules.ts)
process.env.DISPATCHER_POLL_MS ??= "20";
process.env.DISPATCHER_QUIET ??= "1";
process.env.PROMPT_PATH ??= path.resolve(__dirname, "..", "..", "..", "ai", "common", "prompt.json");

import { signSession, type SessionUser } from "../../lib/auth";
import { closePool, getPool, query, runMigrations } from "../../lib/db";
import * as D from "../../lib/dispatcher";
import { MAX_IMAGE_BYTES, checkUpload, extKind, resizeForModel, sniffImage, targetSize } from "../../lib/image";
import { QUEUE_CAP } from "../../lib/rules";
import { POST as batchesPOST } from "../../app/api/batches/route";
import {
  MAX_FILENAME_CHARS,
  cleanFilename,
  filesFromForm,
  parseUrgent,
  storedFilename,
  submitBatch,
  validateBatch,
  type UploadFile,
} from "../../app/api/batches/submit";
import { POST as resetPOST } from "../../app/api/test/reset/route";
import { GET as dispGET, POST as dispPOST } from "../../app/api/test/dispatcher/route";
import { GET as healthGET } from "../../app/api/health/route";

const BUG = process.env.BUG_MODE === "1";
const WEB = path.resolve(__dirname, "..", "..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let JPG: Buffer; // JPG 64 × 90 สีเดียว (เหมือน fixture ของผู้สอน)
let PNG: Buffer;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const TEXT = Buffer.from("this is not an image\n");

before(async () => {
  JPG = await sharp({ create: { width: 64, height: 90, channels: 3, background: { r: 200, g: 220, b: 240 } } })
    .jpeg({ quality: 90 })
    .toBuffer();
  PNG = await sharp({ create: { width: 90, height: 64, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0.5 } } })
    .png()
    .toBuffer();
});

const jpg = (name: string, data: Buffer = JPG): UploadFile => ({ name, data, size: data.length });
const padded = (size: number) => Buffer.concat([JPG, Buffer.alloc(size - JPG.length)]);

// ---------------------------------------------------------------- image.ts

describe("image.ts · G2 + ย่อภาพ", () => {
  test("magic bytes + นามสกุล", () => {
    assert.equal(sniffImage(JPG), "jpeg");
    assert.equal(sniffImage(PNG), "png");
    assert.equal(sniffImage(PDF), null);
    assert.equal(sniffImage(TEXT), null);
    assert.equal(sniffImage(Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])), null); // GIF
    assert.equal(extKind("a.JPG"), "jpeg");
    assert.equal(extKind("a.jpeg"), "jpeg");
    assert.equal(extKind("a.png"), "png");
    assert.equal(extKind("a.gif"), null);
    assert.equal(extKind("a.pdf"), null);
    assert.equal(extKind("jpg"), null);
  });
  test("ขนาด 5,242,879 / 5,242,880 รับ · 5,242,881 ปฏิเสธ", () => {
    assert.equal(MAX_IMAGE_BYTES, 5_242_880);
    assert.equal(checkUpload("a_5mb0.jpg", padded(5_242_879)), null);
    assert.equal(checkUpload("a_5mb.jpg", padded(5_242_880)), null);
    assert.equal(checkUpload("a_5mb1.jpg", padded(5_242_881))?.code, "too_large");
  });
  test("PDF · ข้อความเปลี่ยนนามสกุล · นามสกุลไม่ตรงชนิด · ไฟล์ว่าง → ปฏิเสธ", () => {
    assert.equal(checkUpload("invoice.pdf", PDF)?.code, "bad_type");
    assert.equal(checkUpload("invoice.jpg", PDF)?.code, "bad_type");
    assert.equal(checkUpload("fake.jpg", TEXT)?.code, "bad_type");
    assert.equal(checkUpload("x.png", JPG)?.code, "bad_type");
    assert.equal(checkUpload("x.gif", JPG)?.code, "bad_type");
    assert.equal(checkUpload("x.jpg", Buffer.alloc(0))?.code, "empty");
    assert.equal(checkUpload("x.png", PNG), null);
  });
  test("targetSize: ด้านยาว = image_size รักษาสัดส่วน", () => {
    assert.deepEqual(targetSize(2481, 3508, 1024), { width: 724, height: 1024 });
    assert.deepEqual(targetSize(3508, 2481, 1024), { width: 1024, height: 724 });
    assert.deepEqual(targetSize(64, 90, 1024), { width: 728, height: 1024 });
    assert.deepEqual(targetSize(1024, 1024, 1024), { width: 1024, height: 1024 });
  });
  test("resizeForModel → JPEG ด้านยาว 1024 (JPG · PNG มี alpha · JPG ต่อท้ายด้วย 0x00)", async () => {
    for (const src of [JPG, PNG, padded(200_000)]) {
      const r = await resizeForModel(src, 1024);
      assert.equal(sniffImage(r.data), "jpeg");
      const m = await sharp(r.data).metadata();
      assert.equal(Math.max(m.width!, m.height!), 1024);
      assert.equal(m.channels, 3);
      assert.deepEqual({ w: m.width, h: m.height }, { w: r.width, h: r.height });
    }
    const big = await sharp({ create: { width: 2481, height: 3508, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
    const r = await resizeForModel(big, 1024);
    assert.deepEqual([r.width, r.height], [724, 1024]);
  });
});

// ---------------------------------------------------------------- G1 G2 G3 (ไม่ใช้ DB)

describe("validateBatch · G1 G2 G3", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => jpg(`n10000_v700_g10700_m0_${i + 1}.jpg`));
  test("G1: 0 → 400 · 1 · 2 · 29 · 30 → ผ่าน · 31 → 400", () => {
    assert.equal(validateBatch([], false)?.body.rule, "G1");
    for (const n of [1, 2, 29, 30]) assert.equal(validateBatch(many(n), false), null, `n=${n}`);
    const r = validateBatch(many(31), false);
    assert.equal(r?.status, 400);
    assert.equal(r?.body.rule, "G1");
  });
  test("G2: ไฟล์ผิด 1 ไฟล์ → คืนทั้งชุด", () => {
    const r = validateBatch([jpg("a.jpg"), { name: "a_5mb1.jpg", data: padded(5_242_881), size: 5_242_881 }, jpg("b.jpg")], false);
    assert.equal(r?.status, 400);
    assert.equal(r?.body.rule, "G2");
    assert.equal(validateBatch([jpg("invoice.pdf", PDF), jpg("a.jpg")], false)?.body.rule, "G2");
    assert.equal(validateBatch([jpg("fake.jpg", TEXT)], false)?.body.rule, "G2");
    assert.equal(validateBatch([jpg("a_5mb.jpg", padded(5_242_880))], false), null);
  });
  test("G3: ด่วน 4 · 5 → ผ่าน · 6 → 400 ข้อความตาม DESIGN", () => {
    assert.equal(validateBatch(many(4), true), null);
    assert.equal(validateBatch(many(5), true), null);
    const r = validateBatch(many(6), true);
    assert.equal(r?.status, 400);
    assert.equal(r?.body.rule, "G3");
    assert.equal(r?.body.message, "ชุดด่วนส่งได้ไม่เกิน 5 ใบ");
    assert.equal(validateBatch(many(6), false), null);
  });
  test("parseUrgent · cleanFilename", () => {
    for (const v of ["true", "1", "on", "TRUE", "yes"]) assert.equal(parseUrgent(v), true);
    for (const v of ["false", "0", "", null, undefined]) assert.equal(parseUrgent(v), false);
    assert.equal(cleanFilename("C:\\fakepath\\scan.jpg"), "scan.jpg");
    assert.equal(cleanFilename("dir/x/n1_v0_g1_m0.jpg"), "n1_v0_g1_m0.jpg");
  });
  test("G2 ตรวจนามสกุลจากชื่อเต็มก่อนตัดความยาว (ชื่อยาวลงท้าย .jpg.pdf → 400)", async () => {
    // ตัดที่ 255 ตัวอักษรจะเหลือ "....jpg" พอดี ถ้าตรวจหลังตัดจะผ่าน G2 ผิด
    const longPdf = "a".repeat(251) + ".jpg.pdf";
    assert.equal(Array.from(longPdf).length, 259);
    assert.ok(longPdf.slice(0, 255).endsWith(".jpg"));
    const fd = new FormData();
    fd.append("files", new File([new Uint8Array(JPG)], longPdf, { type: "application/pdf" }));
    const files = await filesFromForm(fd);
    assert.equal(files[0].name, longPdf, "filesFromForm ต้องไม่ตัดชื่อ");
    const r = validateBatch(files, false);
    assert.equal(r?.status, 400);
    assert.equal(r?.body.rule, "G2");
    assert.equal(r?.body.file, longPdf);
    // ชื่อยาวที่เป็น .jpg จริง → ผ่าน G2 · ตอนบันทึกตัดเหลือ 255 และคงนามสกุล
    const longJpg = "n10000_v700_g10700_m0_" + "x".repeat(300) + ".jpg";
    assert.equal(validateBatch([jpg(longJpg)], false), null);
    const st = storedFilename(longJpg);
    assert.equal(Array.from(st).length, MAX_FILENAME_CHARS);
    assert.ok(st.endsWith(".jpg") && st.startsWith("n10000_v700_g10700_m0_"));
    assert.equal(storedFilename("short.jpg"), "short.jpg");
    // ตัดตาม code point (ไม่ผ่าครึ่ง surrogate pair)
    const emoji = "😀".repeat(300) + ".png";
    const se = storedFilename(emoji);
    assert.equal(Array.from(se).length, MAX_FILENAME_CHARS);
    assert.ok(se.endsWith("😀.png"));
  });
});

// ---------------------------------------------------------------- dispatcher helpers

describe("dispatcher helpers", () => {
  test("request body ตาม DESIGN §5.2", () => {
    const b = D.buildRequestBody("data:image/jpeg;base64,AAAA", D.loadPrompt(true));
    assert.equal(b.model, "trained");
    assert.equal(b.temperature, 0);
    assert.equal(b.max_tokens, 256);
    assert.equal(b.logprobs, true);
    assert.equal(b.top_logprobs, 1);
    assert.equal(b.stream, false);
    assert.equal(b.messages[0].role, "system");
    const user = b.messages[1].content as { type: string }[];
    assert.deepEqual(user.map((c) => c.type), ["image_url", "text"]);
    assert.equal(D.loadPrompt().image_size, 1024);
  });
  test("X-Upstream → ผลต่อ upstream (§6.5)", () => {
    assert.deepEqual(D.parseUpstreams("127.0.0.1:8002, 127.0.0.1:8001"), ["127.0.0.1:8002", "127.0.0.1:8001"]);
    assert.deepEqual(D.parseUpstreams(""), []);
    assert.deepEqual(D.parseUpstreams(null), []);
    assert.deepEqual(D.upstreamOutcomes("a:1, b:2", 200), [
      { upstream: "a:1", result: "fail", counted: false },
      { upstream: "b:2", result: "ok", counted: true },
    ]);
    assert.deepEqual(D.upstreamOutcomes("b:2", 500), [{ upstream: "b:2", result: "ok", counted: false }]);
    assert.deepEqual(D.upstreamOutcomes("a:1, b:2", 502), [
      { upstream: "a:1", result: "fail", counted: false },
      { upstream: "b:2", result: "fail", counted: false },
    ]);
    assert.deepEqual(D.upstreamOutcomes("b:2", 504)[0].result, "fail");
    assert.deepEqual(D.upstreamOutcomes("b:2", 0), []);
  });
  test("upstreamUpdates: รวมตัวซ้ำ (ผลสุดท้ายชนะ · นับรวม) แล้วเรียงตามชื่อ → ล็อก upstream_stats ลำดับเดียวกันทุกครั้ง", () => {
    assert.deepEqual(D.upstreamUpdates("b:2, a:1", 200), [
      { upstream: "a:1", result: "ok", counted: true },
      { upstream: "b:2", result: "fail", counted: false },
    ]);
    assert.deepEqual(D.upstreamUpdates("b:2, a:1", 502), D.upstreamUpdates("a:1, b:2", 502));
    assert.deepEqual(D.upstreamUpdates("a:1, a:1", 200), [{ upstream: "a:1", result: "ok", counted: true }]);
    assert.deepEqual(D.upstreamUpdates("a:1, a:1", 504), [{ upstream: "a:1", result: "fail", counted: false }]);
    assert.deepEqual(D.upstreamUpdates("a:1", 0), []);
  });
  test("data-state up/down", () => {
    const now = new Date("2026-12-18T10:00:00Z");
    const ago = (s: number) => new Date(now.getTime() - s * 1000);
    const row = (u: string, r: "ok" | "fail", okAgo: number | null) => ({
      upstream: u, ok_count: 1, last_result: r, last_ok_at: okAgo === null ? null : ago(okAgo), last_seen_at: ago(0),
    });
    const s = (rows: ReturnType<typeof row>[]) => D.upstreamStates(rows, now).map((x) => x.state);
    assert.deepEqual(s([row("a", "ok", 1), row("b", "fail", 1)]), ["up", "down"]);
    assert.deepEqual(s([row("a", "ok", 1), row("b", "ok", 31)]), ["up", "down"]);
    assert.deepEqual(s([row("a", "ok", 40), row("b", "ok", 31)]), ["up", "up"]); // ไม่มีใครตอบใน 30 s
    assert.deepEqual(s([row("a", "ok", 31)]), ["up"]);
  });
  test("X-Item-Filename ที่ไม่ใช่ ASCII", () => {
    assert.equal(D.headerSafeFilename("n1_v0_g1_m0.jpg"), "n1_v0_g1_m0.jpg");
    assert.equal(D.headerSafeFilename("ใบแจ้งหนี้.jpg"), encodeURIComponent("ใบแจ้งหนี้.jpg"));
  });
  test("callModel: 307 ไม่ตาม redirect → ไม่สำเร็จ (http 307) · ส่งจริง 1 คำขอ", async () => {
    const seen: string[] = [];
    const server = http.createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`);
      req.resume();
      req.on("end", () => {
        if (req.url === "/v1/chat/completions") {
          res.writeHead(307, { Location: "/elsewhere", "X-Upstream": "10.9.0.1:8001", "X-Request-Id": "r307" }).end();
        } else {
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(mockCompletion("n1_v0_g1_m0.jpg")));
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const port = (server.address() as AddressInfo).port;
      const r = await D.callModel({
        filename: "n1_v0_g1_m0.jpg",
        attempt: 1,
        imageDataUrl: "data:image/jpeg;base64,AAAA",
        baseUrl: `http://127.0.0.1:${port}`,
        apiKey: "k",
        timeoutMs: 5000,
      });
      assert.equal(r.ok, false);
      assert.equal(r.httpStatus, 307);
      assert.equal(r.error, "http");
      assert.equal(r.upstream, "10.9.0.1:8001");
      assert.equal(r.requestId, "r307");
      assert.deepEqual(seen, ["POST /v1/chat/completions"]);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

// ---------------------------------------------------------------- ส่วนที่ใช้ DB

const DB_OK = !!process.env.DATABASE_URL && process.env.B05_RESET_DB === "1";

/** AI ปลอม: ผลจากชื่อไฟล์เหมือน mock-ai + กรณีพิเศษสำหรับทดสอบ */
interface FakeAi {
  url: string;
  calls: { filename: string; attempt: number; auth: string; body: any; path: string }[];
  close(): Promise<void>;
}
async function startFakeAi(): Promise<FakeAi> {
  const calls: FakeAi["calls"] = [];
  let rid = 0;
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const filename = String(req.headers["x-item-filename"] ?? "");
      const attempt = Number(req.headers["x-attempt"] ?? 1);
      let body: any = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        /* */
      }
      calls.push({ filename, attempt, auth: String(req.headers.authorization ?? ""), body, path: String(req.url) });
      const up = filename.includes("failover") ? "10.9.0.2:8002, 10.9.0.1:8001" : attempt % 2 ? "10.9.0.1:8001" : "10.9.0.2:8002";
      const headers = { "Content-Type": "application/json", "X-Request-Id": `req${String(++rid).padStart(29, "0")}`, "X-Upstream": up };
      await sleep(filename.includes("slow") ? 2000 : 15);
      if (res.destroyed) return;
      if (filename.includes("redirect") && req.url !== "/followed") {
        // ถ้า fetch ตาม redirect จะได้ 200 จาก /followed (ส่งซ้ำโดยไม่นับครั้ง)
        res.writeHead(307, { ...headers, Location: "/followed" }).end();
      } else if (filename.includes("poison") || (filename.includes("fail2") && attempt <= 2)) {
        res.writeHead(500, headers).end(JSON.stringify({ error: { message: "Simulated inference failure" } }));
      } else if (filename.includes("badjson")) {
        const c = mockCompletion("x.jpg");
        c.choices[0].message.content = "Sorry, I cannot read this invoice.";
        res.writeHead(200, headers).end(JSON.stringify(c));
      } else if (filename.includes("u502")) {
        res.writeHead(502, { ...headers, "X-Upstream": "10.9.0.3:8003" }).end("bad gateway");
      } else {
        res.writeHead(200, headers).end(JSON.stringify(mockCompletion(filename)));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

type ItemView = {
  id: number; filename: string; urgent: boolean; status: string; model_status: string | null; seq: number | null;
  attempt_count: number; upstream: string | null; request_id: string | null; conf_pct: number | null;
  gross_c: number | null; m_missing: number | null; d_cents: number | null; raw: any;
};
const items = () =>
  query<ItemView>(
    `SELECT id, filename, urgent, status, model_status, seq, attempt_count, upstream, request_id, conf_pct,
            gross_c, m_missing, d_cents, raw FROM items ORDER BY id`,
  );
const pending = () => D.pendingNormalCount();

async function waitFinal(timeoutMs = 20_000): Promise<ItemView[]> {
  const t0 = Date.now();
  for (;;) {
    const rows = await items();
    if (rows.every((r) => !["QUEUED", "PROCESSING"].includes(r.status))) return rows;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout: ${JSON.stringify(rows.map((r) => [r.filename, r.status]))}`);
    await sleep(50);
  }
}

const staff1: SessionUser = { uid: 0, username: "staff1", role: "staff", unit: "U1" };
const staff2: SessionUser = { uid: 0, username: "staff2", role: "staff", unit: "U2" };
const reviewer1: SessionUser = { uid: 0, username: "reviewer1", role: "reviewer", unit: null };
const submit = (files: UploadFile[], urgent = false, who: SessionUser = staff1) =>
  submitBatch({ uid: who.uid, unit: who.unit as "U1" | "U2" }, files, urgent);
const names = (n: number, prefix = "n10000_v700_g10700_m0") =>
  Array.from({ length: n }, (_, i) => jpg(`${prefix}_${String(i + 1).padStart(2, "0")}.jpg`));

async function formRequest(files: { name: string; data: Buffer; type?: string }[], urgent: boolean, who: SessionUser | null) {
  const fd = new FormData();
  for (const f of files) fd.append("files", new File([new Uint8Array(f.data)], f.name, { type: f.type ?? "image/jpeg" }));
  if (urgent) fd.append("urgent", "true");
  const headers: Record<string, string> = {};
  if (who) headers.cookie = `if_session=${await signSession(who)}`;
  return new Request("http://localhost/api/batches", { method: "POST", body: fd, headers });
}

const TEST_HEADERS = { "x-test-key": "hw-test-key", "content-type": "application/json" };

describe("DB · Outbox · Dispatcher", { skip: !DB_OK && "ต้องตั้ง DATABASE_URL และ B05_RESET_DB=1" }, () => {
  let ai: FakeAi;

  before(async () => {
    process.env.ENABLE_TEST_API = "1";
    process.env.TEST_KEY = "hw-test-key";
    ai = await startFakeAi();
    process.env.AI_BASE_URL = ai.url;
    process.env.AI_API_KEY = "test-key-b05";
    process.env.AI_TIMEOUT_MS = "800";
    const pool = getPool();
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await runMigrations({ dir: path.join(WEB, "db", "migrations"), log: () => undefined });
    const ids = await query<{ id: number; username: string }>("SELECT id, username FROM users");
    for (const u of [staff1, staff2, reviewer1]) u.uid = ids.find((x) => x.username === u.username)!.id;
  });

  after(async () => {
    await D.stopDispatcher();
    await ai?.close();
    await closePool();
  });

  const reset = async () => {
    await D.stopDispatcher();
    await D.resetAll();
  };

  test("health → 200 {status:ok}", async () => {
    const r = await healthGET();
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { status: "ok" });
  });

  test("test API: ไม่มี key / ปิดอยู่ → 404 · มี key → ทำงาน", async () => {
    const mk = (h: Record<string, string>, body?: unknown) =>
      new Request("http://localhost/api/test/x", { method: "POST", headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal((await resetPOST(mk({}))).status, 404);
    assert.equal((await resetPOST(mk({ "x-test-key": "wrong" }))).status, 404);
    process.env.ENABLE_TEST_API = "0";
    assert.equal((await resetPOST(mk(TEST_HEADERS))).status, 404);
    assert.equal((await dispPOST(mk(TEST_HEADERS, { paused: true }))).status, 404);
    process.env.ENABLE_TEST_API = "1";
    const p = await dispPOST(mk(TEST_HEADERS, { paused: true }));
    assert.equal(p.status, 200);
    assert.equal((await p.json()).paused, true);
    assert.equal((await dispPOST(mk(TEST_HEADERS, { paused: "yes" }))).status, 400);
    const g = await dispGET(new Request("http://localhost/api/test/dispatcher", { headers: TEST_HEADERS }));
    assert.equal((await g.json()).paused, true);
    const r = await resetPOST(mk(TEST_HEADERS));
    assert.deepEqual(await r.json(), { ok: true, paused: false, seq_counter: 0, urgent_streak: 0 });
  });

  test("POST /api/batches: 401 · 403 · 201 · 400 ไม่บันทึก · urgent", async () => {
    await reset();
    await D.setPaused(true);
    assert.equal((await batchesPOST(await formRequest([{ name: "a.jpg", data: JPG }], false, null))).status, 401);
    assert.equal((await batchesPOST(await formRequest([{ name: "a.jpg", data: JPG }], false, reviewer1))).status, 403);

    const ok = await batchesPOST(await formRequest([{ name: "a.jpg", data: JPG }, { name: "b.png", data: PNG, type: "image/png" }], false, staff1));
    assert.equal(ok.status, 201);
    const body = await ok.json();
    assert.equal(body.ok, true);
    assert.equal(body.n, 2);
    assert.equal(body.unit, "U1");
    assert.deepEqual(body.items.map((x: { filename: string }) => x.filename), ["a.jpg", "b.png"]);

    const bad = await batchesPOST(await formRequest([{ name: "a.jpg", data: JPG }, { name: "invoice.pdf", data: PDF, type: "application/pdf" }], false, staff1));
    assert.equal(bad.status, 400);
    const bb = await bad.json();
    assert.equal(bb.rule, "G2");
    assert.ok(bb.message.length > 0);

    const u6 = await batchesPOST(await formRequest(Array.from({ length: 6 }, (_, i) => ({ name: `u${i}.jpg`, data: JPG })), true, staff1));
    assert.equal(u6.status, 400);
    assert.equal((await u6.json()).message, "ชุดด่วนส่งได้ไม่เกิน 5 ใบ");
    assert.equal((await batchesPOST(await formRequest([], false, staff1))).status, 400);

    const u5 = await batchesPOST(await formRequest(Array.from({ length: 5 }, (_, i) => ({ name: `u${i}.jpg`, data: JPG })), true, staff2));
    assert.equal(u5.status, 201);

    const rows = await query<{ filename: string; unit: string; urgent: boolean; status: string; size_bytes: number; seq: number | null }>(
      "SELECT filename, unit, urgent, status, size_bytes, seq FROM items ORDER BY id",
    );
    assert.equal(rows.length, 7);
    assert.deepEqual(rows.slice(0, 2).map((r) => [r.filename, r.unit, r.urgent, r.status, r.seq]), [
      ["a.jpg", "U1", false, "QUEUED", null],
      ["b.png", "U1", false, "QUEUED", null],
    ]);
    assert.ok(rows.slice(2).every((r) => r.urgent && r.unit === "U2"));
    assert.equal(rows[0].size_bytes, JPG.length);
    assert.equal((await query("SELECT * FROM batches")).length, 2);
  });

  test("G6: P = 199 + 1 รับ · P = 200 + 1 → 429 Retry-After 60 · ด่วนรับเสมอ · P = 190 + 30 → 180", async () => {
    await reset();
    await D.setPaused(true);
    for (let i = 0; i < 6; i++) assert.equal((await submit(names(30))).status, 201);
    assert.equal((await submit(names(19))).status, 201);
    assert.equal(await pending(), 199);
    assert.equal((await submit(names(1))).status, 201); // 200 → รับ
    assert.equal(await pending(), 200);

    const r = await batchesPOST(await formRequest([{ name: "one.jpg", data: JPG }], false, staff1));
    if (BUG) {
      assert.equal(QUEUE_CAP, 201);
      assert.equal(r.status, 201); // BUG-3: 201 ถูกรับ
      return;
    }
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("retry-after"), "60");
    const j = await r.json();
    assert.equal(j.rule, "G6");
    assert.equal(j.retry_after, 60);
    assert.equal(j.message, "รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที");
    assert.equal(await pending(), 200);

    const u = await submit(names(5, "u"), true);
    assert.equal(u.status, 201); // ด่วนข้าม G6
    assert.equal(await pending(), 200);

    // P = 190 → ปกติ 30 (220) → 429 Retry-After 180
    await query("DELETE FROM items WHERE id IN (SELECT id FROM items WHERE urgent = false ORDER BY id DESC LIMIT 10)");
    assert.equal(await pending(), 190);
    const r30 = await submit(names(30));
    assert.equal(r30.status, 429);
    assert.equal(r30.kind === "rejected" && r30.retryAfter, 180);
    // P = 180 → 19 → รับ (199)
    await query("DELETE FROM items WHERE id IN (SELECT id FROM items WHERE urgent = false ORDER BY id DESC LIMIT 10)");
    assert.equal((await submit(names(19))).status, 201);
    assert.equal(await pending(), 199);
  });

  test("G6: ส่งพร้อมกัน 2 ชุดไม่เกินเพดาน (advisory lock)", async () => {
    await reset();
    await D.setPaused(true);
    for (let i = 0; i < 5; i++) await submit(names(30));
    await submit(names(20)); // P = 170
    const rs = await Promise.all([submit(names(30)), submit(names(30)), submit(names(30))]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 429, 429]);
    assert.equal(await pending(), 200);
  });

  /** ส่งตามลำดับขณะหยุด แล้วเปิด → คืน [urgent ตามลำดับ seq] */
  async function seqPattern(batches: [number, boolean][]): Promise<string> {
    await reset();
    await D.setPaused(true);
    let k = 0;
    for (const [n, urgent] of batches) {
      assert.equal((await submit(names(n, `${urgent ? "U" : "N"}${k++}_n10000_v700_g10700_m0`), urgent)).status, 201);
    }
    D.startDispatcher();
    await D.setPaused(false);
    const rows = await waitFinal();
    assert.ok(rows.every((r) => r.status === "OK" && r.attempt_count === 1));
    const bySeq = [...rows].sort((a, b) => a.seq! - b.seq!);
    assert.deepEqual(bySeq.map((r) => r.seq), rows.map((_, i) => i + 1));
    // กลุ่มเดียวกันเรียงตามเวลาที่รับ (id)
    for (const flag of [true, false]) {
      const g = bySeq.filter((r) => r.urgent === flag).map((r) => r.id);
      assert.deepEqual(g, [...g].sort((a, b) => a - b));
    }
    return bySeq.map((r) => (r.urgent ? "U" : "N")).join("");
  }

  test("G4 · V9 / TD-G4-1: ปกติ 10 + ด่วน 5 + 5 → seq 1–4 ด่วน · 5 ปกติ · 6–9 ด่วน · 10 ปกติ · 11–12 ด่วน · 13–20 ปกติ", async () => {
    const p = await seqPattern([[10, false], [5, true], [5, true]]);
    assert.equal(p, "UUUU" + "N" + "UUUU" + "N" + "UU" + "NNNNNNNN");
  });
  test("G4 · TD-G4-2: ด่วน 5 + 5 ไม่มีปกติ → seq 1–10 ด่วน", async () => {
    assert.equal(await seqPattern([[5, true], [5, true]]), "UUUUUUUUUU");
  });
  test("G4 · TD-G4-3: ปกติ 2 + ด่วน 3 → seq 1–3 ด่วน · 4–5 ปกติ", async () => {
    assert.equal(await seqPattern([[2, false], [3, true]]), "UUUNN");
  });

  test("Dispatcher: request ถึง AI ครบ (Bearer · X-Item-Filename · X-Attempt · ภาพย่อ 1024) · บันทึก raw/answer/upstream/request_id", async () => {
    await reset();
    ai.calls.length = 0;
    D.startDispatcher();
    assert.equal((await submit([jpg("n10000_v700_g10700_m0.jpg"), jpg("n10000_v700_g10702_m1.jpg"), jpg("n0_v0_g0_m0.jpg"), jpg("scan.jpg")])).status, 201);
    const rows = await waitFinal();
    assert.deepEqual(rows.map((r) => r.status), ["OK", "ALERT", "INVALID", "OK"]);
    assert.deepEqual(rows.map((r) => r.model_status), ["OK", "ALERT", "INVALID", "OK"]);
    const r0 = rows[0];
    assert.equal(r0.conf_pct, 90);
    assert.equal(r0.gross_c, 10700);
    assert.equal(r0.m_missing, 0);
    assert.equal(r0.d_cents, 0);
    assert.equal(rows[1].m_missing, 1);
    assert.equal(rows[1].d_cents, 2);
    assert.match(r0.request_id!, /^req\d{29}$/);
    assert.equal(r0.upstream, "10.9.0.1:8001");
    assert.deepEqual(Object.keys(r0.raw).sort(), ["completion_tokens", "logprobs", "text"]);
    assert.ok(r0.raw.text.includes('"gross": "$ 107,00"'));
    assert.ok(r0.raw.logprobs.length > 0);
    assert.equal(typeof r0.raw.completion_tokens, "number");

    const call = ai.calls.find((c) => c.filename === "n10000_v700_g10700_m0.jpg")!;
    assert.equal(call.auth, "Bearer test-key-b05");
    assert.equal(call.attempt, 1);
    assert.equal(call.body.model, "trained");
    assert.equal(call.body.logprobs, true);
    assert.equal(call.body.top_logprobs, 1);
    const url: string = call.body.messages[1].content[0].image_url.url;
    assert.ok(url.startsWith("data:image/jpeg;base64,"));
    const m = await sharp(Buffer.from(url.split(",")[1], "base64")).metadata();
    assert.deepEqual([m.width, m.height], [728, 1024]);

    const att = await query<{ n: number; http_status: number; error: string | null; latency_ms: number }>(
      "SELECT n, http_status, error, latency_ms FROM attempts WHERE item_id = $1", [r0.id],
    );
    assert.deepEqual(att.map((a) => [a.n, a.http_status, a.error]), [[1, 200, null]]);
  });

  test("G5 · TD-G5-1: fail2 → ALERT attempts 3 · poison → ERROR 3 · ปกติ → OK 1 · JSON เสีย → ERROR 3 · timeout → ERROR 3", async () => {
    await reset();
    ai.calls.length = 0;
    D.startDispatcher();
    const files = [
      jpg("n10000_v700_g10702_m0_fail2.jpg"),
      jpg("poison_x.jpg"),
      jpg("n10000_v700_g10700_m0.jpg"),
      jpg("badjson_n1_v0_g1_m0.jpg"),
      jpg("slow_n1_v0_g1_m0.jpg"),
    ];
    assert.equal((await submit(files)).status, 201);
    const rows = await waitFinal(30_000);
    const by = Object.fromEntries(rows.map((r) => [r.filename, r]));
    assert.deepEqual([by["n10000_v700_g10702_m0_fail2.jpg"].status, by["n10000_v700_g10702_m0_fail2.jpg"].attempt_count], ["ALERT", 3]);
    assert.deepEqual([by["poison_x.jpg"].status, by["poison_x.jpg"].attempt_count, by["poison_x.jpg"].model_status], ["ERROR", 3, "ERROR"]);
    assert.deepEqual([by["n10000_v700_g10700_m0.jpg"].status, by["n10000_v700_g10700_m0.jpg"].attempt_count], ["OK", 1]);
    assert.deepEqual([by["badjson_n1_v0_g1_m0.jpg"].status, by["badjson_n1_v0_g1_m0.jpg"].attempt_count], ["ERROR", 3]);
    assert.equal(by["badjson_n1_v0_g1_m0.jpg"].raw.text, "Sorry, I cannot read this invoice.");
    assert.deepEqual([by["slow_n1_v0_g1_m0.jpg"].status, by["slow_n1_v0_g1_m0.jpg"].attempt_count], ["ERROR", 3]);
    // ไม่มีครั้งที่ 4 · X-Attempt 1,2,3
    for (const f of ["poison_x.jpg", "n10000_v700_g10702_m0_fail2.jpg"]) {
      assert.deepEqual(ai.calls.filter((c) => c.filename === f).map((c) => c.attempt), [1, 2, 3]);
    }
    const att = await query<{ filename: string; n: number; http_status: number; error: string | null }>(
      "SELECT i.filename, a.n, a.http_status, a.error FROM attempts a JOIN items i ON i.id = a.item_id ORDER BY a.item_id, a.n",
    );
    const of = (f: string) => att.filter((a) => a.filename === f).map((a) => [a.n, a.http_status, a.error]);
    assert.deepEqual(of("n10000_v700_g10702_m0_fail2.jpg"), [[1, 500, "http"], [2, 500, "http"], [3, 200, null]]);
    assert.deepEqual(of("poison_x.jpg"), [[1, 500, "http"], [2, 500, "http"], [3, 500, "http"]]);
    assert.deepEqual(of("badjson_n1_v0_g1_m0.jpg"), [[1, 200, "bad_json"], [2, 200, "bad_json"], [3, 200, "bad_json"]]);
    assert.deepEqual(of("slow_n1_v0_g1_m0.jpg"), [[1, 0, "timeout"], [2, 0, "timeout"], [3, 0, "timeout"]]);
    // seq คงเดิมเมื่อลองซ้ำ: seq_counter = จำนวนรายการ
    assert.equal((await query<{ s: number }>("SELECT seq_counter AS s FROM dispatcher_state"))[0].s, 5);
    assert.deepEqual(rows.map((r) => r.seq).sort((a, b) => a! - b!), [1, 2, 3, 4, 5]);
  });

  test("G5: AI ตอบ 307 → ไม่ตาม redirect · ไม่สำเร็จ 3 ครั้ง = คำขอจริง 3 ครั้ง → ERROR", async () => {
    await reset();
    ai.calls.length = 0;
    D.startDispatcher();
    assert.equal((await submit([jpg("redirect_n1_v0_g1_m0.jpg")])).status, 201);
    const [row] = await waitFinal(15_000);
    assert.deepEqual([row.status, row.model_status, row.attempt_count], ["ERROR", "ERROR", 3]);
    const sent = ai.calls.filter((c) => c.filename === "redirect_n1_v0_g1_m0.jpg");
    assert.deepEqual(sent.map((c) => [c.path, c.attempt]), [
      ["/v1/chat/completions", 1],
      ["/v1/chat/completions", 2],
      ["/v1/chat/completions", 3],
    ]);
    const att = await query<{ n: number; http_status: number; error: string | null }>(
      "SELECT n, http_status, error FROM attempts WHERE item_id = $1 ORDER BY n",
      [row.id],
    );
    assert.deepEqual(att.map((a) => [a.n, a.http_status, a.error]), [[1, 307, "http"], [2, 307, "http"], [3, 307, "http"]]);
    assert.equal(sent.length, att.length, "คำขอที่ส่งจริงต้องเท่ากับจำนวนที่บันทึก");
  });

  test("POST /api/batches: ชื่อยาวลงท้าย .jpg.pdf → 400 G2 ไม่บันทึก · ชื่อยาว .jpg → 201 เก็บ 255 ตัวคงนามสกุล", async () => {
    await reset();
    await D.setPaused(true);
    const longPdf = "a".repeat(251) + ".jpg.pdf";
    const bad = await batchesPOST(await formRequest([{ name: "ok.jpg", data: JPG }, { name: longPdf, data: JPG }], false, staff1));
    assert.equal(bad.status, 400);
    const bj = await bad.json();
    assert.equal(bj.rule, "G2");
    assert.equal(bj.file, longPdf);
    assert.equal((await items()).length, 0);
    const longJpg = "n10000_v700_g10700_m0_" + "y".repeat(300) + ".jpg";
    const good = await batchesPOST(await formRequest([{ name: longJpg, data: JPG }], false, staff1));
    assert.equal(good.status, 201);
    const gj = await good.json();
    const [row] = await items();
    assert.equal(row.filename, gj.items[0].filename);
    assert.equal(Array.from(row.filename).length, 255);
    assert.ok(row.filename.endsWith(".jpg"));
    await D.setPaused(false);
  });

  test("upstream_stats: 200 นับ · ตัวก่อนหน้าใน X-Upstream = fail · 502 = fail · 500 ไม่ล่ม", async () => {
    await reset();
    D.startDispatcher();
    await submit([jpg("a1.jpg"), jpg("n10000_v700_g10702_m0_fail2.jpg")]);
    await waitFinal();
    let rows = await D.getUpstreamRows();
    let by = Object.fromEntries(rows.map((r) => [r.upstream, r]));
    // a1 → 8001 (200) · fail2: 8001 (500) → 8002 (500 = ยังไม่ล่ม) → 8001 (200)
    assert.equal(by["10.9.0.1:8001"].ok_count, 2);
    assert.equal(by["10.9.0.2:8002"].ok_count, 0);
    assert.equal(by["10.9.0.2:8002"].last_result, "ok");
    assert.equal(by["10.9.0.2:8002"].state, "up");

    // NGINX ต่อ 8002 ไม่ได้แล้วไป 8001: "8002, 8001"
    await submit([jpg("failover_n1_v0_g1_m0.jpg")]);
    await waitFinal();
    rows = await D.getUpstreamRows();
    by = Object.fromEntries(rows.map((r) => [r.upstream, r]));
    assert.equal(by["10.9.0.1:8001"].ok_count, 3);
    assert.equal(by["10.9.0.1:8001"].state, "up");
    assert.equal(by["10.9.0.2:8002"].last_result, "fail");
    assert.equal(by["10.9.0.2:8002"].state, "down");
    assert.equal(by["10.9.0.2:8002"].ok_count, 0);

    await submit([jpg("u502_x.jpg")]);
    await waitFinal();
    rows = await D.getUpstreamRows();
    assert.equal(rows.find((r) => r.upstream === "10.9.0.3:8003")?.state, "down");
    const t = await D.getTelemetry();
    assert.equal(t.pending, 0);
    assert.equal(t.upstreams.length, 3);
  });

  test("ค้าง PROCESSING > 90 s → QUEUED และนับเป็นไม่สำเร็จ 1 ครั้ง · ครบ 3 → ERROR", async () => {
    await reset();
    await D.setPaused(true);
    await submit([jpg("stuck1.jpg"), jpg("stuck2.jpg"), jpg("fresh.jpg")]);
    await query(`UPDATE items SET status = 'PROCESSING', seq = id, next_attempt_at = now() - interval '120 seconds' WHERE filename LIKE 'stuck%'`);
    await query(`UPDATE items SET attempt_count = 2 WHERE filename = 'stuck2.jpg'`);
    await query(`UPDATE items SET status = 'PROCESSING', next_attempt_at = now() - interval '10 seconds' WHERE filename = 'fresh.jpg'`);
    assert.equal(await D.recoverStale(), 2);
    const rows = Object.fromEntries((await items()).map((r) => [r.filename, r]));
    assert.deepEqual([rows["stuck1.jpg"].status, rows["stuck1.jpg"].attempt_count], ["QUEUED", 1]);
    assert.deepEqual([rows["stuck2.jpg"].status, rows["stuck2.jpg"].attempt_count], ["ERROR", 3]);
    assert.equal(rows["fresh.jpg"].status, "PROCESSING");
  });

  test("saveResult พร้อมกัน 8 รายการ · X-Upstream สลับ 'A, B' / 'B, A' → ไม่ deadlock (40P01) · attempts ครบ", async () => {
    await reset();
    await D.setPaused(true);
    for (let round = 0; round < 5; round++) {
      await query("DELETE FROM items");
      await query("DELETE FROM upstream_stats");
      await submit(names(8, `dl${round}`));
      await query(`UPDATE items SET status = 'PROCESSING', seq = id, next_attempt_at = now()`);
      const ids = (await items()).map((r) => r.id);
      const outs = await Promise.allSettled(
        ids.map((id, i) =>
          D.saveResult({ id, attempt: 1 }, {
            ok: false, httpStatus: 502, upstream: i % 2 ? "10.9.0.1:8001, 10.9.0.2:8002" : "10.9.0.2:8002, 10.9.0.1:8001",
            requestId: `r${round}_${i}`, latencyMs: 1, error: "http", parsed: null, status: null, raw: null,
          }),
        ),
      );
      const failed = outs.filter((o) => o.status === "rejected").map((o) => String((o as PromiseRejectedResult).reason?.code ?? o));
      assert.deepEqual(failed, [], `round ${round}`);
      assert.ok(outs.every((o) => o.status === "fulfilled" && o.value === "retry"));
      assert.equal((await query<{ n: number }>("SELECT count(*) AS n FROM attempts a JOIN items i ON i.id = a.item_id"))[0].n, 8);
      const st = await D.getUpstreamRows();
      assert.deepEqual(st.map((r) => [r.upstream, r.last_result, r.state]), [
        ["10.9.0.1:8001", "fail", "down"],
        ["10.9.0.2:8002", "fail", "down"],
      ]);
    }
  });

  test("30 ใบ (TD-G1-1) ได้สถานะสุดท้ายครบ · worker pool ส่งขนาน", async () => {
    await reset();
    ai.calls.length = 0;
    D.startDispatcher();
    const t0 = Date.now();
    assert.equal((await submit(names(30))).status, 201);
    const rows = await waitFinal();
    assert.ok(rows.every((r) => r.status === "OK" && r.attempt_count === 1));
    assert.ok(Date.now() - t0 < 10_000);
    assert.equal(D.dispatcherStatus().concurrency, 8);
  });

  test("reset ล้างทุกตาราง · seq กลับเป็น 0 · Dispatcher ยังทำงาน", async () => {
    D.startDispatcher();
    await submit(names(2));
    await waitFinal();
    await D.resetAll();
    for (const t of ["items", "batches", "attempts", "overrides", "upstream_stats"]) {
      assert.equal((await query<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))[0].n, 0, t);
    }
    const st = (await query("SELECT paused, seq_counter, urgent_streak FROM dispatcher_state"))[0];
    assert.deepEqual(st, { paused: false, seq_counter: 0, urgent_streak: 0 });
    assert.equal((await query("SELECT count(*)::int AS n FROM users"))[0].n, 4);
    await submit(names(1));
    const rows = await waitFinal();
    assert.equal(rows[0].seq, 1);
    assert.equal(rows[0].status, "OK");
  });
});
