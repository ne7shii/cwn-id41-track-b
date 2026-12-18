/**
 * ตรรกะของ POST /api/batches (แยกจาก route.ts เพื่อทดสอบได้ · DESIGN §3 · §6.1 · §6.2)
 *
 * ลำดับ: G1 (1 ≤ n ≤ 30) → G2 (นามสกุล + magic bytes + ≤ 5,242,880 ไบต์ ทุกไฟล์) → G3 (ด่วน ≤ URGENT_MAX)
 *        → BEGIN · pg_advisory_xact_lock(4103) · นับ P (G6 เฉพาะชุดปกติ) → INSERT batch + items (QUEUED) · COMMIT
 * ผิดข้อใด → ไม่บันทึกอะไรเลย
 * ชื่อไฟล์: G2 ตรวจจากชื่อเต็ม (ตัด path แล้ว) · ตัดเหลือ 255 ตัวอักษรตอนบันทึกเท่านั้น (คงนามสกุลไว้)
 */
import type { PoolClient } from "pg";
import { tx } from "@/lib/db";
import { checkUpload } from "@/lib/image";
import { QUEUE_CAP, URGENT_MAX, queueRejects, retryAfterSec } from "@/lib/rules";

/** G1 */
export const MIN_FILES = 1;
export const MAX_FILES = 30;
/** G6 advisory lock key (DESIGN §6.2) */
export const G6_LOCK_KEY = 4103;

export interface UploadFile {
  name: string;
  data: Buffer;
  /** ขนาดที่ผู้ส่งแจ้ง (File.size) */
  size: number;
}

export interface Submitter {
  uid: number;
  unit: "U1" | "U2";
}

export type SubmitResult =
  | {
      kind: "created";
      status: 201;
      body: {
        ok: true;
        batch_id: number;
        unit: string;
        urgent: boolean;
        n: number;
        items: { id: number; filename: string }[];
        message: string;
      };
    }
  | {
      kind: "rejected";
      status: 400 | 429;
      retryAfter?: number;
      body: {
        ok: false;
        rule: "G1" | "G2" | "G3" | "G6" | "FORM";
        error: string;
        message: string;
        file?: string;
        retry_after?: number;
        pending?: number;
      };
    };

export type Rejected = Extract<SubmitResult, { kind: "rejected" }>;

const reject = (
  status: 400 | 429,
  rule: "G1" | "G2" | "G3" | "G6" | "FORM",
  error: string,
  message: string,
  extra: { file?: string; retry_after?: number; pending?: number } = {},
): Rejected => ({
  kind: "rejected",
  status,
  retryAfter: extra.retry_after,
  body: { ok: false, rule, error, message, ...extra },
});

export function badForm(message = "อ่านข้อมูลที่ส่งมาไม่ได้ (ต้องเป็น multipart/form-data ที่มี files และ urgent)"): Rejected {
  return reject(400, "FORM", "bad_form", message);
}

/** ค่า urgent จากฟอร์ม: "true" · "1" · "on" · "yes" → true */
export function parseUrgent(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v !== "string") return false;
  return ["true", "1", "on", "yes"].includes(v.trim().toLowerCase());
}

/** ความยาวชื่อไฟล์ที่เก็บ (นับเป็นตัวอักษร Unicode) */
export const MAX_FILENAME_CHARS = 255;

/**
 * ชื่อไฟล์จากฟอร์ม: ตัด path ออกเท่านั้น (ไม่ตัดความยาว)
 * G2 ต้องตรวจนามสกุลจากชื่อเต็มนี้ · ถ้าตัดก่อน ชื่อยาวที่ลงท้าย ".jpg.pdf" จะเหลือ ".jpg" แล้วผ่าน G2 ผิด
 */
export function cleanFilename(name: string): string {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  return base.trim();
}

/**
 * ชื่อที่บันทึกลง items.filename (หลังผ่าน G2 แล้ว): ไม่เกิน 255 ตัวอักษร
 * ถ้ายาวเกิน ตัดส่วนหน้าแต่คงนามสกุลสุดท้ายไว้ (".jpg" · ".jpeg" · ".png")
 */
export function storedFilename(name: string): string {
  const chars = Array.from(name);
  if (chars.length <= MAX_FILENAME_CHARS) return name;
  const m = /\.[A-Za-z0-9]{1,10}$/.exec(name);
  const ext = m ? m[0] : "";
  return chars.slice(0, MAX_FILENAME_CHARS - ext.length).join("") + ext;
}

