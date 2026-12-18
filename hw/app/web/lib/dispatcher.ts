/**
 * web/lib/dispatcher.ts · Outbox Dispatcher (DESIGN §3 · §5 · §6 · G4 · G5 · upstream_stats)
 *
 * วงจร: 1 loop หยิบงานทีละรายการ (transaction ที่ล็อกแถว dispatcher_state → การหยิบเรียงกัน)
 *       แล้วส่ง HTTP ขนานกันใน worker pool ขนาด DISPATCH_CONCURRENCY (ค่าเริ่ม 8)
 *       loop ตื่นทุก 100 ms หรือทันทีเมื่อมีงานใหม่ (wakeDispatcher() จาก POST /api/batches)
 *
 * G4  pickNext(): want_urgent = NOT has_normal OR urgent_streak < 4 · กลุ่มเดียวกันเรียง received_at, id
 *     · FOR UPDATE SKIP LOCKED · seq = seq_counter + 1 เฉพาะการหยิบครั้งแรก (ลองซ้ำ seq คงเดิม)
 * G5  ไม่สำเร็จ (HTTP ≠ 200 รวม 3xx ที่ไม่ตาม redirect · เกิน 60 s · JSON เสีย) → attempt_count + 1
 *     · < 3 → QUEUED อีก 0.5 s × n · = 3 → ERROR · 1 attempt = 1 คำขอ HTTP จริง
 * §6.5 upstream_stats: X-Upstream "a, b" → a = ต่อไม่ได้ (fail) · b = ตัวที่ตอบ
 *     (200 → ok_count + 1 · 502/504 → fail · สถานะอื่นเช่น 500 ของแอป = ยังไม่ล่ม)
 *
 * ใช้จากที่อื่น
 *   startDispatcher()          · เรียกใน instrumentation.ts (ครั้งเดียวต่อ process)
 *   wakeDispatcher()           · หลัง INSERT รายการใหม่ / เปิด Dispatcher
 *   setPaused(bool)            · POST /api/test/dispatcher
 *   resetAll()                 · POST /api/test/reset
 *   pendingNormalCount()       · ค่า P ของ G6 (= telemetry-pending)
 *   getUpstreamRows()          · แถว upstream-row พร้อม state "up"/"down" และ count (หน้า /telemetry)
 *   getTelemetry()             · { pending, upstreams } รวมกัน
 *
 * env: AI_BASE_URL (http://nginx:8080) · AI_API_KEY · DISPATCH_CONCURRENCY (8) · AI_TIMEOUT_MS (60000)
 *      PROMPT_PATH (/app/ai/common/prompt.json) · DISPATCHER_POLL_MS (100) · DISPATCHER_DISABLED=1 (ไม่เริ่มเอง)
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { PoolClient } from "pg";
import { BadJson, parseCompletion, type Parsed, type Raw } from "./answer";
import { ensureDispatcherState, getPool, query, tx, type DispatcherStateRow, type Queryable, type UpstreamStatRow } from "./db";
import { DEFAULT_IMAGE_SIZE, extKind, mimeOf, resizeForModel, sniffImage, toDataUrl } from "./image";
import { statusOf, type RuleStatus } from "./rules";

// ---------- ค่าคงที่ ----------

/** G5: ส่งรวมไม่เกิน 3 ครั้ง */
export const MAX_ATTEMPTS = 3;
/** G4: ขณะมีปกติรอ หยิบด่วนติดกันได้ไม่เกิน 4 */
export const URGENT_STREAK_MAX = 4;
/** G5: ลองซ้ำหลัง 0.5 s × attempt_count */
export const RETRY_BACKOFF_MS = 500;
/** §4: ค้าง PROCESSING เกิน 90 s ตอนเริ่มใหม่ → คืน QUEUED และนับเป็นไม่สำเร็จ 1 ครั้ง */
export const STALE_PROCESSING_SEC = 90;
/** §6.5: last_ok_at เก่ากว่า 30 s (และมีตัวอื่นตอบใน 30 s) → down */
export const UPSTREAM_STALE_SEC = 30;
/** โมเดลที่เว็บใช้เสมอ (LoRA adapter) */
export const MODEL_NAME = "trained";

const envInt = (name: string, def: number, min = 1): number => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v >= min ? Math.floor(v) : def;
};

