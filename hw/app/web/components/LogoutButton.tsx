"use client";
/**
 * ออกจากระบบ · POST /api/auth/logout (JSON → 200 + ลบคุกกี้) แล้วไป /login แบบ path สัมพัทธ์
 * (ไม่ตามลิงก์ GET เพราะ Location ของ redirect ฝั่ง server อาจเป็น host อื่น เช่น localhost แทน 127.0.0.1 ทำให้คุกกี้ไม่ตาม)
 */
import { useState } from "react";

export default function LogoutButton() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost"
      data-testid="logout"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await fetch("/api/auth/logout", { method: "POST", headers: { accept: "application/json" } });
        } catch {
          /* ไปหน้า login ต่อได้ */
        }
        window.location.assign("/login");
      }}
    >
      ออกจากระบบ
    </button>
  );
}
