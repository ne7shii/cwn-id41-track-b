# Secret Bugs (`BUG_MODE=1`) · InvoiceFlow (โจทย์ 3 · แทร็ก B)

> [!CAUTION]
> เอกสารนี้ใช้กับขั้น D5 (Bug Hunt) และ V17 · ห้ามเปิดอ่านก่อนรันชุดทดสอบของ D5 เสร็จ · ห้ามมีคำใบ้ในหน้าเว็บ ล็อก หรือข้อความตอบกลับของ API

- `BUG_MODE=0` (ค่าใน `.env.example`) → ระบบถูกทุกกติกา
- `BUG_MODE=1` → ผิด **3 กติกา** ที่ **ค่าขอบ** ค่าอื่นยังถูก
- ค่า `BUG_MODE` อ่านในไฟล์เดียว `web/lib/rules.ts` เป็น `BUG = process.env.BUG_MODE === "1"` แล้วใช้กับค่าเส้นของกติกา · API ส่งชุดนำ `QUEUE_CAP` จากไฟล์นี้ไปใช้

## ตาราง 3 บั๊ก

| # | กติกา | ค่าในโค้ด | ถูก (`BUG_MODE=0`) | ผิด (`BUG_MODE=1`) | ค่าขอบที่ผิด | ค่ารอบข้างที่ยังถูก | Test Case · ชุดผู้สอน |
|---|---|---|---|---|---|---|---|
| BUG-1 | **R1** เส้น D = 1 | `D_ALERT_ABOVE = BUG ? 0 : 1` | D 1 → `OK` | D > 0 → `ALERT` | `n10000_v700_g10701_m0` ได้ `ALERT` (ควรเป็น `OK`) · ด้านขาด `…g10699…` ก็ผิดเช่นกัน | D 0 → `OK` · D 2 → `ALERT` (ทั้งสองด้าน) | TC-R1-2 · V2 |
| BUG-2 | **R2** เส้น 1,000,000 | `GROSS_WARN_MIN = BUG ? 1_000_001 : 1_000_000` | `gross_c` 1,000,000 → `WARN` | ต้องเกิน 1,000,000 จึงเตือน | `n934579_v65421_g1000000_m0` ได้ `OK` (ควรเป็น `WARN`) | 999,999 → `OK` · 1,000,001 → `WARN` | TC-R2-2 · V3 |
| BUG-3 | **G6** เส้น P + n = 200 | `QUEUE_CAP = BUG ? 201 : 200` | P + n = 201 → 429 | P + n = 201 → รับ | ค้าง 200 แล้วส่งปกติ 1 ใบถูกรับ (ควรได้ 429 + `Retry-After: 60`) | 200 → รับ · 202 → 429 | TC-G6-2 · V11 |

## รูปแบบในโค้ด (`web/lib/rules.ts`)

```ts
const BUG = process.env.BUG_MODE === "1";

export const D_ALERT_ABOVE  = BUG ? 0 : 1;                 // BUG-1
export const GROSS_WARN_MIN = BUG ? 1_000_001 : 1_000_000; // BUG-2
export const URGENT_MAX     = 5;
export const QUEUE_CAP      = BUG ? 201 : 200;             // BUG-3 (ใช้ใน POST /api/batches)

const RANK = { OK: 0, WARN: 1, ALERT: 2, INVALID: 3 } as const;
type S = keyof typeof RANK;
const max = (a: S, b: S): S => (RANK[b] > RANK[a] ? b : a);

export function statusOf(a: { net_c: number | null; vat_c: number | null; gross_c: number | null; m: number }): S {
  if (a.gross_c === null || a.gross_c <= 0) return "INVALID";                        // R4
  let s: S = "OK";
  if (a.net_c !== null && a.vat_c !== null &&
      Math.abs(a.net_c + a.vat_c - a.gross_c) > D_ALERT_ABOVE) s = max(s, "ALERT");  // R1
  if (a.gross_c >= GROSS_WARN_MIN) s = max(s, "WARN");                               // R2
  if (a.m === 1) s = max(s, "WARN");                                                 // R3
  else if (a.m >= 2) s = max(s, "ALERT");
  return s;                                                                          // G7 ด้วย max()
}
```

- `Retry-After` ยังคิดด้วยสูตรเดิมจาก 200 (บั๊กอยู่ที่การตัดสินรับหรือไม่รับเท่านั้น)
- ชุดวัดผล (`ai/eval`) ไม่อ่าน `BUG_MODE` (ค่าของ `BUG_MODE=0` เสมอ)
- `BUG-2` ไม่กระทบ TC-PRI-1 (`n934579_v65421_g1000000_m2` ยัง `ALERT` เพราะ M = 2) · `BUG-1` ไม่กระทบ TC-R1-3 / TC-R1-4

## การตรวจว่าใช้ได้ (V17 · D5)

1. `BUG_MODE=0`: ชุดทดสอบ D4 ผ่านทุกข้อ
2. `BUG_MODE=1`: ต้องไม่ผ่านอย่างน้อย TC-R1-2 · TC-R2-2 · TC-G6-2 → ชุดผู้สอนไม่ผ่าน V2 · V3 · V11 = 3 กติกา
3. ตรวจด้วยสคริปต์แล้ว: rules engine กับตารางค่าขอบ 20 กรณี · `BUG_MODE=0` ผ่านทั้งหมด · `BUG_MODE=1` ผิดเฉพาะ `g10701` · `g10699` (R1) และ `g1000000_m0` (R2)
4. D5 สรุปใน `test/BUG-HUNT.md` ว่าจับได้กี่ข้อจาก 3 โดยรันก่อนเปิดอ่านไฟล์นี้