export function aiBaseUrl(): string {
  return (process.env.AI_BASE_URL || "http://nginx:8080").replace(/\/+$/, "");
}
export function aiTimeoutMs(): number {
  return envInt("AI_TIMEOUT_MS", 60_000);
}
export function concurrency(): number {
  return envInt("DISPATCH_CONCURRENCY", 8);
}
function pollMs(): number {
  return envInt("DISPATCHER_POLL_MS", 100, 10);
}

// ---------- prompt.json (ค่าเดียวกับเทรน/วัดผล/loadgen) ----------

export interface PromptConfig {
  system: string;
  user: string;
  image_size: number;
  max_tokens: number;
  temperature: number;
}

// สำรองเมื่อหาไฟล์ไม่เจอเท่านั้น (ค่าเดียวกับ ai/common/prompt.json · ควรตั้ง PROMPT_PATH)
const FALLBACK_PROMPT: PromptConfig = {
  system:
    "You are an invoice extraction assistant. Transcribe only visible invoice data. Return valid JSON without commentary or markdown.",
  user:
    'Read this invoice and return one JSON object with exactly these keys in this order:\n{"invoice_no": ..., "invoice_date": ..., "seller": ..., "client": ..., "net": ..., "vat": ..., "gross": ...}\nUse the text exactly as printed. Amounts: copy the summary totals as printed (e.g. "$ 8 825,67").\nUse null for any field you cannot read. Output only the JSON.',
  image_size: DEFAULT_IMAGE_SIZE,
  max_tokens: 256,
  temperature: 0,
};

let promptCache: PromptConfig | null = null;

export function promptCandidates(): string[] {
  const list = [
    process.env.PROMPT_PATH,
    "/app/ai/common/prompt.json",
    path.resolve(process.cwd(), "..", "ai", "common", "prompt.json"),
    path.resolve(process.cwd(), "ai", "common", "prompt.json"),
  ];
  return list.filter((p): p is string => typeof p === "string" && p.length > 0);
}

/** อ่าน prompt.json ครั้งเดียว (reload = true เพื่ออ่านใหม่) */
export function loadPrompt(reload = false): PromptConfig {
  if (promptCache && !reload) return promptCache;
  for (const p of promptCandidates()) {
    if (!existsSync(p)) continue;
    const j = JSON.parse(readFileSync(p, "utf8")) as Partial<PromptConfig>;
    if (typeof j.system !== "string" || typeof j.user !== "string") throw new Error(`${p}: missing system/user`);
    promptCache = {
      system: j.system,
      user: j.user,
      image_size: Number.isInteger(j.image_size) && (j.image_size as number) > 0 ? (j.image_size as number) : DEFAULT_IMAGE_SIZE,
      max_tokens: Number.isInteger(j.max_tokens) && (j.max_tokens as number) > 0 ? (j.max_tokens as number) : 256,
      temperature: typeof j.temperature === "number" ? j.temperature : 0,
    };
    return promptCache;
  }
  console.warn(`[dispatcher] prompt.json not found (${promptCandidates().join(", ")}) · using built-in copy`);
  promptCache = FALLBACK_PROMPT;
  return promptCache;
}

/** body ของ POST /v1/chat/completions ตาม DESIGN §5.2 (ไม่ stream) */
export function buildRequestBody(imageDataUrl: string, prompt: PromptConfig = loadPrompt()) {
  return {
    model: MODEL_NAME,
    messages: [
      { role: "system", content: prompt.system },
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: imageDataUrl } },
          { type: "text", text: prompt.user },
        ],
      },
    ],
    temperature: prompt.temperature,
    max_tokens: prompt.max_tokens,
    logprobs: true,
    top_logprobs: 1,
    stream: false,
  };
}

/** header ต้องเป็น ByteString: ชื่อไฟล์ที่ไม่ใช่ ASCII ส่งแบบ encodeURIComponent */
export function headerSafeFilename(name: string): string {
  return /^[\x20-\x7e]*$/.test(name) ? name : encodeURIComponent(name);
}

// ---------- G4 · หยิบงาน ----------

export interface PickedItem {
  id: number;
  filename: string;
  urgent: boolean;
  seq: number;
  /** ครั้งที่กำลังจะส่ง (attempt_count + 1) */
  attempt: number;
}

interface PickRow {
  id: number;
  filename: string;
  urgent: boolean;
  seq: number | null;
  attempt_count: number;
}

