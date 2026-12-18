/**
 * POST /api/items/:id/override  body {status, reason} (JSON หรือฟอร์ม)
 *   200 {ok:true, override:{…}} · 400 {ok:false, error, message} · 401 · 403 (ไม่ใช่ reviewer) · 404 · 409 (ERROR / ยังไม่เสร็จ)
 *   middleware ให้ staff ผ่าน prefix /api/items ได้ จึงตรวจ requireRole("reviewer") ใน handler เอง
 */
import { handleOverride } from "@/app/api/override/handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handleOverride(req, id);
}
