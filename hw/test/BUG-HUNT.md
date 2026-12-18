# Bug Hunt · InvoiceFlow (โจทย์ 3 · แทร็ก B · `hw-41b-ra2vua`) · ระยะ D5 · `BUG_MODE=1`

ล่าบั๊กแบบ **black-box** จากพฤติกรรมของเว็บเท่านั้น · ไม่เปิดและไม่ค้น `BUGS-SECRET.md` · ไม่อ่านซอร์สใน `web/` `mock-ai/` `nginx/` · ใช้ชุด Playwright เดิมของ D05 (`test/e2e/` 73 TC · ไม่แก้ไข) · เทียบกับรอบ `BUG_MODE=0` ใน [`TEST-REPORT.md`](TEST-REPORT.md) (run1/run2 ผ่าน 72/73)

## 0. สรุป

> **จับได้ 3 ข้อจาก 3** · กติกาที่ผิด **R1 · R2 · G6** (ครบเป้า V17 ≥ 3 กติกา) · กติกาอื่นในกลุ่มที่ฝังบั๊ก (R3 · R4 · G3 · G4 · G5) ผ่านทุกจุด
>
> - **R1** ← TC-R1-2 · TC-R1-5 · TC-BUG-1 (probe R1)
> - **R2** ← TC-R2-2 · TC-BUG-1 (probe R2)
> - **G6** ← TC-G6-2 · TC-G6-3 · TC-BUG-1 (probe G6)
>
> รอบ `bug1` (ทั้งชุด 73 TC): **ผ่าน 67 · ไม่ผ่าน 6** · ในจำนวนนี้ **5 TC ผ่านใน `BUG_MODE=0` ทั้ง run1 และ run2 แต่ไม่ผ่านใน `BUG_MODE=1`** · อีก 1 ข้อ (TC-CFG-1) ไม่ผ่านทั้ง 2 โหมด (รอตรวจ-GPU · ไม่ใช่บั๊ก) · TC-BUG-1 ผ่านตามเกณฑ์ `EXPECT_BUGS=1` (รายงานกติกาผิด 3/8 ≥ 3) · รอบยืนยัน `bug2` (6 TC) ผลตรงกับ `bug1` ทุกข้อ

| ตัวเลข | ค่า | ที่มา |
|---|---|---|
| TC ทั้งชุด | 73 | [`results-bug1.json`](evidence/bughunt/results-bug1.json) `stats`: expected 67 · unexpected 6 · flaky 0 · skipped 0 |
| ผ่าน / ไม่ผ่าน (`bug1`) | 67 / 6 | เดียวกัน · [`console-bug1.log`](evidence/bughunt/console-bug1.log) บรรทัดท้าย `6 failed · 67 passed (12.2m)` |
| ผ่านใน `BUG_MODE=0` แต่ไม่ผ่านใน `BUG_MODE=1` | **5** | [`compare-run1-bug1.json`](evidence/bughunt/compare-run1-bug1.json) `pass_in_bug0_fail_in_bug1` |
| ไม่ผ่านทั้ง 2 โหมด | 1 (TC-CFG-1) | `fail_in_both` |
| ไม่ผ่านใน `BUG_MODE=0` แต่ผ่านใน `BUG_MODE=1` | 0 | `fail_bug0_pass_bug1` |
| กติกาที่ probe TC-BUG-1 รายงานว่าผิด | **3/8 = R1 · R2 · G6** · error 0 | [`tc-bug-1-probe-bug1.json`](evidence/bughunt/tc-bug-1-probe-bug1.json) `failed_rules` (รอบ BUG_MODE=0: 0/8 · [`tc-bug-1-probe-run1.json`](evidence/run/tc-bug-1-probe-run1.json)) |
| รอบยืนยัน `bug2` | 5/5 TC เดิมไม่ผ่านซ้ำ · probe `failed_rules` = R1 · R2 · G6 | [`results-bug2.json`](evidence/bughunt/results-bug2.json) · [`console-bug2.log`](evidence/bughunt/console-bug2.log) · [`tc-bug-1-probe-bug2.json`](evidence/bughunt/tc-bug-1-probe-bug2.json) |

