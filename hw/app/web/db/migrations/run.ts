// CLI: รัน migration + seed แล้วจบ process · `npx tsx db/migrations/run.ts` (cwd = web/)
// db/migrate.ts (สคริปต์ `npm run migrate`) เรียกแบบเดียวกันได้: import { runMigrations } from "../lib/db"
import { closePool, runMigrations } from "../../lib/db";

runMigrations()
  .then(() => closePool())
  .catch(async (err) => {
    console.error("[migrate] FAILED:", err instanceof Error ? err.message : err);
    await closePool().catch(() => undefined);
    process.exit(1);
  });