const PICK_SQL = `
  SELECT id, filename, urgent, seq, attempt_count FROM items
   WHERE status = 'QUEUED' AND next_attempt_at <= now() AND urgent = $1
   ORDER BY received_at, id
   LIMIT 1 FOR UPDATE SKIP LOCKED`;

/**
 * หยิบ 1 รายการตาม G4 (DESIGN §6.3) · paused หรือไม่มีงาน → null
 * ตั้ง status = PROCESSING · seq (ครั้งแรก) · next_attempt_at = now() (ใช้เป็นเวลาที่หยิบ สำหรับตรวจรายการค้าง)
 */
export async function pickNext(): Promise<PickedItem | null> {
  return tx(async (c) => {
    const st = (
      await c.query<DispatcherStateRow>(
        "SELECT paused, seq_counter, urgent_streak FROM dispatcher_state WHERE id = 1 FOR UPDATE",
      )
    ).rows[0];
    if (!st) {
      await ensureDispatcherState(c);
      return null;
    }
    if (st.paused) return null;

    const hasNormal = (
      await c.query<{ x: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM items
                         WHERE status = 'QUEUED' AND urgent = false AND next_attempt_at <= now()) AS x`,
      )
    ).rows[0].x;
    const wantUrgent = !hasNormal || st.urgent_streak < URGENT_STREAK_MAX;

    let row: PickRow | undefined = (await c.query<PickRow>(PICK_SQL, [wantUrgent])).rows[0];
    if (!row) row = (await c.query<PickRow>(PICK_SQL, [!wantUrgent])).rows[0];
    if (!row) return null;

    const first = row.seq === null;
    const seq = first ? st.seq_counter + 1 : (row.seq as number);
    await c.query(
      "UPDATE items SET status = 'PROCESSING', seq = $2, next_attempt_at = now() WHERE id = $1",
      [row.id, seq],
    );
    await c.query(
      `UPDATE dispatcher_state
          SET seq_counter = seq_counter + $1,
              urgent_streak = CASE WHEN $2::boolean THEN urgent_streak + 1 ELSE 0 END
        WHERE id = 1`,
      [first ? 1 : 0, row.urgent],
    );
    return { id: row.id, filename: row.filename, urgent: row.urgent, seq, attempt: row.attempt_count + 1 };
  });
}

// ---------- เรียกโมเดล ----------

export type AttemptError = "http" | "timeout" | "bad_json";

export interface CallResult {
  ok: boolean;
  /** 0 = timeout หรือต่อไม่ได้ */
  httpStatus: number;
  upstream: string | null;
  requestId: string | null;
  latencyMs: number;
  error: AttemptError | null;
  parsed: Parsed | null;
  status: RuleStatus | null;
  /** raw ที่สร้างได้ (สำเร็จ หรือ JSON เสีย) */
  raw: Raw | null;
  detail?: string;
}

/** เตรียมภาพ: ย่อด้วย image_size · ถ้า sharp อ่านไม่ได้ ส่งไฟล์เดิม (ให้ปลายทางตัดสิน · 400 = ไม่สำเร็จตาม G5) */
export async function prepareImage(image: Buffer, filename: string, size: number): Promise<string> {
  try {
    const r = await resizeForModel(image, size);
    return toDataUrl(r.data, r.mime);
  } catch (err) {
    console.warn(`[dispatcher] resize failed for ${filename}: ${(err as Error).message} · sending original`);
    const kind = sniffImage(image) ?? extKind(filename) ?? "jpeg";
    return toDataUrl(image, mimeOf(kind));
  }
}

/** POST /v1/chat/completions 1 ครั้ง (timeout AI_TIMEOUT_MS) แล้วแปลงคำตอบ */
export async function callModel(opts: {
  filename: string;
  attempt: number;
  imageDataUrl: string;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
}): Promise<CallResult> {
  const url = `${(opts.baseUrl ?? aiBaseUrl()).replace(/\/+$/, "")}/v1/chat/completions`;
  const timeoutMs = opts.timeoutMs ?? aiTimeoutMs();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const t0 = Date.now();
  const base: CallResult = {
    ok: false,
    httpStatus: 0,
    upstream: null,
    requestId: null,
    latencyMs: 0,
    error: null,
    parsed: null,
    status: null,
    raw: null,
  };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.apiKey ?? process.env.AI_API_KEY ?? ""}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Item-Filename": headerSafeFilename(opts.filename),
        "X-Attempt": String(opts.attempt),
      },
      body: JSON.stringify(buildRequestBody(opts.imageDataUrl)),
      signal: ctrl.signal,
      // ไม่ตาม redirect: 3xx = HTTP ≠ 200 = ไม่สำเร็จ 1 ครั้ง (G5) · ถ้าตาม fetch จะส่งซ้ำเองโดยไม่นับครั้ง
      redirect: "manual",
    });
    base.httpStatus = res.status;
    base.upstream = res.headers.get("x-upstream")?.trim() || null;
    base.requestId = res.headers.get("x-request-id")?.trim() || null;
    const text = await res.text(); // ยังอยู่ใต้ AbortController (body ช้าก็ timeout)
    base.latencyMs = Date.now() - t0;
    if (res.status !== 200) {
      return { ...base, error: "http", detail: text.slice(0, 200) };
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return {
        ...base,
        error: "bad_json",
        raw: { text: "", logprobs: [], completion_tokens: null },
        detail: "response body is not JSON",
      };
    }
    try {
      const parsed = parseCompletion(body);
      const status = statusOf({ ...parsed.answer, m: parsed.m });
      return { ...base, ok: true, parsed, status, raw: parsed.raw };
    } catch (err) {
      if (err instanceof BadJson) return { ...base, error: "bad_json", raw: err.raw ?? null, detail: err.message };
      throw err;
    }
  } catch (err) {
    base.latencyMs = Date.now() - t0;
    const aborted = ctrl.signal.aborted || (err as Error)?.name === "AbortError";
    if (base.httpStatus !== 0 && !aborted) {
      // ได้ header แล้วแต่อ่าน body ไม่จบ (การเชื่อมต่อหลุด)
      return { ...base, error: "http", detail: (err as Error).message };
    }
    return { ...base, httpStatus: 0, error: aborted ? "timeout" : "http", detail: (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- §6.5 upstream_stats ----------

/** แยก X-Upstream: "a, b" → ["a","b"] (ตัดช่องว่าง · nginx อาจใช้ " : " เมื่อ redirect ภายใน) */
export function parseUpstreams(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(/\s*,\s*|\s+:\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== "-");
}

export type UpstreamOutcome = { upstream: string; result: "ok" | "fail"; counted: boolean };

/**
 * ผลต่อ upstream จาก 1 คำตอบ (DESIGN §6.5)
 * ที่อยู่ก่อนตัวสุดท้าย = NGINX ต่อไม่ได้ → fail · ตัวสุดท้าย: 200 → ok + นับ · 502/504 → fail · อื่น ๆ → ok (ยังไม่ล่ม) ไม่นับ
 * ไม่มีสถานะ HTTP (timeout ฝั่งเรา) → ไม่บันทึก
 */
export function upstreamOutcomes(header: string | null | undefined, httpStatus: number): UpstreamOutcome[] {
  const list = parseUpstreams(header);
  if (list.length === 0 || httpStatus === 0) return [];
  const out: UpstreamOutcome[] = list.slice(0, -1).map((u) => ({ upstream: u, result: "fail", counted: false }));
  const last = list[list.length - 1];
  if (httpStatus === 502 || httpStatus === 504) out.push({ upstream: last, result: "fail", counted: false });
  else out.push({ upstream: last, result: "ok", counted: httpStatus === 200 });
  return out;
}

/**
 * แถว upstream_stats ที่ต้อง UPSERT จาก 1 คำตอบ: รวมตัวที่ซ้ำ (ผลของตัวหลังสุดชนะ · counted รวมกัน)
 * แล้วเรียงตามชื่อ → ทุก transaction ล็อกแถวลำดับเดียวกัน ("A, B" กับ "B, A" พร้อมกันไม่ deadlock 40P01)
 */
export function upstreamUpdates(header: string | null | undefined, httpStatus: number): UpstreamOutcome[] {
  const by = new Map<string, UpstreamOutcome>();
  for (const o of upstreamOutcomes(header, httpStatus)) {
    const prev = by.get(o.upstream);
    by.set(o.upstream, { upstream: o.upstream, result: o.result, counted: o.counted || (prev?.counted ?? false) });
  }
  return [...by.values()].sort((a, b) => (a.upstream < b.upstream ? -1 : a.upstream > b.upstream ? 1 : 0));
}

export async function recordUpstreams(c: Queryable, header: string | null, httpStatus: number): Promise<void> {
  for (const o of upstreamUpdates(header, httpStatus)) {
    if (o.result === "ok") {
      await c.query(
        `INSERT INTO upstream_stats (upstream, ok_count, last_result, last_ok_at, last_seen_at)
              VALUES ($1, $2, 'ok', now(), now())
         ON CONFLICT (upstream) DO UPDATE
               SET ok_count = upstream_stats.ok_count + EXCLUDED.ok_count,
                   last_result = 'ok', last_ok_at = now(), last_seen_at = now()`,
        [o.upstream, o.counted ? 1 : 0],
      );
    } else {
      await c.query(
        `INSERT INTO upstream_stats (upstream, ok_count, last_result, last_seen_at)
              VALUES ($1, 0, 'fail', now())
         ON CONFLICT (upstream) DO UPDATE SET last_result = 'fail', last_seen_at = now()`,
        [o.upstream],
      );
    }
  }
}

export type UpstreamState = "up" | "down";
export interface UpstreamView extends UpstreamStatRow {
  state: UpstreamState;
}

/**
 * data-state (DESIGN §6.5): down เมื่อ last_result = 'fail'
 * หรือ (last_ok_at เก่ากว่า 30 s และมี upstream อื่นที่ตอบสำเร็จใน 30 s ล่าสุด) · นอกนั้น up
 */
export function upstreamStates(rows: UpstreamStatRow[], now: Date = new Date()): UpstreamView[] {
  const fresh = (d: Date | null) => d !== null && now.getTime() - new Date(d).getTime() <= UPSTREAM_STALE_SEC * 1000;
  return rows.map((r) => {
    let state: UpstreamState = "up";
    if (r.last_result === "fail") state = "down";
    else if (!fresh(r.last_ok_at) && rows.some((o) => o.upstream !== r.upstream && fresh(o.last_ok_at))) state = "down";
    return { ...r, state };
  });
}

/** แถว upstream-row เรียงตามชื่อ พร้อม state */
export async function getUpstreamRows(c: Queryable = getPool()): Promise<UpstreamView[]> {
  const r = await c.query<UpstreamStatRow & { now: Date }>(
    `SELECT upstream, ok_count, last_result, last_ok_at, last_seen_at, now() AS now
       FROM upstream_stats ORDER BY upstream`,
  );
  const now = r.rows[0]?.now ? new Date(r.rows[0].now) : new Date();
  return upstreamStates(
    r.rows.map(({ now: _n, ...row }) => row),
    now,
  );
}

/** P ของ G6 = รายการปกติ QUEUED + PROCESSING ทั้งระบบ (= telemetry-pending) */
export async function pendingNormalCount(c: Queryable = getPool()): Promise<number> {
  const r = await c.query<{ p: number }>(
    "SELECT count(*) AS p FROM items WHERE urgent = false AND status IN ('QUEUED','PROCESSING')",
  );
  return Number(r.rows[0].p);
}

export async function getTelemetry(): Promise<{ pending: number; upstreams: UpstreamView[] }> {
  const [pending, upstreams] = await Promise.all([pendingNormalCount(), getUpstreamRows()]);
  return { pending, upstreams };
}

// ---------- บันทึกผล 1 ครั้ง ----------

export type SaveOutcome = "done" | "retry" | "error" | "gone";

/** 40P01 deadlock · 40001 serialization: PostgreSQL ยกเลิกทั้ง transaction แล้ว → ทำซ้ำได้ปลอดภัย */
const RETRYABLE_PG = new Set(["40P01", "40001"]);
const SAVE_TX_TRIES = 5;

/**
 * บันทึกผลของการส่งครั้งที่ item.attempt ใน transaction เดียว (items · attempts · upstream_stats)
 * รายการถูกลบ/ไม่อยู่ใน PROCESSING แล้ว (เช่น test reset ระหว่างส่ง) → "gone" ไม่บันทึกอะไร
 * ล็อกแถวลำดับเดียวกันทุกครั้ง (items ของตัวเอง → upstream_stats เรียงตามชื่อ) · ถ้ายังโดน 40P01/40001 ทำ transaction ซ้ำ
 */
export async function saveResult(item: Pick<PickedItem, "id" | "attempt">, r: CallResult): Promise<SaveOutcome> {
  for (let i = 1; ; i++) {
    try {
      return await saveResultTx(item, r);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (i >= SAVE_TX_TRIES || !code || !RETRYABLE_PG.has(code)) throw err;
      // หน่วงแบบสุ่มให้ transaction ที่ถูกยกเลิกพร้อมกันไม่กลับมาชนกันอีก
      await new Promise((res) => setTimeout(res, 20 + Math.floor(Math.random() * 150 * i)));
    }
  }
}

async function saveResultTx(item: Pick<PickedItem, "id" | "attempt">, r: CallResult): Promise<SaveOutcome> {
  return tx(async (c: PoolClient) => {
    let outcome: SaveOutcome;
    let updated: number;
    if (r.ok && r.parsed && r.status) {
      const a = r.parsed.answer;
      updated =
        (
          await c.query(
            `UPDATE items SET
                 status = $2, model_status = $2, attempt_count = $3, raw = $4::jsonb,
                 invoice_no = $5, invoice_date = $6, seller = $7, client = $8,
                 net_c = $9, vat_c = $10, gross_c = $11, conf_pct = $12, m_missing = $13, d_cents = $14,
                 upstream = $15, request_id = $16, finished_at = now()
               WHERE id = $1 AND status = 'PROCESSING'`,
            [
              item.id, r.status, item.attempt, JSON.stringify(r.parsed.raw),
              a.invoice_no, a.invoice_date, a.seller, a.client,
              a.net_c, a.vat_c, a.gross_c, a.conf_pct, r.parsed.m, r.parsed.d,
              r.upstream, r.requestId,
            ],
          )
        ).rowCount ?? 0;
      outcome = "done";
    } else if (item.attempt >= MAX_ATTEMPTS) {
      updated =
        (
          await c.query(
            `UPDATE items SET
                 status = 'ERROR', model_status = 'ERROR', attempt_count = $2,
                 raw = COALESCE($3::jsonb, raw),
                 upstream = COALESCE($4, upstream), request_id = COALESCE($5, request_id), finished_at = now()
               WHERE id = $1 AND status = 'PROCESSING'`,
            [item.id, MAX_ATTEMPTS, r.raw ? JSON.stringify(r.raw) : null, r.upstream, r.requestId],
          )
        ).rowCount ?? 0;
      outcome = "error";
    } else {
      updated =
        (
          await c.query(
            `UPDATE items SET
                 status = 'QUEUED', attempt_count = $2,
                 next_attempt_at = now() + ($3::int * interval '1 millisecond'),
                 raw = COALESCE($4::jsonb, raw),
                 upstream = COALESCE($5, upstream), request_id = COALESCE($6, request_id)
               WHERE id = $1 AND status = 'PROCESSING'`,
            [item.id, item.attempt, RETRY_BACKOFF_MS * item.attempt, r.raw ? JSON.stringify(r.raw) : null, r.upstream, r.requestId],
          )
        ).rowCount ?? 0;
      outcome = "retry";
    }
    if (updated === 0) return "gone";
    await c.query(
      `INSERT INTO attempts (item_id, n, http_status, upstream, request_id, latency_ms, error)
            VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [item.id, item.attempt, r.httpStatus, r.upstream, r.requestId, r.latencyMs, r.ok ? null : r.error],
    );
    await recordUpstreams(c, r.upstream, r.httpStatus);
    return outcome;
  });
}

