/**
 * web/lib/db.ts · การเชื่อมต่อ PostgreSQL + migration runner + ชนิดแถวตาม DESIGN §2
 *
 * ใช้:
 *   import { query, one, maybeOne, tx, type ItemRow } from "@/lib/db";
 *   const rows = await query<ItemRow>("SELECT * FROM items WHERE unit = $1", ["U1"]);
 *   await tx(async (c) => { await c.query("SELECT pg_advisory_xact_lock(4103)"); ... });
 *
 * หมายเหตุ
 * - bigint (int8) และ count(*) แปลงเป็น number ของ JS (ยอดเงินเป็นเซนต์ ไม่เกิน 2^53)
 * - numeric (เช่น ผลของ sum()) แปลงเป็น number ด้วย
 * - runMigrations() รันไฟล์ web/db/migrations/*.sql ตามลำดับชื่อ ครั้งเดียวต่อไฟล์
 *   (ตาราง schema_migrations · advisory lock กันรันซ้อน) แล้วยืนยันแถว dispatcher_state id = 1
 * - CLI: `tsx db/migrations/run.ts` (หรือ db/migrate.ts ที่เรียก runMigrations())
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import pg from "pg";
import type { PoolClient, QueryResultRow } from "pg";

// ---------- ชนิดข้อมูล ----------

export type Role = "staff" | "reviewer" | "admin";
export type Unit = "U1" | "U2";
export type FinalStatus = "OK" | "WARN" | "ALERT" | "INVALID";
export type ItemStatus = "QUEUED" | "PROCESSING" | FinalStatus | "ERROR";

export const UNITS: readonly Unit[] = ["U1", "U2"];
export const FINAL_STATUSES: readonly FinalStatus[] = ["OK", "WARN", "ALERT", "INVALID"];
export const ITEM_STATUSES: readonly ItemStatus[] = [
  "QUEUED", "PROCESSING", "OK", "WARN", "ALERT", "INVALID", "ERROR",
];

export interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: Role;
  unit: Unit | null;
}

export interface BatchRow {
  id: number;
  user_id: number;
  unit: Unit;
  urgent: boolean;
  size: number;
  received_at: Date;
}

export interface ItemRaw {
  text?: string;
  logprobs?: unknown;
  completion_tokens?: number;
  [k: string]: unknown;
}

export interface ItemRow {
  id: number;
  batch_id: number;
  unit: Unit;
  urgent: boolean;
  filename: string;
  image: Buffer | null;
  size_bytes: number;
  status: ItemStatus;
  model_status: FinalStatus | "ERROR" | null;
  seq: number | null;
  attempt_count: number;
  next_attempt_at: Date;
  raw: ItemRaw | null;
  invoice_no: string | null;
  invoice_date: string | null;
  seller: string | null;
  client: string | null;
  net_c: number | null;
  vat_c: number | null;
  gross_c: number | null;
  conf_pct: number | null;
  m_missing: number | null;
  d_cents: number | null;
  upstream: string | null;
  request_id: string | null;
  received_at: Date;
  finished_at: Date | null;
}

export interface AttemptRow {
  id: number;
  item_id: number;
  n: number;
  http_status: number;
  upstream: string | null;
  request_id: string | null;
  latency_ms: number | null;
  error: "http" | "timeout" | "bad_json" | null;
  at: Date;
}

export interface OverrideRow {
  id: number;
  item_id: number;
  reviewer_id: number;
  old_status: string;
  new_status: FinalStatus;
  reason: string;
  at: Date;
}

export interface DispatcherStateRow {
  id: 1;
  paused: boolean;
  seq_counter: number;
  urgent_streak: number;
}

export interface UpstreamStatRow {
  upstream: string;
  ok_count: number;
  last_result: "ok" | "fail" | null;
  last_ok_at: Date | null;
  last_seen_at: Date | null;
}

// ---------- Pool ----------

const num = (v: string | null) => (v === null ? null : Number(v));
pg.types.setTypeParser(20, num as (v: string) => number); // int8 / bigint / count(*)
pg.types.setTypeParser(1700, num as (v: string) => number); // numeric

export const DATABASE_URL =
  process.env.DATABASE_URL || "postgres://invoiceflow:invoiceflow@localhost:5432/invoiceflow";

type Globals = typeof globalThis & { __invoiceflowPool?: pg.Pool };
const g = globalThis as Globals;

/** Pool เดียวต่อ process (คงไว้ข้าม hot reload ของ next dev) */
export function getPool(): pg.Pool {
  if (!g.__invoiceflowPool) {
    const pool = new pg.Pool({
      connectionString: DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX || 20),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on("error", (err) => console.error("[db] idle client error:", err.message));
    g.__invoiceflowPool = pool;
  }
  return g.__invoiceflowPool;
}

/** ตัวช่วยที่ใช้ได้ทั้งกับ pool และ client ใน transaction */
export type Queryable = Pick<pg.Pool, "query"> | PoolClient;

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
  client: Queryable = getPool(),
): Promise<T[]> {
  const r = await client.query<T>(text, params as unknown[]);
  return r.rows;
}

