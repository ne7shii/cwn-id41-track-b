/**
 * POST /api/override  body {item_id, status, reason} → เหมือน POST /api/items/:id/override
 *   reviewer เท่านั้น (401/403) · [...reason.trim()].length >= 10 (400) · ดู ./handler.ts
 */
import { handleOverride } from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handleOverride(req);
}