/** ส่ง 1 รายการที่หยิบแล้ว: โหลดภาพ → ย่อ → เรียกโมเดล → บันทึก */
export async function processItem(item: PickedItem): Promise<SaveOutcome> {
  const prompt = loadPrompt();
  const rows = await query<{ image: Buffer | null }>("SELECT image FROM items WHERE id = $1", [item.id]);
  if (rows.length === 0) return "gone";
  const image = rows[0].image ?? Buffer.alloc(0);
  let r: CallResult;
  try {
    const dataUrl = await prepareImage(image, item.filename, prompt.image_size);
    r = await callModel({ filename: item.filename, attempt: item.attempt, imageDataUrl: dataUrl });
  } catch (err) {
    r = {
      ok: false, httpStatus: 0, upstream: null, requestId: null, latencyMs: 0,
      error: "http", parsed: null, status: null, raw: null, detail: (err as Error).message,
    };
  }
  const out = await saveResult(item, r);
  if (!r.ok && process.env.DISPATCHER_QUIET !== "1") {
    console.warn(
      `[dispatcher] item ${item.id} ${item.filename} attempt ${item.attempt}/${MAX_ATTEMPTS} failed: ` +
        `${r.error} http=${r.httpStatus} upstream=${r.upstream ?? "-"} → ${out}${r.detail ? ` (${r.detail.slice(0, 120)})` : ""}`,
    );
  }
  return out;
}

