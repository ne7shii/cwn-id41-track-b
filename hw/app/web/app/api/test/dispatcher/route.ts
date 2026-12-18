/**
 * POST /api/test/dispatcher {"paused": true|false} (ENABLE_TEST_API=1 + X-Test-Key) · DESIGN §6.3 · §7.3
 * paused = true → หยุดหยิบรายการใหม่ (คำขอที่ส่งไปแล้วทำต่อจนจบ) · false → หยิบต่อทันที
 * 200 {ok:true, paused, seq_counter, urgent_streak} · body ผิด → 400
 * GET → สถานะปัจจุบัน + ตัวนับของ process นี้ (ใช้ดูระหว่างทดสอบ)
 */
import { NextResponse } from "next/server";
import { getDispatcherState } from "@/lib/db";
import { dispatcherStatus, setPaused } from "@/lib/dispatcher";
import { guardTestApi } from "../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  const denied = guardTestApi(req);
  if (denied) return denied;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const paused = (body as { paused?: unknown } | null)?.paused;
  if (typeof paused !== "boolean") {
    return NextResponse.json(
      { ok: false, error: "bad_request", message: 'ต้องส่ง JSON {"paused": true|false}' },
      { status: 400, headers: noStore },
    );
  }
  const st = await setPaused(paused);
  return NextResponse.json(
    { ok: true, paused: st.paused, seq_counter: st.seq_counter, urgent_streak: st.urgent_streak },
    { headers: noStore },
  );
}

export async function GET(req: Request) {
  const denied = guardTestApi(req);
  if (denied) return denied;
  const st = await getDispatcherState();
  return NextResponse.json(
    { ok: true, paused: st.paused, seq_counter: st.seq_counter, urgent_streak: st.urgent_streak, worker: dispatcherStatus() },
    { headers: noStore },
  );
}
