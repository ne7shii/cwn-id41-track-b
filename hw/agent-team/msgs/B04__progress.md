# B04 progress (yolo1)
- [04:0x] อ่าน spec ครบ (BUGS-SECRET · TEST-DATA §2 §2.1 §3.1 · DESIGN §5.3–5.4 §7.4 · problem §2 §4–6) · เริ่มเขียน web/lib/rules.ts answer.ts report.ts + ai/common/*.py
- [04:2x] TS lib + test/unit เขียนแล้ว · tsx --test ผ่าน 24/24 (BUG_MODE=0 และ 1) · ต่อ: Python tests + parity
- [04:4x] เสร็จ: TS 25/25 (BUG_MODE=0,1) · Python 18/18 · parity TS↔Py ~5k vectors · tsc strict ผ่าน · ลบ .tmp-B04 แล้ว
- [r2] แก้ gross "" (token "" รวม) → logprobs [] conf 0 ทั้ง TS/Py · เพิ่ม rules.py report helpers + test_report.py (§3.1 G9–G11 ครบ) · TS 26/26 (BUG_MODE unset/0/1) · Py 25/25 · parity รวม report + empty-gross · tsc ผ่าน · ลบ .tmp-B04 แล้ว
