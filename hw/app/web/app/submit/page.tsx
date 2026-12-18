/** /submit · staff · submit-files · submit-urgent · submit-send · submit-error (POST /api/batches) */
import { requirePageRole } from "@/lib/auth";
import SubmitForm from "@/components/SubmitForm";
import { UNIT_LABEL } from "@/components/NavBar";

export const dynamic = "force-dynamic";

export default async function SubmitPage() {
  const user = await requirePageRole("staff");
  return (
    <section className="card">
      <h1>ส่งใบแจ้งหนี้</h1>
      <p className="muted">
        แผนก {UNIT_LABEL[user.unit ?? ""] ?? user.unit} · ชุดละ 1–30 รูป (JPG/PNG ไม่เกิน 5 MB ต่อรูป) · ชุดด่วนไม่เกิน 5 รูป
      </p>
      <SubmitForm />
    </section>
  );
}