// ---------- รายการค้าง PROCESSING ----------

/**
 * คืนรายการที่ค้าง PROCESSING นานกว่า olderThanSec (ยกเว้นรายการที่ process นี้กำลังส่ง)
 * เป็น QUEUED และนับเป็นไม่สำเร็จ 1 ครั้ง (ครบ 3 → ERROR) · คืนจำนวนรายการที่แก้
 */
export async function recoverStale(olderThanSec = STALE_PROCESSING_SEC, exclude: number[] = []): Promise<number> {
  return tx(async (c) => {
    const stale = (
      await c.query<{ id: number; attempt_count: number; upstream: string | null; request_id: string | null }>(
        `SELECT id, attempt_count, upstream, request_id FROM items
          WHERE status = 'PROCESSING' AND next_attempt_at < now() - ($1::int * interval '1 second')
            AND NOT (id = ANY($2::bigint[]))
          FOR UPDATE SKIP LOCKED`,
        [olderThanSec, exclude],
      )
    ).rows;
    for (const s of stale) {
      const n = Math.min(s.attempt_count + 1, MAX_ATTEMPTS);
      if (n >= MAX_ATTEMPTS) {
        await c.query(
          `UPDATE items SET status = 'ERROR', model_status = 'ERROR', attempt_count = $2, finished_at = now() WHERE id = $1`,
          [s.id, n],
        );
      } else {
        await c.query(
          `UPDATE items SET status = 'QUEUED', attempt_count = $2,
                  next_attempt_at = now() + ($3::int * interval '1 millisecond') WHERE id = $1`,
          [s.id, n, RETRY_BACKOFF_MS * n],
        );
      }
      await c.query(
        `INSERT INTO attempts (item_id, n, http_status, upstream, request_id, latency_ms, error)
              VALUES ($1, $2, 0, NULL, NULL, NULL, 'timeout')`,
        [s.id, n],
      );
    }
    return stale.length;
  });
}

