/** /telemetry · admin · telemetry-pending (P ของ G6) · upstream-row (data-upstream · data-state · data-count) · ไม่มีข้อมูลใบแจ้งหนี้ */
import { requirePageRole } from "@/lib/auth";
import TelemetryView from "@/components/TelemetryView";
import { loadTelemetry } from "@/app/api/telemetry/data";

export const dynamic = "force-dynamic";

export default async function TelemetryPage() {
  await requirePageRole("admin");
  const t = await loadTelemetry();
  return (
    <section>
      <h1>สถานะระบบ</h1>
      <TelemetryView initial={t} />
    </section>
  );
}