/** ตรวจ G1 · G2 · G3 (ไม่แตะฐานข้อมูล) · ผ่าน → null */
export function validateBatch(files: UploadFile[], urgent: boolean): Rejected | null {
  const n = files.length;
  if (n < MIN_FILES) {
    return reject(400, "G1", "batch_size", "กรุณาเลือกรูปอย่างน้อย 1 ใบ (ส่งได้ชุดละ 1–30 ใบ)");
  }
  if (n > MAX_FILES) {
    return reject(400, "G1", "batch_size", `ส่งได้ชุดละไม่เกิน 30 ใบ (เลือกมา ${n} ใบ)`);
  }
  for (const f of files) {
    const p = checkUpload(f.name, f.data, f.size);
    if (p) return reject(400, "G2", p.code === "too_large" ? "file_too_large" : "bad_file_type", p.message, { file: f.name });
  }
  if (urgent && n > URGENT_MAX) {
    return reject(400, "G3", "urgent_limit", `ชุดด่วนส่งได้ไม่เกิน ${URGENT_MAX} ใบ`);
  }
  return null;
}

/** P ของ G6 ภายใน transaction ที่ถือ advisory lock แล้ว */
async function countPending(c: PoolClient): Promise<number> {
  const r = await c.query<{ p: number }>(
    "SELECT count(*) AS p FROM items WHERE urgent = false AND status IN ('QUEUED','PROCESSING')",
  );
  return Number(r.rows[0].p);
}

/** G1–G3 แล้ว G6 + INSERT ใน transaction เดียว */
export async function submitBatch(user: Submitter, files: UploadFile[], urgent: boolean): Promise<SubmitResult> {
  const bad = validateBatch(files, urgent);
  if (bad) return bad;
  const n = files.length;

  return tx<SubmitResult>(async (c) => {
    if (!urgent) {
      await c.query("SELECT pg_advisory_xact_lock($1)", [G6_LOCK_KEY]);
      const p = await countPending(c);
      if (queueRejects(p, n, urgent)) {
        const retry = retryAfterSec(p, n);
        // ไม่มีการเขียนใน transaction นี้ · COMMIT = ROLLBACK
        return reject(429, "G6", "queue_full", `รับไม่ไหว (ค้าง ${p} ใบ) ลองใหม่ในอีก ${retry} วินาที`, {
          retry_after: retry,
          pending: p,
        });
      }
    }
    // เวลาที่รับ = หลังได้ lock (ลำดับ received_at ตรงกับลำดับ id ของชุดที่ผ่าน G6)
    const t = (await c.query<{ t: Date }>("SELECT clock_timestamp() AS t")).rows[0].t;
    const batchId = (
      await c.query<{ id: number }>(
        "INSERT INTO batches (user_id, unit, urgent, size, received_at) VALUES ($1, $2, $3, $4, $5) RETURNING id",
        [user.uid, user.unit, urgent, n, t],
      )
    ).rows[0].id;
    const items: { id: number; filename: string }[] = [];
    for (const f of files) {
      const filename = storedFilename(f.name);
      const id = (
        await c.query<{ id: number }>(
          `INSERT INTO items (batch_id, unit, urgent, filename, image, size_bytes, status, received_at, next_attempt_at)
                VALUES ($1, $2, $3, $4, $5, $6, 'QUEUED', $7, $7) RETURNING id`,
          [batchId, user.unit, urgent, filename, f.data, f.data.length, t],
        )
      ).rows[0].id;
      items.push({ id, filename });
    }
    return {
      kind: "created",
      status: 201,
      body: { ok: true, batch_id: batchId, unit: user.unit, urgent, n, items, message: `รับแล้ว ${n} ใบ` },
    };
  });
}

/** อ่าน FormData → รายการไฟล์ (ทุก entry ที่เป็นไฟล์ · ข้ามช่องไฟล์ว่างที่เบราว์เซอร์ส่งเมื่อไม่ได้เลือก) */
export async function filesFromForm(form: FormData): Promise<UploadFile[]> {
  const out: UploadFile[] = [];
  for (const [, v] of form.entries()) {
    if (typeof v === "string") continue;
    const file = v as File;
    const name = cleanFilename(file.name ?? "");
    if (name === "" && file.size === 0) continue;
    out.push({ name, data: Buffer.from(await file.arrayBuffer()), size: file.size });
  }
  return out;
}

export { QUEUE_CAP, URGENT_MAX };
