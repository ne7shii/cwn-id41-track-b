/**
 * POST /api/test/reset (ENABLE_TEST_API=1 + X-Test-Key) · DESIGN §6.3 · §7.3
 * ลบ items · batches · attempts · overrides · upstream_stats · seq_counter = 0 · urgent_streak = 0 · paused = false
 * คงบัญชีผู้ใช้ · Dispatcher ทำงานต่อ
 * 200 {ok:true, paused:false, seq_counter:0, urgent_streak:0}
 */
import { NextResponse } from "next/server";
import { resetAll } from "@/lib/dispatcher";
import { guardTestApi } from "../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const denied = guardTestApi(req);
  if (denied) return denied;
  const st = await resetAll();
  return NextResponse.json(
    { ok: true, paused: st.paused, seq_counter: st.seq_counter, urgent_streak: st.urgent_streak },
    { headers: { "Cache-Control": "no-store" } },
  );
}
