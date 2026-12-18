/** ข้อมูลของ /telemetry (ใช้ร่วมกันระหว่างหน้าเว็บและ GET /api/telemetry) */
import { getTelemetry } from "@/lib/dispatcher";
import type { TelemetryView } from "@/components/format";

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

export async function loadTelemetry(): Promise<TelemetryView> {
  const t = await getTelemetry();
  return {
    pending: Number(t.pending),
    upstreams: t.upstreams
      .map((u) => ({
        upstream: u.upstream,
        ok_count: Number(u.ok_count),
        last_result: u.last_result,
        last_ok_at: iso(u.last_ok_at),
        last_seen_at: iso(u.last_seen_at),
        state: u.state,
      }))
      .sort((a, b) => a.upstream.localeCompare(b.upstream)),
  };
}
