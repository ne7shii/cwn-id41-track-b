/**
 * ตัวตรวจของ API ทดสอบ (DESIGN §7.3 · FR-16)
 * ใช้ได้เมื่อ ENABLE_TEST_API=1 และ header X-Test-Key ตรงกับ TEST_KEY (ค่าเริ่ม hw-test-key) · ไม่เช่นนั้น 404
 */
import { NextResponse } from "next/server";

export function testApiEnabled(): boolean {
  return process.env.ENABLE_TEST_API === "1";
}

export function testKey(): string {
  return process.env.TEST_KEY || "hw-test-key";
}

/** คืน Response 404 ถ้าไม่อนุญาต · อนุญาต → null */
export function guardTestApi(req: Request): NextResponse | null {
  if (!testApiEnabled() || req.headers.get("x-test-key") !== testKey()) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  return null;
}
