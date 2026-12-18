/**
 * B03 tests · schema · seed · auth · G12
 * รัน (cwd = web/):  npx tsx --test test/b03/b03.test.ts
 * ส่วนที่ต่อฐานข้อมูลรันเมื่อมี DATABASE_URL (ต้องเป็นฐานทดสอบ: ทดสอบจะลบ/สร้าง schema public ใหม่เมื่อ B03_RESET_DB=1)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";
import {
  accessFor,
  homeFor,
  safeNext,
  signSession,
  verifySession,
  verifyPassword,
  type Role,
  type SessionUser,
} from "../../lib/auth";

const WEB = path.resolve(__dirname, "..", "..");
const staff1: SessionUser = { uid: 1, username: "staff1", role: "staff", unit: "U1" };

describe("session cookie (HMAC)", () => {
  test("sign → verify roundtrip", async () => {
    const t = await signSession(staff1);
    assert.deepEqual(await verifySession(t), staff1);
  });
  test("tampered payload / signature rejected", async () => {
    const t = await signSession(staff1);
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ uid: 1, u: "staff1", r: "reviewer", unit: null, exp: 9e9 })).toString("base64url");
    assert.equal(await verifySession(`${forged}.${sig}`), null);
    assert.equal(await verifySession(`${body}.${sig.slice(0, -2)}AA`), null);
    assert.equal(await verifySession(body), null);
    assert.equal(await verifySession(""), null);
    assert.equal(await verifySession(undefined), null);
  });
  test("wrong secret rejected", async () => {
    const t = await signSession(staff1, { secret: "a" });
    assert.equal(await verifySession(t, { secret: "b" }), null);
  });
  test("expired rejected", async () => {
    const t = await signSession(staff1, { ttlSec: 10, now: 1000 });
    assert.ok(await verifySession(t, { now: 1005 }));
    assert.equal(await verifySession(t, { now: 1010 }), null);
  });
});

describe("G12 access table", () => {
  const u = (role: Role) => ({ role });
  const cases: Array<[Role | null, string, string]> = [
    [null, "/login", "public"],
    [null, "/api/health", "public"],
    [null, "/api/test/reset", "public"],
    [null, "/api/auth/login", "public"],
    [null, "/results", "unauthenticated"],
    [null, "/api/batches", "unauthenticated"],
    [null, "/", "unauthenticated"],
    // staff
    ["staff", "/submit", "allow"],
    ["staff", "/results", "allow"],
    ["staff", "/api/batches", "allow"],
    ["staff", "/api/results", "allow"],
    ["staff", "/telemetry", "forbidden"], // TD-G12-4
    ["staff", "/report", "forbidden"], // TD-G12-5
    ["staff", "/api/override", "forbidden"], // TD-G8-6
    ["staff", "/api/items/5/override", "allow"], // route itself must requireRole('reviewer')
    ["staff", "/api/report.csv", "forbidden"],
    ["staff", "/api/telemetry", "forbidden"],
    // reviewer
    ["reviewer", "/results", "allow"], // TD-G12-6
    ["reviewer", "/report", "allow"],
    ["reviewer", "/api/override", "allow"],
    ["reviewer", "/api/report.csv", "allow"],
    ["reviewer", "/submit", "forbidden"],
    ["reviewer", "/api/batches", "forbidden"],
    ["reviewer", "/telemetry", "forbidden"],
    // admin: /telemetry only
    ["admin", "/telemetry", "allow"],
    ["admin", "/api/telemetry", "allow"],
    ["admin", "/api/me", "allow"],
    ["admin", "/", "allow"],
    ["admin", "/submit", "forbidden"], // TD-G12-2
    ["admin", "/api/batches", "forbidden"],
    ["admin", "/results", "forbidden"], // TD-G12-3
    ["admin", "/report", "forbidden"],
    ["admin", "/api/override", "forbidden"],
    ["admin", "/api/results", "forbidden"],
    ["admin", "/api/items", "forbidden"],
    ["admin", "/something-else", "forbidden"],
    // prefix boundary
    ["staff", "/submitx", "allow"],
    ["staff", "/reports", "allow"],
  ];
  for (const [role, p, want] of cases) {
    test(`${role ?? "anon"} ${p} → ${want}`, () => {
      assert.equal(accessFor(role ? u(role) : null, p), want);
    });
  }
  test("homeFor / safeNext", () => {
    assert.equal(homeFor("staff"), "/submit");
    assert.equal(homeFor("reviewer"), "/results");
    assert.equal(homeFor("admin"), "/telemetry");
    assert.equal(safeNext("admin", "/results"), "/telemetry");
    assert.equal(safeNext("reviewer", "/report?date=2026-12-18"), "/report?date=2026-12-18");
    assert.equal(safeNext("staff", "//evil.example"), "/submit");
    assert.equal(safeNext("staff", "https://evil.example"), "/submit");
    assert.equal(safeNext("staff", "/api/results"), "/submit");
  });
});

describe("migration 001 matches DESIGN §2", () => {
  const sql = readFileSync(path.join(WEB, "db/migrations/001_init.sql"), "utf8");
  const table = (name: string) => {
    const m = sql.match(new RegExp(`CREATE TABLE ${name} \\(([\\s\\S]*?)\\n\\);`));
    assert.ok(m, `table ${name}`);
    return m![1];
  };
  const expect: Record<string, string[]> = {
    users: ["id serial", "username text", "password_hash text", "role text", "unit text"],
    batches: ["id serial", "user_id int", "unit text", "urgent boolean", "size int", "received_at timestamptz"],
    items: [
      "id bigserial", "batch_id int", "unit text", "urgent boolean", "filename text", "image bytea", "size_bytes int",
      "status text", "model_status text", "seq int", "attempt_count int", "next_attempt_at timestamptz", "raw jsonb",
      "invoice_no text", "invoice_date text", "seller text", "client text", "net_c bigint", "vat_c bigint",
      "gross_c bigint", "conf_pct int", "m_missing int", "d_cents bigint", "upstream text", "request_id text",
      "received_at timestamptz", "finished_at timestamptz",
    ],
    attempts: ["id bigserial", "item_id bigint", "n int", "http_status int", "upstream text", "request_id text", "latency_ms int", "error text", "at timestamptz"],
    overrides: ["id bigserial", "item_id bigint", "reviewer_id int", "old_status text", "new_status text", "reason text", "at timestamptz"],
    dispatcher_state: ["id int", "paused boolean", "seq_counter int", "urgent_streak int"],
    upstream_stats: ["upstream text", "ok_count int", "last_result text", "last_ok_at timestamptz", "last_seen_at timestamptz"],
  };
  for (const [t, cols] of Object.entries(expect)) {
    test(`table ${t}`, () => {
      const body = table(t).split("\n").map((l) => l.trim().replace(/\s+/g, " "));
      for (const c of cols) assert.ok(body.some((l) => l.startsWith(c + " ") || l.startsWith(c + ",") || l === c), `${t}.${c}`);
    });
  }
  test("pick index", () => {
    assert.match(sql, /CREATE INDEX items_pick ON items \(urgent DESC, received_at, id\) WHERE status = 'QUEUED';/);
    assert.match(sql, /items \(unit, received_at\)/);
  });
});

const DB = process.env.DATABASE_URL;
describe("database (migrate · seed · login)", { skip: !DB && "DATABASE_URL not set" }, () => {
  // import แบบ lazy เพื่อให้ส่วน unit test รันได้โดยไม่ต้องมี pg
  const load = () => import("../../lib/db");
  after(async () => (await load()).closePool());

  test("runMigrations idempotent", async () => {
    const db = await load();
    if (process.env.B03_RESET_DB === "1") {
      await db.query("DROP SCHEMA public CASCADE");
      await db.query("CREATE SCHEMA public");
    }
    const first = await db.runMigrations({ dir: path.join(WEB, "db/migrations"), log: () => undefined });
    if (process.env.B03_RESET_DB === "1") assert.deepEqual(first, ["001_init.sql", "002_seed.sql"]);
    assert.deepEqual(await db.runMigrations({ dir: path.join(WEB, "db/migrations"), log: () => undefined }), []);
  });

  test("seed 4 accounts", async () => {
    const db = await load();
    const rows = await db.query<{ username: string; role: string; unit: string | null }>(
      "SELECT username, role, unit FROM users ORDER BY username",
    );
    assert.deepEqual(rows, [
      { username: "admin1", role: "admin", unit: null },
      { username: "reviewer1", role: "reviewer", unit: null },
      { username: "staff1", role: "staff", unit: "U1" },
      { username: "staff2", role: "staff", unit: "U2" },
    ]);
    const h = await db.one<{ password_hash: string }>("SELECT password_hash FROM users WHERE username='staff2'");
    assert.match(h.password_hash, /^\$2[aby]\$10\$/);
    assert.ok(await verifyPassword("Hw-test-pass", h.password_hash));
  });

  test("authenticate", async () => {
    const { authenticate } = await import("../../lib/auth");
    const s1 = await authenticate("staff1", "Hw-test-pass");
    assert.equal(s1?.role, "staff");
    assert.equal(s1?.unit, "U1");
    assert.equal((await authenticate("admin1", "Hw-test-pass"))?.role, "admin");
    assert.equal(await authenticate("staff1", "wrong-pass"), null); // TD-LOGIN-1
    assert.equal(await authenticate("nobody", "Hw-test-pass"), null);
  });

  test("dispatcher_state always id=1", async () => {
    const db = await load();
    const st = await db.getDispatcherState();
    assert.equal(st.id, 1);
    await assert.rejects(db.query("DELETE FROM dispatcher_state"));
    await assert.rejects(db.query("TRUNCATE dispatcher_state"));
    await assert.rejects(db.query("INSERT INTO dispatcher_state (id) VALUES (2)"));
    assert.equal((await db.query("SELECT 1 FROM dispatcher_state")).length, 1);
  });

  test("bigint columns come back as number · constraints", async () => {
    const db = await load();
    await db.tx(async (c) => {
      const b = await db.one<{ id: number }>(
        "INSERT INTO batches (user_id, unit, urgent, size) SELECT id, 'U1', false, 1 FROM users WHERE username='staff1' RETURNING id",
        [],
        c,
      );
      const it = await db.one<{ id: number; gross_c: number }>(
        "INSERT INTO items (batch_id, unit, filename, size_bytes, gross_c) VALUES ($1,'U1','a.jpg',3,10700) RETURNING id, gross_c",
        [b.id],
        c,
      );
      assert.equal(typeof it.id, "number");
      assert.equal(it.gross_c, 10700);
      const cnt = await db.one<{ n: number }>("SELECT count(*) AS n FROM items WHERE id = $1", [it.id], c);
      assert.equal(cnt.n, 1);
      await c.query("SAVEPOINT s");
      await assert.rejects(c.query("INSERT INTO overrides (item_id, reviewer_id, old_status, new_status, reason) SELECT $1, id, 'OK', 'WARN', ' 123456789 ' FROM users WHERE username='reviewer1'", [it.id]));
      await c.query("ROLLBACK TO SAVEPOINT s");
      await c.query("INSERT INTO overrides (item_id, reviewer_id, old_status, new_status, reason) SELECT $1, id, 'OK', 'WARN', 'ตรวจแล้วถูกต้อง' FROM users WHERE username='reviewer1'", [it.id]);
      await c.query("ROLLBACK"); // ไม่ทิ้งข้อมูลทดสอบ
      await c.query("BEGIN"); // ให้ tx() COMMIT ได้
    });
  });
});
