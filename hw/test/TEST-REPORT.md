# Test Report · InvoiceFlow (โจทย์ 3 · แทร็ก B · `hw-41b-ra2vua`) · ระยะ D4

Playwright ทุก Test Case ของ [`TEST-PLAN.md`](TEST-PLAN.md) (73 TC) · ทดสอบแบบ black-box จากเอกสารใน `ref/` เท่านั้น (ไม่เปิดซอร์สใน `web/` `mock-ai/` `nginx/`) · โหมดจำลอง `BUG_MODE=0`

| เรื่อง | ค่า |
|---|---|
| วันที่รัน | 2026-12-18 · run1 04:38–04:50 UTC (11:38–11:50 ICT) · run2 ต่อจาก run1 ทันที (04:51–05:03 UTC) · จบงาน `down -v` แล้ว |
| ระบบ | `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build` · `.env` = `AI_MODE=mock` · `BUG_MODE=0` · `ENABLE_TEST_API=1` · `MOCK_DELAY_MS=200` · container `web` `db` `nginx` `mock-ai-0` `mock-ai-1` ครบ |
| `BASE_URL` | ค่าตั้งต้นในสคริปต์ = `http://host.docker.internal:3432` · เครื่องนี้ต่อชื่อนั้นไม่ได้ (curl ได้ `000` · EXPLORATION §6-1) จึงรันด้วย `BASE_URL=http://127.0.0.1:3432` · NGINX `http://127.0.0.1:8080` |
| Playwright | `@playwright/test` 1.66.1 · Chrome 159 (`channel: 'chrome'` · `chromiumSandbox: false`) · `workers: 1` · `video: on` · timeout 90 s ต่อ TC (TC-RES-1/FO-1/BUG-1 120–150 s · TC-FO-2 150 s) |
| Entry criteria (§6.1) | health `200 {"status":"ok"}` · fixtures ขนาดพอดี 5,242,879 / 5,242,880 / 5,242,881 ไบต์ (ตรวจด้วย `fs.statSync` ใน `global-setup.ts` → [`env-run1.json`](evidence/run/env-run1.json)) |
| ผลรันดิบ | [`test/evidence/run/`](evidence/run/) · JSON reporter `results-run1.json` · `results-run2.json` · ข้อตรวจรายข้อ `checks-run1/TC-*.json` · ภาพหน้าจอข้อที่ไม่ผ่าน `fail-run1/` · ผล probe `tc-bug-1-probe-run1.json` · ขนาด GIF `gif-summary-run1.json` |
| GIF | `evidence/gif/TC-<รหัส>.gif` 73 ไฟล์ (สร้างจากวิดีโอของ run1) |

## 1. สรุปผล

