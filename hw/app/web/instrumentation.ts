/**
 * web/instrumentation.ts · เริ่ม Dispatcher ครั้งเดียวเมื่อ server ของ Next.js เริ่ม (DESIGN §1 · Dispatcher อยู่ใน process ของ web)
 * ข้ามเมื่อ: runtime ไม่ใช่ nodejs · ระหว่าง next build · DISPATCHER_DISABLED=1
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.DISPATCHER_DISABLED === "1") return;
  const { startDispatcher } = await import("./lib/dispatcher");
  startDispatcher();
}
