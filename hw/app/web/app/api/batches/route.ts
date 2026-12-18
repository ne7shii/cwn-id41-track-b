/**
 * POST /api/batches · staff ส่งชุด (multipart/form-data: files (หลายไฟล์) + urgent)
 *
 * 201 {ok:true, batch_id, unit, urgent, n, items:[{id, filename}], message:"รับแล้ว n ใบ"}
 * 400 {ok:false, rule:"G1"|"G2"|"G3"|"FORM", error, message, file?}      → แสดง message ใน submit-error
 * 429 {ok:false, rule:"G6", error:"queue_full", message, retry_after, pending} + header Retry-After
 * 401 / 403 (ไม่ได้เข้าสู่ระบบ / ไม่ใช่ staff)
 */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { wakeDispatcher } from "@/lib/dispatcher";
import { badForm, filesFromForm, parseUrgent, submitBatch, type SubmitResult } from "./submit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function respond(r: SubmitResult): NextResponse {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (r.kind === "rejected" && r.status === 429 && r.retryAfter !== undefined) {
    headers["Retry-After"] = String(r.retryAfter);
  }
  return NextResponse.json(r.body, { status: r.status, headers });
}

export async function POST(req: Request) {
  const user = await requireRole(["staff"], req);
  if (user instanceof Response) return user;
  if (!user.unit) return NextResponse.json({ ok: false, error: "forbidden", message: "ไม่มีแผนก" }, { status: 403 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return respond(badForm());
  }
  const files = await filesFromForm(form);
  const urgent = parseUrgent(form.get("urgent"));

  const result = await submitBatch({ uid: user.uid, unit: user.unit }, files, urgent);
  if (result.kind === "created") wakeDispatcher();
  return respond(result);
}
