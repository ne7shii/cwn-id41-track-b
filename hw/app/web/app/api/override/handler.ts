/**
 * แก้ผล (G8 · FR-10 · V12) · ใช้ร่วมกันโดย
 *   POST /api/items/:id/override   body {status, reason}
 *   POST /api/override             body {item_id, status, reason}
 *
 * ตรวจตามลำดับ: เข้าสู่ระบบ (401) → role = reviewer (403) → status ∈ OK/WARN/ALERT/INVALID (400)
 *   → [...reason.trim()].length >= 10 (400) → มีรายการ (404) → สถานะปัจจุบันเป็นสถานะสุดท้ายที่ไม่ใช่ ERROR (409)
 * ผ่าน → INSERT overrides (old_status = สถานะก่อนแก้ · ผู้แก้ · เวลา · เหตุผลที่ตัดช่องว่างแล้ว)
 *        + UPDATE items.status · model_status และค่าที่อ่านได้ไม่เปลี่ยน
 * ถูกปฏิเสธ → ไม่บันทึกอะไร และตอบ {ok:false, error, message} (หน้าเว็บแสดง message ใน override-error)
 */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { tx } from "@/lib/db";
import { REASON_ERROR, REASON_MAX, canOverride, isOverrideStatus, reasonOk } from "@/components/format";

type Body = Record<string, unknown>;

function fail(status: number, error: string, message: string): NextResponse {
  return NextResponse.json({ ok: false, error, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function readBody(req: Request): Promise<Body> {
  const ct = req.headers.get("content-type") || "";
  try {
    if (ct.includes("application/x-www-form-urlencoded") || ct.includes("multipart/form-data")) {
      const fd = await req.formData();
      return Object.fromEntries([...fd.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    }
    const j = await req.json();
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Body) : {};
  } catch {
    return {};
  }
}

function parseId(v: unknown): number | null {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.trim() : "";
  if (!/^\d{1,15}$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

export async function handleOverride(req: Request, idFromPath?: string): Promise<Response> {
  const user = await requireRole(["reviewer"], req);
  if (user instanceof Response) return user;

  const body = await readBody(req);
  const id = parseId(idFromPath ?? body.item_id ?? body.id);
  if (id === null) return fail(400, "bad_item", "ไม่พบรายการ");

  const status = typeof body.status === "string" ? body.status.trim().toUpperCase() : body.new_status;
  if (!isOverrideStatus(status)) return fail(400, "bad_status", "เลือกสถานะ OK · WARN · ALERT หรือ INVALID");

  const reasonRaw = body.reason;
  if (!reasonOk(reasonRaw)) return fail(400, "reason_too_short", REASON_ERROR);
  const reason = (reasonRaw as string).trim();
  if ([...reason].length > REASON_MAX) return fail(400, "reason_too_long", `เหตุผลยาวได้ไม่เกิน ${REASON_MAX} ตัวอักษร`);

  try {
    const out = await tx(async (c) => {
      const cur = await c.query<{ status: string; model_status: string | null }>(
        "SELECT status, model_status FROM items WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (cur.rows.length === 0) return { kind: "missing" as const };
      const old = cur.rows[0].status;
      if (!canOverride(old)) return { kind: "not_final" as const, old };
      const ins = await c.query<{ id: number; at: Date }>(
        `INSERT INTO overrides (item_id, reviewer_id, old_status, new_status, reason)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, at`,
        [id, user.uid, old, status, reason],
      );
      await c.query("UPDATE items SET status = $2 WHERE id = $1", [id, status]);
      return {
        kind: "ok" as const,
        override: {
          id: ins.rows[0].id,
          item_id: id,
          old_status: old,
          new_status: status,
          original_status: cur.rows[0].model_status,
          reason,
          by: user.username,
          at: new Date(ins.rows[0].at).toISOString(),
        },
      };
    });
    if (out.kind === "missing") return fail(404, "not_found", "ไม่พบรายการ");
    if (out.kind === "not_final") {
      return fail(409, "not_final", `แก้ผลได้เฉพาะรายการที่มีสถานะ OK · WARN · ALERT · INVALID (ตอนนี้ ${out.old})`);
    }
    return NextResponse.json({ ok: true, override: out.override }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[override] error:", (err as Error).message);
    return fail(500, "server_error", "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง");
  }
}
