/**
 * /results · staff (แผนกตัวเอง) · reviewer (ทุกแผนก)
 *   result-row: data-item · data-unit · data-urgent · data-status · data-original-status · data-seq
 *               data-attempts · data-upstream · data-request-id
 *   ไม่แบ่งหน้า · ใหม่อยู่บน · รีเฟรชทุก 1 วินาที (GET /api/results) · หัวใบ 4 ช่อง · ยอดเป็นดอลลาร์ · conf_pct · M · D
 *   override-open (reviewer · สถานะสุดท้ายที่ไม่ใช่ ERROR) → กล่อง override-status · override-reason · override-submit · override-error
 */
import { requirePageRole } from "@/lib/auth";
import ResultsTable from "@/components/ResultsTable";
import { loadResults } from "@/app/api/results/data";

export const dynamic = "force-dynamic";

export default async function ResultsPage() {
  const user = await requirePageRole(["staff", "reviewer"]);
  const items = await loadResults(user);
  return (
    <section>
      <h1>ผลการอ่านใบแจ้งหนี้</h1>
      <ResultsTable initial={items} canEdit={user.role === "reviewer"} scope={user.unit ?? "ALL"} />
    </section>
  );
}