## 1. สภาพแวดล้อมและขั้นตอน

| เรื่อง | ค่า |
|---|---|
| เปิดระบบ | แก้ `.env` เป็น `BUG_MODE=1` → `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build --force-recreate` |
| ยืนยันโหมด | `docker compose -p ifd exec web printenv BUG_MODE` → **`1`** (2026-12-18T05:04:15Z) · health `200 {"status":"ok"}` · container `web` `db` `nginx` `mock-ai-0` `mock-ai-1` ครบ → [`bug-mode-check.txt`](evidence/bughunt/bug-mode-check.txt) · `global-setup` บันทึก `bug_mode_in_env_file: "1"` ใน [`env-bug1.json`](evidence/bughunt/env-bug1.json) |
| รันทั้งชุด (`bug1`) | `cd test/e2e && EXPECT_BUGS=1 RUN_LABEL=bug1 RUN_DIR=test/evidence/bughunt BASE_URL=http://127.0.0.1:3432 npx playwright test` · เริ่ม 05:04:17Z · 12.2 นาที · `workers: 1` · `retries: 0` |
| รอบยืนยัน (`bug2`) | เหมือนเดิม + `-g "TC-R1-2 \|TC-R1-5 \|TC-R2-2 \|TC-G6-2 \|TC-G6-3 \|TC-BUG-1 "` · `RUN_LABEL=bug2` · 1.1 นาที |
| GIF ข้อที่ไม่ผ่าน | `RUN_DIR=test/evidence/bughunt GIF_DIR=test/evidence/bughunt/gif node scripts/make-gifs.mjs bug1 --only <6 TC ที่ไม่ผ่าน>,TC-BUG-1` → 7 ไฟล์ · 10 fps · 960 × 570 · ≤ 17.3 s · รวม 2.50 MB ([`gif-summary-bug1.json`](evidence/bughunt/gif-summary-bug1.json)) · **ไม่เขียนทับ `evidence/gif/` ของ D05** |
| probe เสริม G6 | [`probe-g6/g6-boundary.sh`](evidence/bughunt/probe-g6/g6-boundary.sh) (curl · API เท่านั้น · ผลคาดคำนวณจากสูตร BR-G6) → [`g6-boundary-bug1.txt`](evidence/bughunt/probe-g6/g6-boundary-bug1.txt) |
| จบงาน | คืน `.env` เป็น `BUG_MODE=0` → `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml down -v` (volume `ifd_pgdata` ลบแล้ว · บันทึกท้าย `bug-mode-check.txt`) |

## 2. TC ที่ผ่านใน `BUG_MODE=0` แต่ไม่ผ่านใน `BUG_MODE=1`

ผลคาดเหมือนกันทั้ง 2 โหมด (ตามเอกสาร `ref/`) · "ข้อตรวจผ่าน" นับจาก `checks-bug1/<TC>.json` · หลักฐานแต่ละข้อ: ข้อตรวจ [`checks-bug1/`](evidence/bughunt/checks-bug1/) · ภาพผลจริง [`fail-bug1/`](evidence/bughunt/fail-bug1/) · GIF [`gif/`](evidence/bughunt/gif/)