// ---------- API ทดสอบ ----------

export async function setPaused(paused: boolean): Promise<DispatcherStateRow> {
  await ensureDispatcherState();
  const r = await query<DispatcherStateRow>(
    "UPDATE dispatcher_state SET paused = $1 WHERE id = 1 RETURNING id, paused, seq_counter, urgent_streak",
    [paused],
  );
  if (!paused) wakeDispatcher();
  return r[0];
}

/**
 * ล้าง items · batches · attempts · overrides · upstream_stats · seq_counter = 0 · urgent_streak = 0 · paused = false
 * ล็อกแถว dispatcher_state ก่อน จึงไม่ซ้อนกับการหยิบที่กำลังทำ · คำขอที่ส่งไปแล้วจะได้ "gone" ตอนบันทึก
 */
export async function resetAll(): Promise<DispatcherStateRow> {
  const st = await tx(async (c) => {
    await ensureDispatcherState(c);
    await c.query("SELECT 1 FROM dispatcher_state WHERE id = 1 FOR UPDATE");
    await c.query("DELETE FROM overrides");
    await c.query("DELETE FROM attempts");
    await c.query("DELETE FROM items");
    await c.query("DELETE FROM batches");
    await c.query("DELETE FROM upstream_stats");
    return (
      await c.query<DispatcherStateRow>(
        `UPDATE dispatcher_state SET seq_counter = 0, urgent_streak = 0, paused = false
          WHERE id = 1 RETURNING id, paused, seq_counter, urgent_streak`,
      )
    ).rows[0];
  });
  wakeDispatcher();
  return st;
}