> **อัปเดตหลังระยะ M/C:** TC-CFG-1 รันกับไฟล์ผลจริงแล้วผ่าน → ผลรวมสุดท้าย **73/73** (ดู [ข้อ 8](#8-รอบเติม-tc-cfg-1-กับไฟล์ผลจริง-โฮสต์--หลังทีมจบ--2026-12-18-0608z)) · ตัวเลข 72/73 ด้านล่างเป็นผลของ run1/run2 ก่อนมีไฟล์ผลจาก GPU

- **run1 ผ่าน 72/73 (98.6 %)** · ไม่ผ่าน 1 ข้อคือ **TC-CFG-1** สถานะ **รอตรวจ-GPU** (ไม่มีไฟล์ผลระยะ M `results/train/train-config.json` และ `results/train/prompt.md` ใน `RESULTS_DIR`) · ส่วนที่ตรวจได้ในเครื่องนี้ของ TC-CFG-1 ผ่านครบ 5/5 (`prompt.json` · `.gitignore`)
- **ไม่พบเว็บผิด** ใน `BUG_MODE=0`: Test Case ขั้นต่ำ 16/16 · กติกา R1–R4 / G1–G12 59/59 · probe 8 กติกาของ TC-BUG-1 ผิด 0/8
- run2 (ตรวจความนิ่ง) ผ่าน 72/73 เช่นกัน · ผลรายข้อตรงกับ run1 **73/73** (ไม่มี flaky) · เวลารันทั้งชุด 12.0 นาทีทั้ง 2 รอบ
- GIF ครบ 73/73 · 10 fps · กว้าง 960 px · ทุกไฟล์ ≤ 20 วินาที และ ≤ 3 MB · รวม 31.76 MB (เพดานของบล็อก 60 MB)

## 2. ผลรายข้อ

ตารางในช่วง AUTO สร้างจากผลรันดิบด้วย `node test/e2e/scripts/make-report.mjs run1 run2` · คอลัมน์ "ข้อตรวจผ่าน" นับจาก `checks-run1/<TC>.json` (ทุก TC เก็บข้อตรวจทุกข้อ ไม่หยุดที่ข้อแรก แล้วตัดสินท้าย TC) · เวลา = เวลารันของ TC ใน run1 รวมขั้นเตรียมข้อมูลและ P8

<!-- AUTO:START (สร้างโดย test/e2e/scripts/make-report.mjs 2026-12-18T05:02:43.656Z) -->

### ตารางผลรายข้อ (73 TC · run1 = รอบหลักที่ใช้ทำ GIF · run2 = รอบตรวจความนิ่ง)

| # | Test Case | ผล run1 | เวลา (s) | GIF | ขนาด GIF | ผล run2 | ข้อตรวจผ่าน | ข้อที่ไม่ผ่าน / สาเหตุ |
|---|---|---|---|---|---|---|---|---|
| 1 | TC-R1-1 · R1 D=0 ต่ำกว่าเส้น → OK | ผ่าน | 6.6 | [TC-R1-1.gif](../evidence/gif/TC-R1-1.gif) | 233 KB · 6.72s · 10 fps | ผ่าน | 6/6 |  |
| 2 | TC-R1-2 · R1 D=1 เท่ากับเส้น (ด้านเกิน) → OK | ผ่าน | 6.6 | [TC-R1-2.gif](../evidence/gif/TC-R1-2.gif) | 245 KB · 6.48s · 10 fps | ผ่าน | 6/6 |  |
| 3 | TC-R1-3 · R1 D=2 สูงกว่าเส้น (ด้านเกิน) → ALERT | ผ่าน | 6.6 | [TC-R1-3.gif](../evidence/gif/TC-R1-3.gif) | 224 KB · 6.72s · 10 fps | ผ่าน | 6/6 |  |
| 4 | TC-R1-4 · R1 D=2 ด้านขาด → ALERT | ผ่าน | 6.5 | [TC-R1-4.gif](../evidence/gif/TC-R1-4.gif) | 233 KB · 6.64s · 10 fps | ผ่าน | 6/6 |  |
| 5 | TC-R2-1 · R2 gross_c 999,999 → OK | ผ่าน | 6.6 | [TC-R2-1.gif](../evidence/gif/TC-R2-1.gif) | 253 KB · 6.6s · 10 fps | ผ่าน | 6/6 |  |
| 6 | TC-R2-2 · R2 gross_c 1,000,000 → WARN | ผ่าน | 6.6 | [TC-R2-2.gif](../evidence/gif/TC-R2-2.gif) | 232 KB · 6.72s · 10 fps | ผ่าน | 6/6 |  |
| 7 | TC-R2-3 · R2 gross_c 1,000,001 → WARN | ผ่าน | 6.6 | [TC-R2-3.gif](../evidence/gif/TC-R2-3.gif) | 255 KB · 6.6s · 10 fps | ผ่าน | 6/6 |  |
| 8 | TC-R3-1 · R3 M=0 → OK · หัวใบ 4 ช่อง MOCK | ผ่าน | 6.6 | [TC-R3-1.gif](../evidence/gif/TC-R3-1.gif) | 284 KB · 6.64s · 10 fps | ผ่าน | 10/10 |  |
| 9 | TC-R3-2 · R3 M=1 (invoice_no null) → WARN | ผ่าน | 6.6 | [TC-R3-2.gif](../evidence/gif/TC-R3-2.gif) | 234 KB · 6.64s · 10 fps | ผ่าน | 7/7 |  |
| 10 | TC-R3-3 · R3 M=2 → ALERT | ผ่าน | 6.5 | [TC-R3-3.gif](../evidence/gif/TC-R3-3.gif) | 245 KB · 6.6s · 10 fps | ผ่าน | 8/8 |  |
| 11 | TC-R4-1 · R4 gross null → INVALID | ผ่าน | 6.5 | [TC-R4-1.gif](../evidence/gif/TC-R4-1.gif) | 246 KB · 6.4s · 10 fps | ผ่าน | 7/7 |  |
| 12 | TC-R4-2 · R4 gross_c 1 (เท่ากับเส้น) → OK | ผ่าน | 6.5 | [TC-R4-2.gif](../evidence/gif/TC-R4-2.gif) | 258 KB · 6.6s · 10 fps | ผ่าน | 6/6 |  |
| 13 | TC-R4-3 · R4 gross_c 2 → OK | ผ่าน | 6.7 | [TC-R4-3.gif](../evidence/gif/TC-R4-3.gif) | 225 KB · 6.72s · 10 fps | ผ่าน | 6/6 |  |
| 14 | TC-PRI-1 · G7 R2(WARN)+R3 M2(ALERT) → ALERT | ผ่าน | 6.6 | [TC-PRI-1.gif](../evidence/gif/TC-PRI-1.gif) | 252 KB · 6.68s · 10 fps | ผ่าน | 7/7 |  |
| 15 | TC-PRI-2 · G7 R4(INVALID)+R3 M2(ALERT) → INVALID | ผ่าน | 6.5 | [TC-PRI-2.gif](../evidence/gif/TC-PRI-2.gif) | 236 KB · 6.64s · 10 fps | ผ่าน | 7/7 |  |
| 16 | TC-MOCK-1 · ชื่อไม่ตรงรูปแบบ scan.jpg → ค่าตั้งต้น OK | ผ่าน | 6.6 | [TC-MOCK-1.gif](../evidence/gif/TC-MOCK-1.gif) | 262 KB · 6.6s · 10 fps | ผ่าน | 8/8 |  |
| 17 | TC-R1-5 · R1 D=1 ด้านขาด → OK | ผ่าน | 6.5 | [TC-R1-5.gif](../evidence/gif/TC-R1-5.gif) | 241 KB · 6.64s · 10 fps | ผ่าน | 6/6 |  |
| 18 | TC-R3-4 · R3 M=3 และ M=4 → ALERT ทั้งคู่ | ผ่าน | 6.8 | [TC-R3-4.gif](../evidence/gif/TC-R3-4.gif) | 311 KB · 6.76s · 10 fps | ผ่าน | 13/13 |  |
| 19 | TC-PRI-3 · G7 R2 WARN + R3 M1 WARN → WARN | ผ่าน | 6.7 | [TC-PRI-3.gif](../evidence/gif/TC-PRI-3.gif) | 263 KB · 6.84s · 10 fps | ผ่าน | 7/7 |  |
| 20 | TC-MOCK-2 · ส่วนต่อท้าย _a และ PNG จริง | ผ่าน | 6.8 | [TC-MOCK-2.gif](../evidence/gif/TC-MOCK-2.gif) | 274 KB · 6.84s · 10 fps | ผ่าน | 9/9 |  |
| 21 | TC-ANS-1 · ทุกคอลัมน์และแอตทริบิวต์ของแถว + request id ในล็อก NGINX | ผ่าน | 6.8 | [TC-ANS-1.gif](../evidence/gif/TC-ANS-1.gif) | 344 KB · 6.72s · 10 fps | ผ่าน | 35/35 |  |
| 22 | TC-G1-1 · ชุด 30 ใบ → 201 · 30 แถว OK ภายใน 60 วินาที | ผ่าน | 7.6 | [TC-G1-1.gif](../evidence/gif/TC-G1-1.gif) | 528 KB · 7.12s · 10 fps | ผ่าน | 6/6 |  |
| 23 | TC-G1-2 · ชุด 31 ใบ → 400 · submit-error · 0 แถว | ผ่าน | 7.7 | [TC-G1-2.gif](../evidence/gif/TC-G1-2.gif) | 256 KB · 7.24s · 10 fps | ผ่าน | 5/5 |  |
| 24 | TC-G1-3 · ชุด 0 ใบ → ปฏิเสธ · ชุด 1 ใบ → รับ | ผ่าน | 8.1 | [TC-G1-3.gif](../evidence/gif/TC-G1-3.gif) | 443 KB · 7.72s · 10 fps | ผ่าน | 10/10 |  |
| 25 | TC-G1-4 · ชุดว่าง (UI + API) → 400 · ชุด 29 ใบ → 201 · 29 แถว OK | ผ่าน | 9.2 | [TC-G1-4.gif](../evidence/gif/TC-G1-4.gif) | 645 KB · 9.44s · 10 fps | ผ่าน | 9/9 |  |
| 26 | TC-G2-1 · 5,242,879 และ 5,242,880 ไบต์ → รับ · 2 แถว OK | ผ่าน | 9.0 | [TC-G2-1.gif](../evidence/gif/TC-G2-1.gif) | 313 KB · 9.08s · 10 fps | ผ่าน | 8/8 |  |
| 27 | TC-G2-2 · ไฟล์ 5,242,881 ไบต์ในชุด 3 ใบ → 400 ทั้งชุด · 0 แถว | ผ่าน | 8.7 | [TC-G2-2.gif](../evidence/gif/TC-G2-2.gif) | 329 KB · 8.24s · 10 fps | ผ่าน | 7/7 |  |
| 28 | TC-G2-3 · PDF จริง / fake.jpg (ข้อความ) → 400 ทั้งชุด · 0 แถว | ผ่าน | 10.7 | [TC-G2-3.gif](../evidence/gif/TC-G2-3.gif) | 363 KB · 10.2s · 10 fps | ผ่าน | 12/12 |  |
| 29 | TC-G3-1 · ด่วน 4 · ด่วน 5 · ปกติ 1 → 201 · data-urgent ถูก | ผ่าน | 7.1 | [TC-G3-1.gif](../evidence/gif/TC-G3-1.gif) | 397 KB · 7.24s · 10 fps | ผ่าน | 6/6 |  |
| 30 | TC-G3-2 · ด่วน 6 → 400 · ปกติ 6 ใบเดิม → 201 | ผ่าน | 9.7 | [TC-G3-2.gif](../evidence/gif/TC-G3-2.gif) | 481 KB · 9.64s · 10 fps | ผ่าน | 10/10 |  |
| 31 | TC-G4-1 · ปกติ 10 → ด่วน 5 → ด่วน 5: ลำดับ 4:1 (V9) | ผ่าน | 10.3 | [TC-G4-1.gif](../evidence/gif/TC-G4-1.gif) | 744 KB · 10.4s · 10 fps | ผ่าน | 12/12 |  |
| 32 | TC-G4-2 · ด่วน 5 + ด่วน 5 ไม่มีปกติ → seq 1–10 ด่วนทั้งหมด | ผ่าน | 9.4 | [TC-G4-2.gif](../evidence/gif/TC-G4-2.gif) | 512 KB · 9.52s · 10 fps | ผ่าน | 8/8 |  |
| 33 | TC-G4-3 · ปกติ 2 → ด่วน 3 → seq 1–3 ด่วน · 4–5 ปกติ | ผ่าน | 9.2 | [TC-G4-3.gif](../evidence/gif/TC-G4-3.gif) | 678 KB · 8.96s · 10 fps | ผ่าน | 7/7 |  |
| 34 | TC-G5-1 · fail2 → ALERT/3 · poison → ERROR/3 · ปกติ OK/1 · ไม่มีครั้งที่ 4 (V10) | ผ่าน | 14.0 | [TC-G5-1.gif](../evidence/gif/TC-G5-1.gif) | 591 KB · 14.16s · 10 fps | ผ่าน | 17/17 |  |
| 35 | TC-G5-2 · poison ได้ ERROR แล้วส่งไฟล์เดิมเป็นชุดใหม่ได้ | ผ่าน | 12.9 | [TC-G5-2.gif](../evidence/gif/TC-G5-2.gif) | 726 KB · 13.08s · 10 fps | ผ่าน | 13/13 |  |
| 36 | TC-G6-1 · P 180 + 19 → 201 (199) · + 1 ทาง UI → 201 (200) | ผ่าน | 11.4 | [TC-G6-1.gif](../evidence/gif/TC-G6-1.gif) | 298 KB · 11.48s · 10 fps | ผ่าน | 4/4 |  |
| 37 | TC-G6-2 · P 200 + 1 ทาง UI → 429 · Retry-After 60 · ไม่บันทึก (V11) | ผ่าน | 9.7 | [TC-G6-2.gif](../evidence/gif/TC-G6-2.gif) | 249 KB · 9.65s · 10 fps | ผ่าน | 5/5 |  |
| 38 | TC-G6-3 · P 200: ด่วน 5 → 201 (ไม่นับ) · staff2 ปกติ 1 → 429 | ผ่าน | 9.1 | [TC-G6-3.gif](../evidence/gif/TC-G6-3.gif) | 310 KB · 9.14s · 10 fps | ผ่าน | 5/5 |  |
| 39 | TC-G6-4 · สูตร Retry-After ขั้นละ 8 ใบ · ชุดที่ถูกปฏิเสธไม่เพิ่ม P | ผ่าน | 7.9 | [TC-G6-4.gif](../evidence/gif/TC-G6-4.gif) | 373 KB · 7.39s · 10 fps | ผ่าน | 23/23 |  |
| 40 | TC-G6-5 · P 190 + 3 ชุด × 10 พร้อมกัน → [201, 429, 429] · pending 200 | ผ่าน | 8.0 | [TC-G6-5.gif](../evidence/gif/TC-G6-5.gif) | 241 KB · 7.45s · 10 fps | ผ่าน | 3/3 |  |
| 41 | TC-G7-1 · ชุดผสม 6 ใบ คิดสถานะอิสระ (INVALID > ALERT > WARN > OK) | ผ่าน | 6.7 | [TC-G7-1.gif](../evidence/gif/TC-G7-1.gif) | 387 KB · 6.68s · 10 fps | ผ่าน | 15/15 |  |
| 42 | TC-G8-1 · เหตุผล 9 ตัว → override-error · ไม่แก้ | ผ่าน | 9.7 | [TC-G8-1.gif](../evidence/gif/TC-G8-1.gif) | 432 KB · 9.6s · 10 fps | ผ่าน | 8/8 |  |
| 43 | TC-G8-2 · เหตุผล 10 ตัว → แก้ได้ · เก็บสถานะเดิม ผู้แก้ เวลา เหตุผล | ผ่าน | 11.3 | [TC-G8-2.gif](../evidence/gif/TC-G8-2.gif) | 876 KB · 11.24s · 10 fps | ผ่าน | 24/24 |  |
| 44 | TC-G8-3 · เหตุผล 11 ตัว / ไทย 10 code point → รับ · ไทย 9 / 9 หลัง trim → ปฏิเสธ | ผ่าน | 17.1 | [TC-G8-3.gif](../evidence/gif/TC-G8-3.gif) | 1968 KB · 17.2s · 10 fps | ผ่าน | 16/16 |  |
| 45 | TC-G8-4 · สิทธิ์แก้ผล: staff/admin 403 · ไม่ล็อกอิน 401 · แถว ERROR แก้ไม่ได้ · ห้ามตั้ง ERROR | ผ่าน | 10.9 | [TC-G8-4.gif](../evidence/gif/TC-G8-4.gif) | 750 KB · 10.4s · 10 fps | ผ่าน | 14/14 |  |
| 46 | TC-G9-1 · 4·0·1·3·2 → total 10 · 80.0 (ไม่นับ INVALID/ERROR) · U2 NA | ผ่าน | 8.7 | [TC-G9-1.gif](../evidence/gif/TC-G9-1.gif) | 252 KB · 5.38s · 10 fps | ผ่าน | 13/13 |  |
| 47 | TC-G9-2 · INVALID × 2 → NA · none | ผ่าน | 6.1 | [TC-G9-2.gif](../evidence/gif/TC-G9-2.gif) | 212 KB · 4.4s · 10 fps | ผ่าน | 5/5 |  |
| 48 | TC-G9-3 · 7 OK + 9 WARN → 43.8 (ปัดครึ่งขึ้น) · red | ผ่าน | 6.9 | [TC-G9-3.gif](../evidence/gif/TC-G9-3.gif) | 174 KB · 5.46s · 10 fps | ผ่าน | 6/6 |  |
| 49 | TC-G9-4 · ใช้สถานะหลังแก้: ALERT→WARN 80.0 none · OK→ALERT 60.0 red | ผ่าน | 9.9 | [TC-G9-4.gif](../evidence/gif/TC-G9-4.gif) | 1027 KB · 8.73s · 10 fps | ผ่าน | 20/20 |  |
| 50 | TC-G9-5 · report-date ตั้งต้น = วันนี้ Asia/Bangkok · แยก U1/U2 · เมื่อวาน = 0 | ผ่าน | 11.6 | [TC-G9-5.gif](../evidence/gif/TC-G9-5.gif) | 811 KB · 11s · 10 fps | ผ่าน | 25/25 |  |
| 51 | TC-G9-6 · ปัดครึ่งขึ้น 6.25 → 6.3 · 80.77 → 80.8 · แก้ OK→ALERT 4/0/1 → 3/0/2 = 60.0 red | ผ่าน | 11.9 | [TC-G9-6.gif](../evidence/gif/TC-G9-6.gif) | 1054 KB · 11.4s · 10 fps | ผ่าน | 23/23 |  |
| 52 | TC-G10-1 · 107 OK + 27 WARN → 79.9 · red | ผ่าน | 11.1 | [TC-G10-1.gif](../evidence/gif/TC-G10-1.gif) | 213 KB · 5.51s · 10 fps | ผ่าน | 6/6 |  |
| 53 | TC-G10-2 · 4 OK + 1 ALERT → 80.0 · none (เท่ากับเกณฑ์) | ผ่าน | 6.5 | [TC-G10-2.gif](../evidence/gif/TC-G10-2.gif) | 209 KB · 5.32s · 10 fps | ผ่าน | 6/6 |  |
| 54 | TC-G10-3 · 109 OK + 27 WARN → 80.1 · none | ผ่าน | 11.1 | [TC-G10-3.gif](../evidence/gif/TC-G10-3.gif) | 202 KB · 5.47s · 10 fps | ผ่าน | 6/6 |  |
| 55 | TC-G10-4 · 79.9 red → แก้ WARN→OK 1 แถว → 80.6 · none | ผ่าน | 12.9 | [TC-G10-4.gif](../evidence/gif/TC-G10-4.gif) | 797 KB · 7.34s · 10 fps | ผ่าน | 10/10 |  |
| 56 | TC-G11-1 · ดาวน์โหลด CSV · หัวคอลัมน์ · 1 แถวต่อแผนก · ตรงกับ report-row | ผ่าน | 10.1 | [TC-G11-1.gif](../evidence/gif/TC-G11-1.gif) | 320 KB · 7.39s · 10 fps | ผ่าน | 7/7 |  |
| 57 | TC-G12-1 · staff2 เห็นเฉพาะ U2 (หน้า + API) · staff1 เห็นเฉพาะ U1 | ผ่าน | 12.3 | [TC-G12-1.gif](../evidence/gif/TC-G12-1.gif) | 615 KB · 11.8s · 10 fps | ผ่าน | 11/11 |  |
| 58 | TC-G12-2 · admin1: เฉพาะ /telemetry · ส่งงาน/CSV 403 | ผ่าน | 7.3 | [TC-G12-2.gif](../evidence/gif/TC-G12-2.gif) | 303 KB · 7.52s · 10 fps | ผ่าน | 8/8 |  |
| 59 | TC-G12-3 · staff1 เปิด /telemetry /report ไม่ได้ · CSV 403 | ผ่าน | 6.2 | [TC-G12-3.gif](../evidence/gif/TC-G12-3.gif) | 236 KB · 5.72s · 10 fps | ผ่าน | 5/5 |  |
| 60 | TC-G12-4 · reviewer1 เห็นทุกแผนก แต่ส่งงาน/telemetry ไม่ได้ · ไม่ล็อกอิน → /login · 401 | ผ่าน | 13.0 | [TC-G12-4.gif](../evidence/gif/TC-G12-4.gif) | 683 KB · 12.52s · 10 fps | ผ่าน | 17/17 |  |
| 61 | TC-AUTH-1 · รหัสผิด / ผู้ใช้ไม่มี → login-error · 401 · ไม่มีเซสชัน | ผ่าน | 7.4 | [TC-AUTH-1.gif](../evidence/gif/TC-AUTH-1.gif) | 268 KB · 6.92s · 10 fps | ผ่าน | 8/8 |  |
| 62 | TC-AUTH-2 · login ครบ 4 บัญชี → หน้าหลักของบทบาท → logout | ผ่าน | 10.6 | [TC-AUTH-2.gif](../evidence/gif/TC-AUTH-2.gif) | 424 KB · 10.12s · 10 fps | ผ่าน | 12/12 |  |
| 63 | TC-SYS-1 · health + API ทดสอบต้องมี X-Test-Key (404) · reset ล้างข้อมูล/seq/Dispatcher | ผ่าน | 9.6 | [TC-SYS-1.gif](../evidence/gif/TC-SYS-1.gif) | 343 KB · 9.32s · 10 fps | ผ่าน | 21/21 |  |
| 64 | TC-SYS-2 · build-stamp ทุกหน้า | ผ่าน | 9.0 | [TC-SYS-2.gif](../evidence/gif/TC-SYS-2.gif) | 370 KB · 9.24s · 10 fps | ผ่าน | 10/10 |  |
| 65 | TC-RES-1 · /results 330 แถวหน้าเดียว · ใหม่อยู่บน · รีเฟรชเอง | ผ่าน | 25.4 | [TC-RES-1.gif](../evidence/gif/TC-RES-1.gif) | 704 KB · 10.75s · 10 fps | ผ่าน | 8/8 |  |
| 66 | TC-TEL-1 · ส่ง 30 ใบ → upstream 2 ตัว count > 0 · pending = QUEUED+PROCESSING · ไม่แสดงข้อมูลใบ (V15) | ผ่าน | 9.5 | [TC-TEL-1.gif](../evidence/gif/TC-TEL-1.gif) | 402 KB · 9.72s · 10 fps | ผ่าน | 12/12 |  |
| 67 | TC-FO-1 · stop mock-ai-1 → ส่ง 20 ใบ → ไม่มี ERROR · :8002 down · :8001 up (V16) | ผ่าน | 23.6 | [TC-FO-1.gif](../evidence/gif/TC-FO-1.gif) | 965 KB · 12.86s · 10 fps | ผ่าน | 9/9 |  |
| 68 | TC-FO-2 · mock-ai-1 ฟื้น: 5 ใบช่วงล้ม OK · รอ ≥ 35 s · 30 ใบใหม่ → :8002 กลับ up | ผ่าน | 58.2 | [TC-FO-2.gif](../evidence/gif/TC-FO-2.gif) | 785 KB · 10.48s · 10 fps | ผ่าน | 9/9 |  |
| 69 | TC-NGX-1 · NGINX API key 401/401/200 · X-Request-Id · X-Upstream · ล็อก hw 9 ช่อง | ผ่าน | 5.6 | [TC-NGX-1.gif](../evidence/gif/TC-NGX-1.gif) | 507 KB · 5.72s · 10 fps | ผ่าน | 12/12 |  |
| 70 | TC-MOCK-3 · mock contract: models · JSON 7 ช่อง · logprobs gross → conf 90 · fail2 · poison | ผ่าน | 7.0 | [TC-MOCK-3.gif](../evidence/gif/TC-MOCK-3.gif) | 867 KB · 7.12s · 10 fps | ผ่าน | 18/18 |  |
| 71 | TC-STREAM-1 · stream ผ่าน NGINX 4 พร้อมกัน × 3 รอบ (ตรวจสัญญาบางส่วน) | ผ่าน | 5.9 | [TC-STREAM-1.gif](../evidence/gif/TC-STREAM-1.gif) | 287 KB · 6.04s · 10 fps | ผ่าน | 9/9 |  |
| 72 | TC-CFG-1 · prompt.json ร่วม (256 · 0 · image_size) · train-config/prompt.md จาก RESULTS_DIR · .gitignore มี .env | ไม่ผ่าน | 5.3 | [TC-CFG-1.gif](../evidence/gif/TC-CFG-1.gif) | 324 KB · 5.48s · 10 fps | ไม่ผ่าน | 5/7 | **แผนผิด (ขอบเขต) · สถานะ รอตรวจ-GPU** · รอตรวจ-GPU: results/train/train-config.json (คาด มีไฟล์ (ผลระยะ M) · ได้ ไม่พบ /root/ai-accounts/plans/invoiceflow-d/results/train/train-config.json); รอตรวจ-GPU: results/train/prompt.md (คาด มีไฟล์ (ผลระยะ M) · ได้ ไม่พบ /root/ai-accounts/plans/invoiceflow-d/results/train/prompt.md) |
| 73 | TC-BUG-1 · probe 8 กติกา (R1–R4 · G3–G6) · BUG_MODE=0 ต้องไม่ผ่าน 0/8 | ผ่าน | 16.9 | [TC-BUG-1.gif](../evidence/gif/TC-BUG-1.gif) | 925 KB · 16.96s · 10 fps | ผ่าน | 10/10 |  |

สรุป run1: ผ่าน **72/73** · run2: ผ่าน **72/73** · GIF 73 ไฟล์ รวม 31.76 MB

### Exit Criteria ที่คำนวณจากผลรันดิบ

| รหัส | เกณฑ์ | ผลจริง | สถานะ |
|---|---|---|---|
| EC-1 | TC ขั้นต่ำ 16/16 | 16/16 | ✅ ผ่าน |
| EC-2 | TC กติกา 59/59 | 59/59 | ✅ ผ่าน |
| EC-3 | ทั้งหมด ≥ 95 % (≥ 70/73) | 72/73 (98.6 %) | ✅ ผ่าน |
| EC-6 | FR 23/23 · BR 16/16 มี TC ที่รันจริงและมีผล | ทุก TC ใน Traceability ถูกรันและมีผล (73/73) | ✅ ผ่าน |
| EC-7 | GIF 73/73 · ≤ 20 s · ≤ 3 MB · กว้าง 960 · รวม ≤ 60 MB (เกณฑ์บล็อก D05 เข้มกว่าแผน 81 MB) | 73/73 ไฟล์ · ตามเพดาน 73/73 · 10 fps 73/73 · รวม 31.76 MB | ✅ ผ่าน |
| EC-8 | รัน 2 รอบผลรายข้อตรงกัน ≥ 97 % | 73/73 ตรงกัน | ✅ ผ่าน |
| EC-9 | เวลารันทั้งชุด ≤ 20 นาที | run1: 12.0 นาที · run2: 12.0 นาที | ✅ ผ่าน |

<!-- AUTO:END -->

## 3. การจัดสาเหตุของข้อที่ไม่ผ่าน (D4b)

| TC | หมวด | หลักฐาน | เหตุผล |
|---|---|---|---|
| TC-CFG-1 | **แผนผิด (ขอบเขต)** · สถานะ **รอตรวจ-GPU** | [`checks-run1/TC-CFG-1.json`](evidence/run/checks-run1/TC-CFG-1.json) · [`fail-run1/TC-CFG-1.png`](evidence/run/fail-run1/TC-CFG-1.png) · [`TC-CFG-1.gif`](../evidence/gif/TC-CFG-1.gif) | ข้อตรวจ 2 ข้อที่ไม่ผ่าน: `ไม่พบ <RESULTS_DIR>/train/train-config.json` และ `ไม่พบ <RESULTS_DIR>/train/prompt.md` (`RESULTS_DIR` = `../results` เทียบกับโฟลเดอร์ app) · ไฟล์ทั้ง 2 เป็นผลส่งมอบของระยะ M (เทรนบน GPU) ซึ่งยังไม่เกิด · **ไม่ใช่เว็บผิด** (เว็บไม่เกี่ยว) และ **ไม่ใช่สคริปต์ผิด** (สคริปต์อ่าน path ตามเอกสารและตรวจทุกช่องตาม README-hw "รูปแบบของไฟล์ผล" เมื่อมีไฟล์) · จัดเป็น **แผนผิด** เพราะแผน §1 ยกการเทรนไประยะ M/C แต่ TC-CFG-1 ในชุด D รวมไฟล์ของระยะ M และตาม PR-9 ไม่ให้ผ่านโดยปริยาย → ผลที่คาดจึงทำให้ผ่านไม่ได้ในระยะ D · ทางแก้: รัน TC นี้ซ้ำเมื่อมี `results/train/` จริง (`RESULTS_DIR=<path> npx playwright test -g "TC-CFG-1 "`) หรือย้ายส่วนตรวจ `results/train/` ไปเป็น TC ของระยะ M |

ไม่มีข้อที่จัดเป็น **เว็บผิด** หรือ **สคริปต์ผิด** ในรอบที่ใช้รายงาน (run1/run2)

### ปัญหาสคริปต์ที่พบและแก้ระหว่างพัฒนา (ก่อน run1 · ไม่นับเป็นผล)

| TC | อาการในรอบพัฒนา | สาเหตุ | การแก้ |
|---|---|---|---|
| TC-STREAM-1 | ข้อ `t_first < t_end` ไม่ผ่าน 1/12 คำขอ (`212<212`) | **สคริปต์ผิด**: จับเวลาด้วย `Date.now()` ละเอียดแค่ 1 ms ขณะที่ mock ส่ง 22 chunk ภายใน ~1–7 ms หลัง chunk แรก | ใช้ `performance.now()` (ละเอียดต่ำกว่า ms) · เพิ่มข้อมูลวินิจฉัยจำนวนครั้งที่อ่าน socket ได้เนื้อหา (ไม่ใช้ตัดสินผล) · ไม่ได้เปลี่ยนผลที่คาด |

## 4. Exit Criteria (TEST-PLAN §6.2)

ตัวเลข EC-1 · 2 · 3 · 6 · 7 · 8 · 9 คำนวณจากผลรันดิบในช่วง AUTO ข้างบน · EC-4 · EC-5 จัดด้วยมือจาก §3

| รหัส | เกณฑ์ | ผล | สถานะ |
|---|---|---|---|
| EC-1 | TC ขั้นต่ำ 16/16 | 16/16 | ✅ |
| EC-2 | TC กติกา 59/59 | 59/59 | ✅ |
| EC-3 | ทั้งหมด ≥ 95 % (≥ 70/73) | 72/73 = 98.6 % | ✅ |
| EC-4 | บั๊ก Critical/High ค้าง 0 · Medium ≤ 2 | ไม่พบบั๊กของเว็บใน `BUG_MODE=0` (Critical 0 · High 0 · Medium 0) · ข้อสังเกต `build-stamp` = `0000000` เป็นข้อจำกัดสภาพแวดล้อม (ดู §5) | ✅ |
| EC-5 | ข้อที่ไม่ผ่านจริงจัดสาเหตุครบ 100 % | 1/1 (TC-CFG-1 → แผนผิด · รอตรวจ-GPU) · ไม่มีเหตุขัดข้องของสภาพแวดล้อมในรอบรายงาน | ✅ |
| EC-6 | FR 23/23 · BR 16/16 ถูกรันจริงและมีผล | ทุก TC ใน Traceability §5 ถูกรันและมีผล 73/73 · FR-20..23 มีผลเฉพาะส่วนโหมดจำลอง (ตามแผน "บางส่วน") | ✅ |
| EC-7 | GIF 73/73 · ≤ 20 s · ≤ 3 MB · 10 fps · 960 px · รวมตามเพดาน | 73/73 ไฟล์ · ทุกไฟล์ 10 fps · 960 × 570 · ยาว 4.4–17.2 s · ใหญ่สุด 1.9 MB · รวม 31.76 MB ≤ 60 MB (เพดานของบล็อก D05 เข้มกว่า 81 MB ในแผน · เหลือ > 9 MB ให้ GIF ฉาก GPU) | ✅ |
| EC-8 | รัน 2 รอบ ผลตรงกัน ≥ 97 % | 73/73 ตรงกัน (100 %) · ข้อที่ไม่ผ่านทั้ง 2 รอบคือ TC-CFG-1 ข้อเดียว | ✅ |
| EC-9 | ทั้งชุด ≤ 20 นาที | run1 12.0 นาที · run2 12.0 นาที | ✅ |

**ข้อสรุป D4:** ผ่าน Exit Criteria ทุกข้อที่เป็นเงื่อนไขปิด D4 · ข้อที่ไม่ผ่าน 1 ข้อ (TC-CFG-1) เป็นงานค้างที่ต้องรอผลระยะ M ไม่ใช่ข้อบกพร่องของเว็บ

## 5. ข้อจำกัดและข้อสังเกตจากการรัน

| TC | ข้อสังเกต | ผลต่อการตัดสิน |
|---|---|---|
| TC-SYS-2 | `build-stamp` = `hw-41b-ra2vua · mock · 0000000 · <UTC>` ทุกหน้า · โฟลเดอร์ app ไม่ใช่ git repo จึงเทียบ `git rev-parse --short=7 HEAD` ไม่ได้ (EXPLORATION F4-10) | รูปแบบถูกและเวลา UTC ห่างเครื่องทดสอบ ≤ 120 s → ผ่าน · ต้องตรวจ sha จริงซ้ำใน repo ที่ส่ง |
| TC-SYS-1 | กรณี `ENABLE_TEST_API=0` ต้องเปิดระบบใหม่ด้วย env อื่น (แผนแยกออกจาก EC-3) | ไม่ได้รันในชุดนี้ |
| TC-G8-2 | API/UI เปิดเผยประวัติแก้ผลเฉพาะครั้งล่าสุด (`override.{old_status,new_status,original_status,by,at,reason}` + `n_overrides`) | ยืนยันสถานะเดิม ผู้แก้ เวลา เหตุผลได้ครบหลังเปิดเซสชันใหม่ · ประวัติหลายครั้งตรวจไม่ได้จากภายนอก |
| TC-TEL-1 | poll 33 รอบระหว่างประมวลผล · อ่านนิ่ง 19 รอบ · เห็น `PROCESSING` = 8 และ pending 30 = QUEUED 22 + PROCESSING 8 | สังเกต `PROCESSING` ได้จริง (ไม่ต้องใช้ข้อจำกัดของแผน) |
| TC-RES-1 | แถว `_live` เปลี่ยน `QUEUED` → `OK` เองโดยไม่ reload ใน 1.2 s | ค่าวินิจฉัย (เกณฑ์ 3 s ไม่ใช่ข้อกำหนดตายตัว) |
| TC-STREAM-1 | `t_first` 209–216 ms · chunk เนื้อหา 22 ต่อคำขอ · `usage.completion_tokens` 22 · บางคำขอได้ทั้ง 22 chunk ใน socket read ครั้งเดียว (mock ส่ง chunk ห่างกัน < 1 ms จึงอาจรวมกันที่ TCP) | ตรวจสัญญา stream บางส่วนตามแผน · ข้อ "ทยอยส่ง" เป็นหลักฐานอ่อนในโหมดจำลอง (บันทึกจำนวน read เป็นข้อมูลประกอบ) · loadgen N = 4 นาน 20 s และ TTFT จริงตรวจในระยะ C |
| TC-FO-2 | TC-FO-1 ก่อนหน้าทำให้ `:8002` อยู่ในช่วง `fail_timeout=30s` อยู่แล้ว 5 ใบแรกจึงไป `:8001` ทั้งหมด · สคริปต์รอ 35 s นับจากคำขอที่ล้มล่าสุด (ถ้าไม่พบในล็อกของ TC นับจากเวลาปัจจุบัน) | ผ่าน · `:8002` กลับเป็น `up` และ `data-count` > 0 |
| TC-NGX-1 · TC-ANS-1 · TC-G5-1 · TC-TEL-1 | อ่านเฉพาะบรรทัดที่เพิ่มหลังเริ่ม TC ของ `logs/nginx_access.log` (จำขนาดไฟล์) | ล็อก 9 ช่อง ช่องสุดท้าย `hw-41b-ra2vua` · G5 มี 500 = 5 บรรทัด และ 200 = 2 บรรทัด |
| TC-BUG-1 | `EXPECT_BUGS=0`: 8 กติกาผ่านทุกจุด (0/8) · ผลราย probe ใน [`tc-bug-1-probe-run1.json`](evidence/run/tc-bug-1-probe-run1.json) | รอบ `BUG_MODE=1` (D5) ให้ตั้ง `EXPECT_BUGS=1` และเทียบรายจุดกับไฟล์นี้ |
| ไฟล์ผลจาก GPU | TEST-PLAN ไม่มี TC รหัส `TC-GPU-…` · ส่วนที่อ่านไฟล์ผลของเครื่อง GPU มีเฉพาะใน TC-CFG-1 (`results/train/train-config.json` ตรวจทุกช่องตาม README-hw "รูปแบบของไฟล์ผล" แทร็ก B · `results/train/prompt.md`) อ่านจาก `RESULTS_DIR` (ค่าตั้งต้น `../results`) · ไม่มีไฟล์ = ไม่ผ่าน สถานะ รอตรวจ-GPU (ไม่ skip) | TC-CFG-1 ไม่ผ่านจนกว่าจะมีผลระยะ M |
| ทุก TC | ภาพในวิดีโอมีป้ายขั้นตอนมุมขวาบน (`TC-… · ขั้น`) และกรอบเน้นแถวที่ตรวจ ซึ่งสคริปต์ใส่เพื่ออ่าน GIF ง่าย ไม่ใช่ส่วนของเว็บ · ตาราง ✓/✗ ท้ายวิดีโอปิดบังคีย์และคุกกี้เป็น `***` | — |

## 6. GIF

- สร้างด้วย `node test/e2e/scripts/make-gifs.mjs run1` จากวิดีโอ Playwright (1280 × 760) → `ffmpeg` `fps=10` · `scale=960:-2` · palette 48 สี (`stats_mode=diff` · ไม่ dither)
- ช่วงของ GIF จบที่ท้ายวิดีโอเสมอ (ภาพผลจริงในหน้าเว็บ → ตาราง ✓/✗ ของ P7/P8 รวมกรณีล้ม) · ยาวไม่เกิน 20 วินาที · TC ที่เตรียมข้อมูลทาง API นาน (TC-G6-* · TC-G9/G10-* · TC-RES-1 · TC-FO-1/2) เริ่มที่จุด `markGif()` หลังเตรียมเสร็จ
- ถ้าไฟล์เกิน 3 MB สคริปต์ลดจำนวนสี → ความยาว → fps ตามลำดับ (ไม่ข้ามไฟล์) · ในรอบนี้ไม่มีไฟล์ใดต้องลด: ทุกไฟล์ใช้ 10 fps · ขนาดใหญ่สุด TC-G8-3 ≈ 1.9 MB
- รายละเอียดรายไฟล์ (ขนาด · ความยาว · ช่วงที่ตัด) ใน [`gif-summary-run1.json`](evidence/run/gif-summary-run1.json)

## 7. คำสั่งรันซ้ำ

```bash
cd /root/ai-accounts/plans/invoiceflow-d/app        # โฟลเดอร์ app
docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build
curl -fsS http://127.0.0.1:3432/api/health           # {"status":"ok"}

cd test/e2e && npm install
BASE_URL=http://127.0.0.1:3432 RUN_LABEL=run1 npx playwright test    # → test/evidence/run/results-run1.json
node scripts/make-gifs.mjs run1                                        # → evidence/gif/TC-*.gif
BASE_URL=http://127.0.0.1:3432 RUN_LABEL=run2 npx playwright test    # EC-8
node scripts/make-report.mjs run1 run2                                 # เติมช่วง AUTO ของไฟล์นี้

cd ../.. && docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml down -v
```

- รันข้อเดียว: `BASE_URL=http://127.0.0.1:3432 RUN_LABEL=dbg npx playwright test -g "TC-G6-2 "`
- รอบ `BUG_MODE=1` (D5): ตั้ง `BUG_MODE=1` ใน `.env` แล้ว `up -d --build` ใหม่ → `EXPECT_BUGS=1 RUN_LABEL=bug1 RUN_DIR=test/evidence/bughunt BASE_URL=http://127.0.0.1:3432 npx playwright test`
- ตัวแปรอื่น (`NGINX_URL` · `COMPOSE` · `NGINX_LOG` · `RESULTS_DIR`) อธิบายใน [`test/e2e/README.md`](e2e/README.md)

## 8. รอบเติม TC-CFG-1 กับไฟล์ผลจริง (โฮสต์ · หลังทีมจบ · 2026-12-18 ~06:08Z)

หลังระยะ M/C จบและคัดลอก `results/` จากเครื่อง GPU กลับมาแล้ว (instance `66541320` · sha256 ตรงทุกไฟล์) นำ `results/` (ไม่รวม `weights/`) ไปวางเป็น `RESULTS_DIR` (= `../results` เทียบกับโฟลเดอร์ app ตามค่าเริ่มต้น) แล้วรันข้อเดียวโดยไม่แก้สคริปต์:

```bash
docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build
cd test/e2e && BASE_URL=http://127.0.0.1:3432 RUN_LABEL=gpu npx playwright test -g "TC-CFG-1 "
node scripts/make-gifs.mjs gpu --only TC-CFG-1
```

| TC | run1/run2 (ไม่มีไฟล์ผล) | รอบ `gpu` (ไฟล์ผลจริง) | ข้อตรวจ | หลักฐาน |
|---|---|---|---|---|
| TC-CFG-1 | ไม่ผ่าน · รอตรวจ-GPU | **ผ่าน** (5.5 s) | ผ่านทุกข้อ: `prompt.json` 5 คีย์ · 256 · 0 · `image_size` 1024 · `.gitignore` มี `.env` · `train-config.json` ทุกช่องตาม README-hw (tag `hw-41b-ra2vua` · `lora` · seed · epochs 5 · batch 8 · lr 1e-4 · gpus 1 · `epoch-5` · lora_rank 16 · image_size = prompt.json) · `prompt.md` มี system prompt เดียวกัน | [`checks-gpu/TC-CFG-1.json`](evidence/run/checks-gpu/TC-CFG-1.json) · [`results-gpu.json`](evidence/run/results-gpu.json) · [`TC-CFG-1.gif`](../evidence/gif/TC-CFG-1.gif) |

ผลรวมหลังรอบเติม: **73/73 ผ่าน** (run1 72 + TC-CFG-1 รอบ `gpu`) · สถานะ "รอตรวจ-GPU" ปิดแล้ว · ไม่มีข้อที่จัดเป็นเว็บผิด

หมายเหตุ: `evidence/gif/TC-CFG-1.gif` ถูกสร้างใหม่จากวิดีโอรอบ `gpu` (588 KB · 5.52 s) แทนไฟล์ของ run1 ในตารางข้อ 2 เพื่อให้ GIF แสดงผลที่ผ่านกับไฟล์ผลจริง