/** คืนแถวแรก · ไม่มีแถว → throw */
export async function one<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
  client: Queryable = getPool(),
): Promise<T> {
  const rows = await query<T>(text, params, client);
  if (rows.length === 0) throw new Error(`expected 1 row: ${text.slice(0, 80)}`);
  return rows[0];
}

/** คืนแถวแรกหรือ null */
export async function maybeOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
  client: Queryable = getPool(),
): Promise<T | null> {
  const rows = await query<T>(text, params, client);
  return rows[0] ?? null;
}

/** รัน fn ใน transaction (BEGIN … COMMIT · error → ROLLBACK แล้ว throw ต่อ) */
export async function tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* connection อาจหลุดไปแล้ว */
    }
    throw err;
  } finally {
    client.release();
  }
}

/** ปิด pool (ใช้ใน CLI / test) */
export async function closePool(): Promise<void> {
  const pool = g.__invoiceflowPool;
  g.__invoiceflowPool = undefined;
  if (pool) await pool.end();
}

// ---------- ตัวช่วยของระบบ ----------

/** ยืนยันว่ามีแถว dispatcher_state id = 1 (idempotent) */
export async function ensureDispatcherState(client: Queryable = getPool()): Promise<void> {
  await client.query("INSERT INTO dispatcher_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING");
}

export async function getDispatcherState(client: Queryable = getPool()): Promise<DispatcherStateRow> {
  await ensureDispatcherState(client);
  return one<DispatcherStateRow>(
    "SELECT id, paused, seq_counter, urgent_streak FROM dispatcher_state WHERE id = 1",
    [],
    client,
  );
}

export async function findUserByUsername(username: string): Promise<UserRow | null> {
  return maybeOne<UserRow>(
    "SELECT id, username, password_hash, role, unit FROM users WHERE username = $1",
    [username],
  );
}

// ---------- Migration ----------

const MIGRATION_LOCK = 3430001; // pg_advisory_lock key (ต่างจาก 4103 ของ G6)

export function migrationsDir(): string {
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  return path.join(process.cwd(), "db", "migrations");
}

async function waitForDb(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await getPool().query("SELECT 1");
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/**
 * รัน migration ที่ยังไม่เคยรัน (ไฟล์ *.sql เรียงตามชื่อ) · คืนรายชื่อไฟล์ที่รันรอบนี้
 * แต่ละไฟล์รันใน transaction ของตัวเอง · ล็อกด้วย advisory lock กันหลาย process รันพร้อมกัน
 */
export async function runMigrations(opts: { dir?: string; log?: (m: string) => void } = {}): Promise<string[]> {
  const dir = opts.dir ?? migrationsDir();
  const log = opts.log ?? ((m: string) => console.log(`[migrate] ${m}`));
  await waitForDb(Number(process.env.DB_WAIT_MS || 60_000));

  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const client = await getPool().connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = new Set(
      (await client.query<{ name: string }>("SELECT name FROM schema_migrations")).rows.map((r) => r.name),
    );
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await fs.readFile(path.join(dir, f), "utf8");
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw new Error(`migration ${f} failed: ${(err as Error).message}`);
      }
      applied.push(f);
      log(`applied ${f}`);
    }
    await ensureDispatcherState(client);
    log(applied.length ? `done (${applied.length} applied)` : "up to date");
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => undefined);
    client.release();
  }
  return applied;
}
