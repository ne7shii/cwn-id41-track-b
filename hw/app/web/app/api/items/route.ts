/** GET /api/items → เหมือน GET /api/results (staff แผนกตัวเอง · reviewer ทุกแผนก · ใหม่อยู่บน) */
import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { loadResults } from "@/app/api/results/data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await requireRole(["staff", "reviewer"], req);
  if (user instanceof Response) return user;
  return NextResponse.json({ items: await loadResults(user) }, { headers: { "Cache-Control": "no-store" } });
}
