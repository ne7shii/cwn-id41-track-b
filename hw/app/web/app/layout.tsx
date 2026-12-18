/**
 * RootLayout · ทุกหน้ามีแถบเมนูตามบทบาทและ build-stamp (DESIGN §7.4 · FR-14)
 *   build-stamp: `hw-41b-ra2vua · mock · <git sha 7 ตัว> · <UTC>` (โหมด GPU ต่อท้าย `· vast:<instance id>`)
 */
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { getSession } from "@/lib/auth";
import NavBar from "@/components/NavBar";
import { buildStampText } from "@/components/buildStamp";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "InvoiceFlow",
  description: "อ่านใบแจ้งหนี้เป็นชุด · ตรวจยอด · แก้ผล · รายงานรายวัน",
  icons: { icon: "/logo.png" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getSession();
  return (
    <html lang="th">
      <body>
        <NavBar user={user} />
        <main className="container">{children}</main>
        <footer className="footer">
          <span data-testid="build-stamp">{buildStampText()}</span>
        </footer>
      </body>
    </html>
  );
}