| # | TC | กติกา | BUG_MODE=0 (run1 · run2) | BUG_MODE=1 (bug1 · bug2) | ข้อตรวจผ่าน (bug1) | ผลคาด (เอกสาร) | ผลจริง (BUG_MODE=1) | หลักฐาน |
|---|---|---|---|---|---|---|---|---|
| 1 | TC-R1-2 · D=1 ด้านเกิน → OK | **R1** | ผ่าน · ผ่าน | ไม่ผ่าน · ไม่ผ่าน | 4/6 | `n10000_v700_g10701_m0` (D = 1) → `data-status` = `OK` · `data-original-status` = `OK` | `ALERT` · `ALERT` (คอลัมน์ D = 1 ถูก) | [checks](evidence/bughunt/checks-bug1/TC-R1-2.json) · [png](evidence/bughunt/fail-bug1/TC-R1-2.png) · [gif](evidence/bughunt/gif/TC-R1-2.gif) |
| 2 | TC-R1-5 · D=1 ด้านขาด → OK | **R1** | ผ่าน · ผ่าน | ไม่ผ่าน · ไม่ผ่าน | 4/6 | `n10000_v700_g10699_m0` (D = 1) → `OK` · `OK` | `ALERT` · `ALERT` | [checks](evidence/bughunt/checks-bug1/TC-R1-5.json) · [png](evidence/bughunt/fail-bug1/TC-R1-5.png) · [gif](evidence/bughunt/gif/TC-R1-5.gif) |
| 3 | TC-R2-2 · gross_c 1,000,000 → WARN | **R2** | ผ่าน · ผ่าน | ไม่ผ่าน · ไม่ผ่าน | 4/6 | `n934579_v65421_g1000000_m0` → `WARN` · `WARN` | `OK` · `OK` (ยอดรวมแสดง $10,000.00 ถูก) | [checks](evidence/bughunt/checks-bug1/TC-R2-2.json) · [png](evidence/bughunt/fail-bug1/TC-R2-2.png) · [gif](evidence/bughunt/gif/TC-R2-2.gif) |
| 4 | TC-G6-2 · P 200 + 1 ทาง UI → 429 | **G6** | ผ่าน · ผ่าน | ไม่ผ่าน · ไม่ผ่าน | 0/5 | `POST /api/batches` 429 · `Retry-After: 60` · `submit-error` "รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที" · ไม่มีแถวใหม่ (200) · `telemetry-pending` 200 | **201** · ไม่มี `Retry-After` · ไม่มี `submit-error` · แถว **201** · `telemetry-pending` **201** (เกินเพดาน 200 ที่หน้าเว็บเขียนเอง) | [checks](evidence/bughunt/checks-bug1/TC-G6-2.json) · [png](evidence/bughunt/fail-bug1/TC-G6-2.png) · [gif](evidence/bughunt/gif/TC-G6-2.gif) |
| 5 | TC-G6-3 · P 200: ด่วน 5 → 201 · staff2 ปกติ 1 → 429 | **G6** | ผ่าน · ผ่าน | ไม่ผ่าน · ไม่ผ่าน | 3/5 | ด่วน 5 → 201 (ไม่นับใน P) · staff2 (U2) ปกติ 1 → 429 · `Retry-After: 60` | ด่วน 5 → 201 ✓ (ส่วนนี้ถูก) · staff2 ปกติ 1 → **201** · ไม่มี `Retry-After` | [checks](evidence/bughunt/checks-bug1/TC-G6-3.json) · [png](evidence/bughunt/fail-bug1/TC-G6-3.png) · [gif](evidence/bughunt/gif/TC-G6-3.gif) |

**ไม่ผ่านทั้ง 2 โหมด (ไม่นับเป็นบั๊กของ BUG_MODE):** TC-CFG-1 · 5/7 · ไม่พบ `results/train/train-config.json` และ `results/train/prompt.md` (ผลระยะ M) · สถานะ **รอตรวจ-GPU** เหมือน run1/run2 ของ D05 · [checks](evidence/bughunt/checks-bug1/TC-CFG-1.json) · [gif](evidence/bughunt/gif/TC-CFG-1.gif)

## 3. จัดกลุ่มตามกติกา (บั๊กที่พบ)

ข้อสันนิษฐานด้านล่างอนุมานจากพฤติกรรมที่ขอบเท่านั้น (ไม่ได้ดูซอร์สหรือเฉลย) · TC ข้างเคียงที่ **ยังผ่าน** ใน `BUG_MODE=1` ใช้ระบุตำแหน่งขอบที่เลื่อน

### BUG-1 · R1 ยอดไม่ลงตัว · เส้นขอบ D = 1 เลื่อน (`D > 1` กลายเป็น `D ≥ 1`) · ความรุนแรง **High**

