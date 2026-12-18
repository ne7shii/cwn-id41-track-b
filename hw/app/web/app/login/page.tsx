/** /login · ทุกคน · login-username · login-password · login-submit · login-error */
import LoginForm from "@/components/LoginForm";
import { LOGIN_ERROR_TEXT } from "@/lib/auth";

export const dynamic = "force-dynamic";

type SP = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function LoginPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const error = first(sp.error) ? LOGIN_ERROR_TEXT : "";
  return (
    <section className="card narrow">
      <h1>เข้าสู่ระบบ</h1>
      {first(sp.denied) && (
        <p className="notice" data-testid="login-denied">
          บัญชีนี้ไม่มีสิทธิ์เปิดหน้านั้น กรุณาเข้าสู่ระบบด้วยบัญชีที่มีสิทธิ์
        </p>
      )}
      <LoginForm next={first(sp.next)} initialError={error} />
    </section>
  );
}
