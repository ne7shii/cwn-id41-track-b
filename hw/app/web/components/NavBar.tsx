/**
 * NavBar · โลโก้ + เมนูตามบทบาท (G12) + ผู้ใช้ปัจจุบัน + ออกจากระบบ (server component)
 */
import Link from "next/link";
import LogoutButton from "./LogoutButton";
import type { SessionUser } from "@/lib/auth";

const MENU: Record<SessionUser["role"], { href: string; label: string }[]> = {
  staff: [
    { href: "/submit", label: "ส่งงาน" },
    { href: "/results", label: "ผล" },
  ],
  reviewer: [
    { href: "/results", label: "ผล" },
    { href: "/report", label: "รายงานรายวัน" },
  ],
  admin: [{ href: "/telemetry", label: "สถานะระบบ" }],
};

const ROLE_LABEL: Record<SessionUser["role"], string> = {
  staff: "ผู้ส่งงาน",
  reviewer: "ผู้ตรวจทาน",
  admin: "ผู้ดูแลระบบ",
};

export const UNIT_LABEL: Record<string, string> = { U1: "U1 · จัดซื้อ", U2: "U2 · คลังสินค้า" };

export default function NavBar({ user }: { user: SessionUser | null }) {
  return (
    <header className="topbar">
      <Link href={user ? "/" : "/login"} className="brand" prefetch={false}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="InvoiceFlow" width={32} height={32} />
        <span>InvoiceFlow</span>
      </Link>
      {user && (
        <nav className="menu">
          {MENU[user.role].map((m) => (
            <Link key={m.href} href={m.href} prefetch={false}>
              {m.label}
            </Link>
          ))}
        </nav>
      )}
      <div className="who">
        {user ? (
          <>
            <span data-testid="current-user" data-role={user.role} data-unit={user.unit ?? ""}>
              {user.username} · {ROLE_LABEL[user.role]}
              {user.unit ? ` · ${UNIT_LABEL[user.unit] ?? user.unit}` : ""}
            </span>
            <LogoutButton />
          </>
        ) : (
          <a href="/login" className="btn btn-ghost">
            เข้าสู่ระบบ
          </a>
        )}
      </div>
    </header>
  );
}