| จุด | D | คาด (BR-R1: D > 1 → ALERT) | BUG_MODE=1 | TC |
|---|---|---|---|---|
| `g10700` | 0 | OK | OK ✓ | TC-R1-1 ผ่าน |
| `g10701` (ด้านเกิน) | 1 | OK | **ALERT ✗** | TC-R1-2 · probe R1 |
| `g10699` (ด้านขาด) | 1 | OK | **ALERT ✗** | TC-R1-5 |
| `g10702` · `g10698` | 2 | ALERT | ALERT ✓ | TC-R1-3 · TC-R1-4 ผ่าน |

- อาการ: ใบที่ยอดต่างจาก net + vat เพียง 1 เซนต์ (ค่าคลาดเคลื่อนจากการปัดที่เอกสารยอมรับ) ถูกตีเป็น `ALERT` ทั้ง 2 ทิศ → ผู้ตรวจได้งานเตือนเท็จ และสัดส่วนผ่านในรายงาน (G9/G10) ต่ำลงจนอาจขึ้นสีแดงผิด
- ค่าคอลัมน์ D ที่แสดงยังถูก (= 1) → ผิดที่การเปรียบเทียบใน rules engine ไม่ใช่การแปลงค่า

### BUG-2 · R2 ยอดสูง · ไม่รวมค่าเท่ากับเส้น (`gross_c ≥ 1,000,000` กลายเป็น `> 1,000,000`) · ความรุนแรง **Medium**

| จุด | gross_c | คาด (BR-R2) | BUG_MODE=1 | TC |
|---|---|---|---|---|
| `g999999` | 999,999 | OK | OK ✓ | TC-R2-1 ผ่าน |
| `g1000000` | 1,000,000 | WARN | **OK ✗** | TC-R2-2 · probe R2 |
| `g1000001` | 1,000,001 | WARN | WARN ✓ | TC-R2-3 ผ่าน |

- อาการ: ใบยอด $10,000.00 พอดีไม่ถูกเตือน · ยอดรวมแสดงถูก ($10,000.00) → ผิดที่ตัวเปรียบเทียบ
- TC-PRI-1 (`…_g1000000_m2` → ALERT) และ TC-PRI-3 (`…_g1000000_m1` → WARN) ใช้ยอด 1,000,000 พอดีเช่นกันแต่ยังผ่าน เพราะ R3 ให้สถานะเท่าหรือสูงกว่า R2 อยู่แล้ว (m1 → WARN · m2 → ALERT) จึงบังบั๊ก R2 · TC ที่แยก R2 ได้มีเพียง TC-R2-2 และ probe R2

### BUG-3 · G6 เพดาน 429 · รับเกินเพดาน 1 ใบ (รับเมื่อ P + n ≤ **201** แทน ≤ 200) · ความรุนแรง **High**

| จุด | P + n | คาด (BR-G6) | BUG_MODE=1 | แหล่ง |
|---|---|---|---|---|
| P 180 + 19 · P 199 + 1 | 199 · 200 | 201 | 201 ✓ | TC-G6-1 ผ่าน · probe G6 |
| P 190 + 10 | 200 | 201 | 201 ✓ | TC-G6-4 · TC-G6-5 ผ่าน |
| P 200 + 1 (UI · staff1) | 201 | 429 · 60 | **201 · ไม่มี Retry-After ✗** | TC-G6-2 · probe G6 |
| P 200 + 1 (staff2 หลังด่วน 5) | 201 | 429 · 60 | **201 ✗** | TC-G6-3 |
| P 199 + **2** | 201 | 429 · 60 | **201 ✗** | probe เสริม `g6-boundary` |
| P 201 + 1 · + 2 · + 6 | 202 · 203 · 207 | 429 · 60 | 429 · 60 ✓ | probe เสริม `g6-boundary` |
| P 190 + 18/19/30 · P 200 + 7…30 | 208–230 | 429 · 60–240 | ตรงสูตรทุกจุด ✓ | TC-G6-4 ผ่าน (23/23) |

