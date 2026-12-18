/**
 * /report · reviewer · report-date (ค่าเริ่ม = วันนี้ Asia/Bangkok) · report-row · report-export-csv (GET /api/report.csv)
 *   report-row: data-unit · data-ok-rate · data-alert · data-total · data-n-ok · data-n-warn · data-n-alert · data-n-invalid · data-n-error
 */
import { requirePageRole } from "@/lib/auth";
import { bangkokDate } from "@/lib/report";
import ReportView from "@/components/ReportView";
import { pickDate, reportRows, toView } from "@/app/api/report/data";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ReportPage({ searchParams }: { searchParams: SP }) {
  await requirePageRole("reviewer");
  const sp = await searchParams;
  const raw = Array.isArray(sp.date) ? sp.date[0] : sp.date;
  const date = pickDate(raw) ?? bangkokDate();
  const rows = (await reportRows(date)).map(toView);
  return (
    <section>
      <h1>รายงานรายวัน</h1>
      <ReportView initialDate={date} initialRows={rows} today={bangkokDate()} />
    </section>
  );
}
