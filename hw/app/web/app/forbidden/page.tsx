/** /forbidden · แจ้งว่าไม่มีสิทธิ์ (G12) */
import Link from "next/link";

export const dynamic = "force-dynamic";

export default function Forbidden() {
  return (
    <section className="card narrow">
      <h1>ไม่มีสิทธิ์</h1>
      <p data-testid="forbidden">บัญชีนี้ไม่มีสิทธิ์เปิดหน้านี้</p>
      <p>
        <Link href="/" prefetch={false}>
          กลับหน้าหลัก
        </Link>{" "}
        · <a href="/login">เข้าสู่ระบบด้วยบัญชีอื่น</a>
      </p>
    </section>
  );
}