- อาการ: ผลรวม P + n = 201 ถูกรับ (ไม่ว่า n = 1 หรือ 2) → คิวงานปกติค้างได้ถึง 201 ใบ (หน้า `/telemetry` เองแสดง "เพดาน 200" แต่ค่าเป็น 201 · ภาพ [fail-bug1/TC-G6-2.png](evidence/bughunt/fail-bug1/TC-G6-2.png)) · ตั้งแต่ 202 ขึ้นไปปฏิเสธถูก และ `Retry-After` ยังคำนวณถูก → ผิดที่ตัวเปรียบเทียบเพดาน (off-by-one) ไม่ใช่สูตร Retry-After และไม่ใช่การนับ P (ด่วนยังไม่ถูกนับตามกติกา)
- ผลกระทบ: ระบบรับงานเกินขีดที่ออกแบบไว้ (V11) · ผู้ส่งไม่ได้รับ 429/`submit-error` ในจังหวะที่ควรได้

### กติกาในกลุ่มเป้าหมายที่ไม่พบความผิดปกติ

| กติกา | TC ที่ผ่านใน `BUG_MODE=1` | probe TC-BUG-1 |
|---|---|---|
| R3 | TC-R3-1..4 · TC-PRI-1..3 | m1 → WARN ✓ · m2 → ALERT ✓ |
| R4 | TC-R4-1..3 · TC-PRI-2 | `n0_v0_g0` → INVALID ✓ · `n1_v0_g1` / `n2_v0_g2` → OK ✓ |
| G3 | TC-G3-1 · TC-G3-2 | ด่วน 5 → 201 ✓ · ด่วน 6 → 400 ✓ · urgent 5/5 ✓ |
| G4 | TC-G4-1..3 | `UUUUNUUUUNUUNNNNNNNN` ✓ |
| G5 | TC-G5-1 · TC-G5-2 | fail2 → ALERT/3 ✓ · poison → ERROR/3 ✓ |

กติกานอกกลุ่ม V17 (G1 · G2 · G7–G12 · AUTH · SYS · RES · TEL · FO · NGX · MOCK · STREAM) ผ่านทุกข้อเช่นเดียวกับ `BUG_MODE=0`

## 4. ความครบถ้วนและข้อเสนอ TC เพิ่ม

**จับได้ครบ 3/3** จึงไม่มีบั๊กที่พลาด · ทั้ง 3 บั๊กเป็นแบบ "ขอบเลื่อน 1 หน่วย" ซึ่งชุดของ D05 จับได้เพราะทดสอบค่า **เท่ากับเส้นพอดี** ทุกกติกา · สิ่งที่ชุดเดิมยังไม่ครอบคลุมและเสนอให้เพิ่ม (ข้อเสนอเท่านั้น · ไม่ได้แก้ `test/e2e/`):

| ข้อเสนอ | เหตุผล | ขั้นตอน / ผลคาด |
|---|---|---|
| **TC-G6-6** · P 199 + 2 = 201 → 429 | TC-G6-2/3 ทดสอบ P + n = 201 ด้วย n = 1 เท่านั้น · ถ้าบั๊กเป็น "ตรวจ P < 200 ก่อนบวก n" จะไม่ถูกจับด้วย n = 1 · probe เสริมยืนยันแล้วว่าใน BUG_MODE=1 ได้ 201 (ผิด) | P3/P4 เติม 199 → ส่งปกติ 2 ใบ → 429 · `Retry-After: 60` · pending ยัง 199 (สคริปต์ต้นแบบ: [`probe-g6/g6-boundary.sh`](evidence/bughunt/probe-g6/g6-boundary.sh)) |
| **TC-G6-7** · P 200 + 2 = 202 → 429 · 60 | ชุด TC-G6-4 ข้ามจาก 200 ไป 207 · ไม่มีจุด 201–206 ในสูตร Retry-After ขั้นแรก | P 200 + 2 → 429 · 60 · pending 200 |
| **TC-R1-6** · D = 1 ร่วมกับกติกาอื่น (เช่น `…_g10701_m1` → WARN ไม่ใช่ ALERT) | ยืนยันว่า R1 ที่ผิดดันสถานะตาม G7 สูงขึ้นผิดลำดับ | ส่ง 1 ใบ → `WARN` |
| **TC-R2-4** · gross_c 1,000,000 พอดีด้วยคู่ net/vat อื่น (เช่น `n934580_v65420_g1000000_m0` → WARN) | R2 ที่ค่าเท่ากับเส้นแยกได้จาก TC-R2-2 ข้อเดียว (TC-PRI-1/3 ถูก R3 บัง) · จุดที่สองทำให้จับได้แม้ข้อแรกมีปัญหาสคริปต์ | ส่ง 1 ใบ → `WARN` (D = 0) |
| ปรับ TC-BUG-1 ให้มี probe R1 ด้านขาด (`g10699`) และ G6 n = 2 | probe ปัจจุบันมี R1 ด้านเกินและ G6 n = 1 อย่างละจุด · เพิ่มจุดทำให้ probe เดี่ยวทนต่อบั๊กแบบอื่นในกติกาเดียวกัน | ผลคาดตามตารางข้างบน |