// ---------- loop + worker pool ----------

interface DispatcherRuntime {
  running: boolean;
  stopping: boolean;
  inFlight: Map<number, Promise<void>>;
  wake: (() => void) | null;
  wakePending: boolean;
  loop: Promise<void> | null;
  lastRecover: number;
  stats: { picked: number; done: number; retried: number; errors: number; gone: number };
}

type G = typeof globalThis & { __invoiceflowDispatcher?: DispatcherRuntime };
const g = globalThis as G;

function rt(): DispatcherRuntime {
  if (!g.__invoiceflowDispatcher) {
    g.__invoiceflowDispatcher = {
      running: false,
      stopping: false,
      inFlight: new Map(),
      wake: null,
      wakePending: false,
      loop: null,
      lastRecover: 0,
      stats: { picked: 0, done: 0, retried: 0, errors: 0, gone: 0 },
    };
  }
  return g.__invoiceflowDispatcher;
}

/** ปลุก loop ให้หยิบทันที (มีงานใหม่ / เปิด Dispatcher) */
export function wakeDispatcher(): void {
  const r = rt();
  if (r.wake) {
    const w = r.wake;
    r.wake = null;
    w();
  } else r.wakePending = true;
}

function sleepOrWake(ms: number): Promise<void> {
  const r = rt();
  if (r.wakePending) {
    r.wakePending = false;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      if (r.wake === done) r.wake = null;
      resolve();
    }, ms);
    const done = () => {
      clearTimeout(t);
      resolve();
    };
    r.wake = done;
  });
}

