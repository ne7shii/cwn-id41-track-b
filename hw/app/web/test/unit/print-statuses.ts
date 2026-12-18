// Helper for rules.test.ts: prints {TD id: status} for TEST-DATA §2 under the current BUG_MODE.
import { QUEUE_CAP, statusOf } from "../../lib/rules";
import { parseCompletion } from "../../lib/answer";
import { TD2_FILES, mockCompletion } from "./fixtures";

const out: Record<string, string> = { QUEUE_CAP: String(QUEUE_CAP) };
for (const r of TD2_FILES) {
  const p = parseCompletion(mockCompletion(r.file));
  out[r.id] = statusOf({ ...p.answer, m: p.m });
}
process.stdout.write(JSON.stringify(out));