## 5. หมายเหตุการทดสอบ

- ไม่พบ flaky: `bug1` และ `bug2` ให้ผลตรงกันทั้ง 6 TC ที่รันซ้ำ · ข้อที่ไม่ผ่านทั้งหมดเป็นการเปรียบเทียบผลคาดกับผลจริง (ไม่มี timeout · ไม่มี P0/P8 ล้ม · `errored_rules` = [])
- TC-BUG-1 "ผ่าน" ใน `bug1`/`bug2` หมายถึงผ่านเกณฑ์ `EXPECT_BUGS=1` (พบกติกาผิด ≥ 3/8) · probe ผิดรายจุด: R1 `g10701` OK → ALERT · R2 `g1000000` WARN → OK · G6 P 200 + 1 → 201 (คาด 429 · 60) · จุดอื่น 17/20 ตรงกับรอบ `BUG_MODE=0`
- วิดีโอดิบของรอบ `bug1`/`bug2` อยู่ใน `.tmp-D05/test-results/bug1|bug2/` (ตาม `outputDir` เดิมของ config · ไม่ได้ย้าย) · ใน `test/evidence/bughunt/` เก็บเฉพาะ GIF ของข้อที่ไม่ผ่าน + TC-BUG-1
- สคริปต์เทียบผล: `node test/evidence/bughunt/compare.mjs` อ่าน `test/evidence/run/results-run{1,2}.json` และ `test/evidence/bughunt/results-bug{1,2}.json` แล้วเขียน `compare-run1-bug1.json`

## 6. ไฟล์หลักฐาน (`test/evidence/bughunt/`)

| ไฟล์ | เนื้อหา |
|---|---|
| `bug-mode-check.txt` | `printenv BUG_MODE` = 1 · `.env` · สถานะ container · บันทึกการคืน `BUG_MODE=0` + `down -v` |
| `results-bug1.json` · `console-bug1.log` · `env-bug1.json` | ผลรันดิบทั้งชุด 73 TC (JSON reporter · console · entry criteria) |
| `checks-bug1/TC-*.json` (73) · `fail-bug1/*.png` (6) | ข้อตรวจรายข้อทุก TC · ภาพผลจริงของข้อที่ไม่ผ่าน |
| `tc-bug-1-probe-bug1.json` | probe 8 กติการายจุด |
| `results-bug2.json` · `console-bug2.log` · `checks-bug2/` · `fail-bug2/` · `tc-bug-1-probe-bug2.json` | รอบยืนยัน 6 TC |
| `gif/TC-R1-2.gif` · `TC-R1-5.gif` · `TC-R2-2.gif` · `TC-G6-2.gif` · `TC-G6-3.gif` · `TC-CFG-1.gif` · `TC-BUG-1.gif` · `gif-summary-bug1.json` | GIF ข้อที่ไม่ผ่านทุกข้อ + probe (รวม 2.50 MB) |
| `compare.mjs` · `compare-run1-bug1.json` | เทียบผลรายข้อ BUG_MODE=0 กับ BUG_MODE=1 |
| `probe-g6/g6-boundary.sh` · `probe-g6/g6-boundary-bug1.txt` | probe เสริมขอบ G6 (P + n = 201 / 202 / 203 / 207) |