export function dispatcherStatus() {
  const r = rt();
  return { running: r.running, inFlight: [...r.inFlight.keys()], concurrency: concurrency(), ...r.stats };
}

async function runLoop(): Promise<void> {
  const r = rt();
  const limit = concurrency();
  let backoff = 0;
  try {
    // ตอนเริ่ม: คืนรายการที่ค้าง PROCESSING เกิน 90 s
    try {
      const n = await recoverStale(STALE_PROCESSING_SEC, []);
      if (n > 0) console.warn(`[dispatcher] recovered ${n} stale PROCESSING item(s)`);
      r.lastRecover = Date.now();
    } catch (err) {
      console.warn(`[dispatcher] recoverStale at start failed: ${(err as Error).message}`);
    }
    while (!r.stopping) {
      if (r.inFlight.size >= limit) {
        await Promise.race([...r.inFlight.values(), sleepOrWake(1000)]);
        continue;
      }
      let item: PickedItem | null = null;
      try {
        if (Date.now() - r.lastRecover > 30_000) {
          r.lastRecover = Date.now();
          // ระหว่างทำงาน: กันรายการกำพร้า (เช่น process อื่นตายระหว่างส่ง) · ไม่แตะรายการที่ process นี้ส่งอยู่
          await recoverStale(STALE_PROCESSING_SEC, [...r.inFlight.keys()]);
        }
        item = await pickNext();
        backoff = 0;
      } catch (err) {
        backoff = Math.min(backoff ? backoff * 2 : 500, 5000);
        console.warn(`[dispatcher] pick failed: ${(err as Error).message} · retry in ${backoff} ms`);
        await sleepOrWake(backoff);
        continue;
      }
      if (!item) {
        await sleepOrWake(pollMs());
        continue;
      }
      r.stats.picked++;
      const it = item;
      const p = processItem(it)
        .then((out) => {
          if (out === "done") r.stats.done++;
          else if (out === "retry") r.stats.retried++;
          else if (out === "error") r.stats.errors++;
          else r.stats.gone++;
        })
        .catch((err) => {
          // บันทึกไม่ได้ (DB หลุด) → รายการค้าง PROCESSING แล้วถูกคืนโดย recoverStale
          console.error(`[dispatcher] item ${it.id} failed to save: ${(err as Error).message}`);
        })
        .finally(() => {
          r.inFlight.delete(it.id);
          wakeDispatcher();
        });
      r.inFlight.set(it.id, p);
    }
  } finally {
    await Promise.allSettled([...r.inFlight.values()]);
    r.running = false;
  }
}

/** เริ่ม Dispatcher (ครั้งเดียวต่อ process · เรียกซ้ำได้) */
export function startDispatcher(): boolean {
  const r = rt();
  if (r.running) return false;
  r.running = true;
  r.stopping = false;
  try {
    loadPrompt();
  } catch (err) {
    console.error(`[dispatcher] prompt.json: ${(err as Error).message}`);
  }
  console.log(`[dispatcher] start · concurrency ${concurrency()} · ${aiBaseUrl()} · timeout ${aiTimeoutMs()} ms`);
  r.loop = runLoop().catch((err) => {
    console.error(`[dispatcher] loop crashed: ${(err as Error).message}`);
    r.running = false;
  });
  return true;
}

/** หยุด loop และรอคำขอที่ค้างจบ (ใช้ใน test) */
export async function stopDispatcher(): Promise<void> {
  const r = rt();
  if (!r.running) return;
  r.stopping = true;
  wakeDispatcher();
  await r.loop;
  r.loop = null;
  r.wakePending = false;
}
