/** หน้าแรก: เข้าสู่ระบบแล้ว → หน้าหลักของบทบาท (staff /submit · reviewer /results · admin /telemetry) · ยังไม่เข้า → /login */
import { redirect } from "next/navigation";
import { getSession, homeFor } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getSession();
  redirect(user ? homeFor(user.role) : "/login");
}
