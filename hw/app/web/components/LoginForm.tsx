"use client";
/**
 * ฟอร์มเข้าสู่ระบบ · POST /api/auth/login (JSON) → ไปหน้า redirect · รหัสผิด → login-error และอยู่ที่ /login
 * ถ้าไม่มี JavaScript ฟอร์มส่งแบบปกติไปที่ /api/auth/login (303 → หน้าตามบทบาท หรือ /login?error=1)
 */
import { useState, type FormEvent } from "react";

const DEFAULT_ERROR = "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง";

export default function LoginForm({ next, initialError }: { next: string; initialError: string }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ username, password, next: next || undefined }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; redirect?: string; error?: string };
      if (res.ok && j.ok) {
        window.location.assign(j.redirect || "/");
        return;
      }
      setError(j.error || DEFAULT_ERROR);
    } catch {
      setError("เชื่อมต่อระบบไม่ได้ ลองใหม่อีกครั้ง");
    }
    setBusy(false);
  }

  return (
    <form className="form" method="post" action="/api/auth/login" onSubmit={onSubmit} noValidate>
      <input type="hidden" name="next" value={next} />
      <label>
        ชื่อผู้ใช้
        <input
          data-testid="login-username"
          name="username"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoFocus
        />
      </label>
      <label>
        รหัสผ่าน
        <input
          data-testid="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && (
        <p className="error" role="alert" data-testid="login-error">
          {error}
        </p>
      )}
      <button type="submit" className="btn btn-primary" data-testid="login-submit" disabled={busy}>
        {busy ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบ"}
      </button>
    </form>
  );
}
