# Test Plan · InvoiceFlow (โจทย์ 3 · แทร็ก B · `hw-41b-ra2vua`)

ระยะ D2 · ทดสอบแบบ black-box ในโหมดจำลอง (`AI_MODE=mock`) · อ้างอิงเฉพาะเอกสาร: `ref/problem.md` (ไฟล์โจทย์) · `ref/README-hw.md` (กติกากลาง G1–G12 · ข้อกำหนดเว็บ) · `ref/docs/REQUIREMENTS.md` · `DESIGN.md` · `TEST-DATA.md` · `USER-STORIES.md` · ผลสำรวจ [`CHARTERS.md`](CHARTERS.md) · [`EXPLORATION.md`](EXPLORATION.md) (D1) · ไม่เปิดซอร์สใน `web/` `mock-ai/` `nginx/`

| เรื่อง | ค่า |
|---|---|
| จำนวน Test Case | **73** (`TC-…`) · Test Case ขั้นต่ำของไฟล์โจทย์หัวข้อ 9 ครบ **16/16** รหัสเดิม · Test Case ของกติกากลาง G1–G12 **39** ข้อ (เพิ่ม TC-G1-4 · TC-G9-6 ตาม PR-4/PR-5) ครบ 12/12 กติกา |
| Traceability | FR **23/23** · BR **16/16** (G1–G12 · R1–R4) มี TC ≥ 1 ข้อ ([§5](#5-traceability)) |
| ผู้ใช้แผนนี้ | D03 (ตรวจไขว้) · D04/D05 (เขียน Playwright `test/e2e/` + GIF `evidence/gif/TC-*.gif`) · D06 (ล่าบั๊ก `BUG_MODE=1`) |
| ทุก TC | รันอัตโนมัติด้วย Playwright ได้ (UI ผ่าน `page` · API ผ่าน `request` / `fetch` · คำสั่ง `docker compose` ผ่าน `child_process` เฉพาะ TC-FO-*) · มี GIF ≤ 20 วินาที |

---

## 1. ขอบเขต

| อยู่ในขอบเขต | ไม่อยู่ในขอบเขต (เหตุผล · ดู [§8](#8-ความเสี่ยงและข้อจำกัด)) |
|---|---|
| การส่งชุดและการตรวจ G1 · G2 · G3 · G6 · Outbox/Dispatcher G4 · G5 | การเทรน · คุณภาพ `acc_all` · SLO บน GPU จริง (NFR-01..05 · 10 · 11 · 13) → ระยะ M/C |
| สถานะ R1–R4 และ G7 ที่ค่าขอบ · การแปลงคำตอบที่เห็นได้จากหน้าเว็บ | เส้นวัน G9 ที่ 16:59:59 / 17:00:00 UTC (ควบคุมเวลารับงานของเซิร์ฟเวอร์จากภายนอกไม่ได้) |
| แก้ผล G8 · รายงาน G9 · G10 · CSV G11 · สิทธิ์ G12 · login/logout | timeout 59 / 60 วินาทีของ G5 (mock ไม่มีการหน่วงรายไฟล์) |
| `/telemetry` · NGINX จำลอง (API key · `least_conn` · Failover · ล็อก `hw` · stream) · mock contract | `gross_c` = 0 หรือติดลบ (ชื่อไฟล์จำลองแทนค่าไม่ได้ · TEST-DATA กำหนดเป็น unit test) |
| `build-stamp` · `/api/health` · API ทดสอบ · `BUG_MODE` (TC-BUG-1) | ข้อความ 1–500 ตัวอักษรของ G2 (เว็บนี้รับเฉพาะรูป) · การเปิดระบบใหม่จาก clone ≤ 600 วินาที (NFR-08) |

---

## 2. สภาพแวดล้อมและข้อตกลงร่วม

### 2.1 สภาพแวดล้อม

| เรื่อง | ค่า |
|---|---|
| เปิดระบบ | `cp .env.example .env` (`BUG_MODE=0` · `MOCK_DELAY_MS=200` · `ENABLE_TEST_API=1`) → `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build` |
| `BASE_URL` | `http://127.0.0.1:3432` (ค่าตั้งต้น · ตั้งผ่าน env ได้ · `host.docker.internal` ต่อไม่ได้ ตาม EXPLORATION §6-1) |
| `NGINX_URL` · key | `http://127.0.0.1:8080` · `Authorization: Bearer <AI_API_KEY จาก .env>` (`mock-key-not-secret`) |
| `COMPOSE` | `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml` (ตั้งผ่าน env ได้ · ใช้เฉพาะ TC-FO-1/2) |
| ล็อก | `logs/nginx_access.log` · อ่าน **เฉพาะบรรทัดที่เพิ่มหลังเริ่ม TC** (จำขนาดไฟล์ไว้ก่อน) · รูปแบบ (คั่นด้วยอักขระ pipe) `request_id` · `msec` · `upstream_addr` · `upstream_response_time` · `request_time` · `status` · `method` · `uri` · `hw-41b-ra2vua` |
| บัญชี | `staff1` (U1 · selector `[data-unit="U1"]`) · `staff2` (U2 · selector `[data-unit="U2"]`) · `reviewer1` · `admin1` · รหัสผ่าน `Hw-test-pass` |
| Playwright | `workers: 1` · `fullyParallel: false` (ทุก TC ใช้ฐานข้อมูลและ Dispatcher ร่วมกัน) · `video: on` → แปลงเป็น GIF · timeout ต่อ TC 90 วินาที (TC-FO-2 150 วินาที) |

### 2.2 ข้อมูลทดสอบ (fixtures · สร้างโดย D04/D05 ตาม TEST-DATA §6)

- ภาพจริง JPG 64 × 90 สีเดียว (หรือ PNG) ตั้งชื่อตาม TEST-DATA §1 · เครื่องนี้ไม่มี Pillow ให้ใช้ `ffmpeg -f lavfi -i color=…:s=64x90 -frames:v 1` หรือ Node (EXPLORATION §0)
- **ชื่อต้องขึ้นต้นด้วย `n<net>_v…`** (mock จับ regex ที่ต้นชื่อ) · ชื่อซ้ำในชุดเดียวให้เติม `_NN` **ต่อท้าย** เช่น `n10000_v700_g10700_m0_07.jpg` · ห้ามเติมคำนำหน้า (เช่น `urgA_n…` จะกลายเป็นค่าตั้งต้น OK) · `poison` อยู่ตรงไหนก็ได้
- ไฟล์ขนาดพอดี: JPG ปกติต่อ `0x00` หลัง `FF D9` จนได้ **5,242,879** (`…_5mbm1.jpg`) · **5,242,880** (`…_5mb.jpg`) · **5,242,881** (`…_5mb1.jpg`) ไบต์
- `invoice.pdf` (PDF จริง `%PDF-1.4`) · `fake.jpg` (ไฟล์ข้อความเปลี่ยนนามสกุล) · `scan.jpg` (ภาพจริง ชื่อไม่ตรงรูปแบบ)
- ย่อชื่อในตาราง: **OKf** = `n10000_v700_g10700_m0_NN.jpg` (→ OK) · **WARNf** = `n10000_v700_g10700_m1_NN.jpg` (→ WARN) · **ALERTf** = `n10000_v700_g10702_m0_NN.jpg` (→ ALERT) · **INVf** = `n0_v0_g0_m0_NN.jpg` (→ INVALID) · **ERRf** = `poison_NN.jpg` (→ ERROR)

### 2.3 ขั้นตอนร่วม (ใช้อ้างในช่อง "ขั้นตอน")

| รหัส | ขั้นตอน |
|---|---|
| **P0** reset | `POST /api/test/reset` + `X-Test-Key: hw-test-key` → 200 · ทำ **ก่อนทุก TC** (ล้างรายการ · seq = 0 · Dispatcher ทำงาน) · แล้วยืนยัน `GET /api/health` = 200 และ `GET /api/items` (reviewer1) ว่า 0 แถว |
| **P1** ส่งทาง UI | ไป `/login` → กรอก `login-username` · `login-password` → `login-submit` → ไป `/submit` → `setInputFiles(submit-files, [...])` → (ติ๊ก `submit-urgent` ถ้าเป็นชุดด่วน) → `submit-send` → เก็บ response ของ `POST /api/batches` ด้วย `page.waitForResponse` (status · header) · **ระบุบทบาทและเซสชัน (staff1/staff2) ทุกครั้ง** · ยืนยันผลส่ง (201 + จำนวนรายการที่รับ = จำนวนที่ส่ง) ก่อนรอสถานะ · เก็บ `data-id` ของแถวที่เกิดใหม่ (ผลต่างจากชุด `data-id` ก่อนส่ง) เพื่อแยกแถวชื่อซ้ำ |
| **P2** รอผล | เปิด `/results` (หน้ารีเฟรชเองทุก 1 วินาที) → **รอให้จำนวนแถวเท่าจำนวนที่คาด (≥ จำนวนที่ส่ง · ใช้ `data-id` ใหม่)** แล้วรอจนทุกแถวนั้นมี `data-status` ∈ {OK · WARN · ALERT · INVALID · ERROR} (ไม่เหลือ `QUEUED`/`PROCESSING`) · timeout 60 วินาที · ถ้า 0 แถวหรือเห็นเฉพาะแถวเก่า = ยังไม่ผ่าน P2 |
| **P3** ส่งทาง API (เตรียมข้อมูลจำนวนมาก) | `POST /api/auth/login` JSON `{username,password}` เก็บคุกกี้ **ใน `APIRequestContext` แยกต่อบัญชี** → `POST /api/batches` multipart ช่อง `files` (หลายค่า) + `urgent=true` (ชุดด่วน) · ชุดละ ≤ 30 · ถ้าต้องให้ P2/P5 ใช้หน้าเว็บ ให้ใช้เซสชัน **reviewer1** (เห็นทุกแผนก) · staff เห็นเฉพาะแผนกตน (G12) |
| **P4** หยุด/เปิด Dispatcher | `POST /api/test/dispatcher` `{"paused": true}` / `{"paused": false}` + `X-Test-Key` |
| **P5** อ่านรายงาน | **รอให้ครบ**: `GET /api/items` ของ `reviewer1` มีแถวใหม่ = จำนวนที่ส่งทั้งหมด (> 0) **และ** ไม่มี `QUEUED`/`PROCESSING` เหลือ (ทุกใบจบ) → `reviewer1` เปิด `/report` → อ่าน `report-row[data-unit="U1"]` และ `report-row[data-unit="U2"]` (ใช้ selector แยก 2 ตัว) |
| **P6** แก้ผลทาง UI | `reviewer1` เปิด `/results` → แถว `[data-testid=result-row][data-item="<ไฟล์>"]` → `override-open` → `override-status` เลือกสถานะ → `override-reason` กรอกเหตุผล → `override-submit` |
| **P7** แสดงผล API ให้ GIF | TC ที่ตรวจทาง API เป็นหลัก ให้สคริปต์แสดง request/response สำคัญบนหน้า (`page.setContent` ตาราง ✓/✗) ก่อนจบ เพื่อให้ GIF มีภาพผลการตรวจ · **ต้องปิดบังคีย์ (`Authorization` · `X-Test-Key` · `AI_API_KEY`) และคุกกี้ในตาราง** |
| **P8** ทำความสะอาด (`finally` ทุก TC) | เมื่อ assertion ล้ม/ผ่านก็ตาม: ① ถ่ายภาพ/แสดงผลจริงที่ได้ (รวมกรณีล้ม) ก่อนปิดหน้า ② `POST /api/test/dispatcher {"paused":false}` ③ `COMPOSE start mock-ai-0 mock-ai-1` (ถ้า TC หยุดไว้) แล้วยืนยัน `GET /api/health` = 200 และ upstream ตอบ ④ ไม่ปล่อยงานค้างไปกระทบ TC ถัดไป (รันเดี่ยวหรือจบชุดก็คืนบริการเอง ไม่พึ่ง P0 ของข้อถัดไป) |

### 2.4 ข้อตกลงการตรวจ (assertion)

- "แถวได้ X" = `data-status="X"` **และ** `data-original-status="X"` (ยังไม่มีการแก้ผล)
- `data-upstream` เป็น IP:port (เช่น `172.18.0.3:8001`) → ตรวจด้วยพอร์ตลงท้าย `/:800[12]$/` · กรณี failover อาจเป็น `"…:8002, …:8001"` (ตัวสุดท้ายคือผู้ตอบ)
- อ่านรายงานหลังคิวว่างเท่านั้น (`total` นับเฉพาะสถานะสุดท้าย)
- ก่อนตรวจว่า upstream ทั้ง 2 ตัว `up` ต้องส่งงาน ≥ 2 ใบภายใน 30 วินาทีก่อนตรวจ (EXPLORATION F4-06: replica ว่างนานเกิน 30 วินาทีแสดง `down` ตามสูตร DESIGN §6.5)
- "ไม่บันทึกรายการ" = จำนวนแถวใน `GET /api/items` ของผู้ส่ง (และ `/results`) เท่ากับก่อนส่ง
- เวลาวันนี้ = วันที่ปัจจุบันใน `Asia/Bangkok` (`Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Bangkok'})`)

---

## 3. Test Case ขั้นต่ำของไฟล์โจทย์ (หัวข้อ 9 · 16 ข้อ · รหัสเดิม)

ทุกข้อใช้ **ขั้นตอนเดียวกัน:** 1) P0 reset → 2) P1 `staff1` ส่งชุด**ปกติ 1 ใบ**ทาง UI (ไฟล์ในช่องข้อมูล) → ตรวจว่า `POST /api/batches` ได้ 201 และไม่มี `submit-error` → 3) P2 รอแถวได้สถานะสุดท้าย → 4) อ่านแถว `[data-item="<ไฟล์>"]` ตรวจ `data-status` · `data-original-status` · คอลัมน์ D / M ที่หน้าแสดง

| รหัส | อ้าง | ข้อมูล (ไฟล์) | ค่าที่ mock ให้ | ผลที่คาด |
|---|---|---|---|---|
| TC-R1-1 | BR-R1 · FR-08 · TD-R1-1 | `n10000_v700_g10700_m0.jpg` | D = 0 (ต่ำกว่าเส้น D = 1) | **`OK`** · D แสดง 0 |
| TC-R1-2 | BR-R1 · FR-08 · TD-R1-2 | `n10000_v700_g10701_m0.jpg` | D = 1 (เท่ากับเส้น · ด้านเกิน) | **`OK`** · D แสดง 1 |
| TC-R1-3 | BR-R1 · FR-08 · TD-R1-3 | `n10000_v700_g10702_m0.jpg` | D = 2 (สูงกว่าเส้น · ด้านเกิน) | **`ALERT`** · D แสดง 2 |
| TC-R1-4 | BR-R1 · FR-08 · TD-R1-4 | `n10000_v700_g10698_m0.jpg` | D = 2 ด้านขาด | **`ALERT`** · D แสดง 2 |
| TC-R2-1 | BR-R2 · FR-08 · TD-R2-1 | `n934579_v65420_g999999_m0.jpg` | `gross_c` 999,999 | **`OK`** · ยอดรวมแสดง `$9,999.99` |
| TC-R2-2 | BR-R2 · BR-G7 · TD-R2-2 | `n934579_v65421_g1000000_m0.jpg` | `gross_c` 1,000,000 | **`WARN`** · ยอดรวม `$10,000.00` |
| TC-R2-3 | BR-R2 · TD-R2-3 | `n934579_v65422_g1000001_m0.jpg` | `gross_c` 1,000,001 | **`WARN`** · ยอดรวม `$10,000.01` |
| TC-R3-1 | BR-R3 · FR-07 · TD-R3-1 | `n10000_v700_g10700_m0.jpg` | M = 0 | **`OK`** · M แสดง 0 · หัวใบ 4 ช่อง = `MOCK` |
| TC-R3-2 | BR-R3 · FR-07 · TD-R3-2 | `n10000_v700_g10700_m1.jpg` | M = 1 (`invoice_no` = null) | **`WARN`** · M แสดง 1 · `invoice_no` ไม่ใช่ `MOCK` |
| TC-R3-3 | BR-R3 · FR-07 · TD-R3-3 | `n10000_v700_g10700_m2.jpg` | M = 2 (`invoice_no` · `invoice_date` = null) | **`ALERT`** · M แสดง 2 |
| TC-R4-1 | BR-R4 · BR-G7 · TD-R4-1 | `n0_v0_g0_m0.jpg` | `gross_c` = null | **`INVALID`** · ยอดรวมแสดง `—` · D แสดง `—` |
| TC-R4-2 | BR-R4 · TD-R4-2 | `n1_v0_g1_m0.jpg` | `gross_c` = 1 (เท่ากับเส้น) | **`OK`** · ยอดรวม `$0.01` |
| TC-R4-3 | BR-R4 · TD-R4-3 | `n2_v0_g2_m0.jpg` | `gross_c` = 2 | **`OK`** · ยอดรวม `$0.02` |
| TC-PRI-1 | BR-G7 · BR-R2 · BR-R3 · TD-PRI-1 | `n934579_v65421_g1000000_m2.jpg` | R2 (WARN) + R3 M 2 (ALERT) | **`ALERT`** (G7: ALERT > WARN) |
| TC-PRI-2 | BR-G7 · BR-R4 · BR-R3 · TD-PRI-2 | `n10000_v700_g0_m2.jpg` | R4 (INVALID) + R3 M 2 (ALERT) | **`INVALID`** (G7: INVALID > ALERT) |
| TC-MOCK-1 | FR-17 · FR-08 · TD-MOCK-1 | `scan.jpg` (ภาพจริง ชื่อไม่ตรงรูปแบบ) | ค่าตั้งต้น `n10000_v700_g10700_m0` | **`OK`** · ยอดรวม `$107.00` · D 0 · M 0 |

---

## 4. Test Case เพิ่มเติม

### 4.1 กติกาเฉพาะโจทย์ · การแปลงคำตอบ (5 ข้อ)

| รหัส | อ้าง | ข้อมูล | ขั้นตอน | ผลที่คาด |
|---|---|---|---|---|
| TC-R1-5 | BR-R1 · TD-R1-5 | `n10000_v700_g10699_m0.jpg` (D = 1 ด้านขาด) | P0 → P1 `staff1` ปกติ 1 ใบ → P2 → อ่านแถว | `OK` · D แสดง 1 (เส้น D = 1 ด้านขาดยังไม่ ALERT) |
| TC-R3-4 | BR-R3 · TD-R3-4 · TD-R3-5 | `n10000_v700_g10700_m3.jpg` · `n10000_v700_g10700_m4.jpg` (ชุดเดียว 2 ใบ) | P0 → P1 ปกติ 2 ใบ → P2 → อ่าน 2 แถว | ทั้งคู่ `ALERT` · M แสดง 3 และ 4 · ใบ m4 หัวใบ 4 ช่องไม่ใช่ `MOCK` ทั้งหมด |
| TC-PRI-3 | BR-G7 · BR-R2 · BR-R3 · TD-PRI-3 | `n934579_v65421_g1000000_m1.jpg` | P0 → P1 ปกติ 1 ใบ → P2 → อ่านแถว | `WARN` (R2 WARN + R3 M 1 WARN → ไม่ยกเป็น ALERT) |
| TC-MOCK-2 | FR-17 · BR-G2 · TD-MOCK-2 · TD-MOCK-3 | `n10000_v700_g10702_m0_a.jpg` · `n10000_v700_g10700_m1.png` (PNG จริง) ชุดเดียว 2 ใบ | P0 → P1 ปกติ 2 ใบ → P2 → อ่าน 2 แถว | ส่วนต่อท้าย `_a` ไม่กระทบ → `ALERT` (D 2) · PNG รับได้และ → `WARN` (M 1) |
| TC-ANS-1 | FR-07 · FR-09 · FR-06 · FR-05 · TD-ANS-1 | `n10000_v700_g10702_m2.jpg` · `n10000_v700_g0_m0.jpg` ชุดเดียว 2 ใบ | P0 → P1 ปกติ 2 ใบ → P2 → อ่านทุกคอลัมน์และแอตทริบิวต์ของ 2 แถว → อ่านบรรทัดใหม่ใน `nginx_access.log` | ใบแรก: `invoice_no` · `invoice_date` ไม่ใช่ `MOCK` (null) · `seller` · `client` = `MOCK` · ยอด `$100.00` · `$7.00` · `$107.02` · `data-gross-c="10702"` · D 2 · M 2 · conf `90` · `ALERT` · ใบที่สอง: ยอดรวม `—` · `INVALID` · ทั้ง 2 แถว: `data-item` = ชื่อไฟล์ · `data-unit="U1"` · `data-urgent="false"` · `data-seq` เป็นเลข 1 และ 2 (ไม่ซ้ำ) · `data-attempts="1"` · `data-upstream` ลงท้าย `:8001` หรือ `:8002` · `data-request-id` 32 hex และพบใน `nginx_access.log` (status 200) |

### 4.2 กติกากลาง G1–G12 (39 ข้อ)

| รหัส | อ้าง | ข้อมูล | ขั้นตอน | ผลที่คาด |
|---|---|---|---|---|
| TC-G1-1 | BR-G1 · FR-02 · FR-04 · NFR-07 · TD-G1-1 | OKf `_01`…`_30` (30 ใบ) | P0 → P1 `staff1` ปกติ 30 ใบ (จับเวลาตั้งแต่กด `submit-send`) → P2 | 201 · ข้อความรับแล้ว 30 ใบ · **30 แถว `OK` ครบภายใน 60 วินาที** · `data-item` ไม่ซ้ำกัน |
| TC-G1-2 | BR-G1 · FR-03 · TD-G1-2 | OKf `_01`…`_31` (31 ใบ) | P0 → P1 ปกติ 31 ใบ → นับแถวใน `/results` และ `GET /api/items` | 400 · `submit-error` แสดง (ระบุเพดาน 30) · **0 แถว** (ไม่บันทึกใบใดในชุด) |
| TC-G1-3 | BR-G1 · FR-03 · TD-G1-3 · TD-G1-4 | (ก) ไม่เลือกไฟล์ · (ข) OKf 1 ใบ | P0 → P1 ล็อกอิน `staff1` → `/submit` กด `submit-send` โดยไม่เลือกไฟล์ → ตรวจ → P1 ส่ง 1 ใบ → P2 | (ก) ปฏิเสธ · `submit-error` แสดง · 0 แถว · (ข) 201 · 1 แถว `OK` (เส้นล่าง 0 → ปฏิเสธ · 1 → รับ) |
| TC-G1-4 | BR-G1 · FR-02 · FR-04 · TD-G1-1 · TD-G2-1 | OKf `_01`…`_29` (29 ใบ) · ชุดว่าง (0 ใบ) 1 ชุด | P0 → P1 `staff1` **ล็อกอินก่อน** แล้วส่งชุดว่าง 0 ใบทางหน้า `/submit` (และ `POST /api/batches` ไม่มี `files` ด้วยเซสชัน staff1) → ตรวจ 0 แถว → P1 ส่งปกติ 29 ใบ (แยกจาก TC-G1-1 ที่จับเวลา 30 ใบ) → P2 | ชุดว่าง: 400 · `submit-error` · ไม่บันทึก (0 แถว) · ชุด 29: **201 · ข้อความรับ 29 ใบ · ครบ 29 แถว `OK` · `data-item` ไม่ซ้ำ** (29 → รับ ที่เส้นใต้เพดาน 30) |
| TC-G2-1 | BR-G2 · TD-G2-1 · TD-G2-3 | `n10000_v700_g10700_m0_5mbm1.jpg` (**5,242,879** B) · `…_5mb.jpg` (**5,242,880** B) ชุดเดียว | P0 → P1 ปกติ 2 ใบ → P2 | 201 · 2 แถว `OK` (≤ 5 × 1024 × 1024 ไบต์รับ) |
| TC-G2-2 | BR-G2 · FR-03 · TD-G2-2 | `…_5mb1.jpg` (**5,242,881** B) + OKf 2 ใบ | P0 → P1 ปกติ 3 ใบ → นับแถว | 400 · `submit-error` ระบุไฟล์ `…_5mb1.jpg` ใหญ่เกิน 5 MB · **0 แถว** (ทั้งชุดถูกคืน รวม 2 ใบที่ถูกต้อง) |
| TC-G2-3 | BR-G2 · FR-03 · TD-G2-4 · TD-G2-5 | (ก) `invoice.pdf` + OKf 1 ใบ · (ข) `fake.jpg` (ข้อความ) + OKf 1 ใบ | P0 → P1 ชุด (ก) → ตรวจ → P1 ชุด (ข) → ตรวจ → นับแถว | ทั้ง 2 ชุด: 400 · `submit-error` ระบุไฟล์ที่ไม่ใช่ JPG/PNG · **0 แถว** (ตรวจ magic bytes ไม่ใช่แค่นามสกุล) |
| TC-G3-1 | BR-G3 · FR-02 · TD-G3-1 · TD-G3-2 | ด่วน 4 ใบ (OKf `_u01`…`_u04`) · ด่วน 5 ใบ (`_u05`…`_u09`) · ปกติ 1 ใบ (OKf `_n01`) | P0 → P1 ติ๊ก `submit-urgent` ส่ง 4 ใบ → P1 ติ๊กด่วนส่ง 5 ใบ → P1 ไม่ติ๊ก ส่ง 1 ใบ → P2 | 3 ชุดได้ 201 · 9 แถว `data-urgent="true"` · 1 แถว `data-urgent="false"` · ทุกแถว `OK` |
| TC-G3-2 | BR-G3 · FR-03 · TD-G3-3 | ด่วน 6 ใบ (OKf `_u01`…`_u06`) · ปกติ 6 ใบ | P0 → P1 ติ๊กด่วนส่ง 6 ใบ → นับแถว → P1 ไม่ติ๊ก ส่ง 6 ใบเดิม → P2 | ด่วน 6: 400 · `submit-error` "ชุดด่วนส่งได้ไม่เกิน 5 ใบ" · 0 แถว · ปกติ 6: 201 · 6 แถว `data-urgent="false"` (เพดาน 5 ใช้กับชุดด่วนเท่านั้น) |
| TC-G4-1 | BR-G4 · FR-05 · FR-04 · TD-G4-1 · V9 | ปกติ 10 (OKf `_n01`…`_n10`) → ด่วน 5 (OKf `_u01`…`_u05`) → ด่วน 5 (`_u06`…`_u10`) | P0 → P4 หยุด → P3 `staff1` ส่ง 3 ชุดตามลำดับ → เปิด `/results` ตรวจก่อนเปิด → P4 เปิด → P2 → เรียงแถวตาม `data-seq` | ก่อนเปิด: 20 แถว `QUEUED` · `data-seq` ว่าง · `data-attempts="0"` · หลังเปิด: seq **1–4 ด่วน · 5 ปกติ · 6–9 ด่วน · 10 ปกติ · 11–12 ด่วน · 13–20 ปกติ** · ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ · ด่วนทุกใบ seq < ปกติใบที่ 3 · ในกลุ่มเดียวกันเรียงตามเวลารับ (`_n01`→`_n10` · `_u01`→`_u10`) · seq 1–20 ไม่ซ้ำ ไม่ขาด |
| TC-G4-2 | BR-G4 · TD-G4-2 | ด่วน 5 + ด่วน 5 (ไม่มีปกติ) | P0 → P4 หยุด → P3 ส่ง 2 ชุดด่วน → P4 เปิด → P2 → เรียงตาม seq | seq 1–10 เป็นด่วนทั้งหมด (ไม่มีปกติรอ → ด่วนติดกันเกิน 4 ได้) · เรียง `_u01`→`_u10` |
| TC-G4-3 | BR-G4 · TD-G4-3 | ปกติ 2 → ด่วน 3 | P0 → P4 หยุด → P3 ส่งปกติ 2 แล้วด่วน 3 → P4 เปิด → P2 | seq 1–3 ด่วน (หยิบด่วนก่อนแม้ส่งทีหลัง · ด่วนติดกัน 3 → ถัดไปยังเป็นด่วนได้) · seq 4–5 ปกติ |
| TC-G5-1 | BR-G5 · FR-06 · FR-17 · TD-G5-1 · V10 | `n10000_v700_g10702_m0_fail2.jpg` · `poison_x.jpg` · `n10000_v700_g10700_m0.jpg` ชุดเดียว | P0 → จำขนาด `nginx_access.log` → P1 ปกติ 3 ใบ → P2 → รอเพิ่ม 5 วินาที → อ่านแถวและบรรทัดใหม่ในล็อก | `fail2` → `ALERT` `data-attempts="3"` · `poison` → `ERROR` `data-attempts="3"` · ใบปกติ → `OK` `data-attempts="1"` · `data-seq` เป็น 1–3 ไม่มีค่าเกิน 3 (ลองซ้ำไม่ได้ seq ใหม่) · ล็อกใหม่มี status 500 **5 บรรทัด** (poison 3 + fail2 2) และ 200 **2 บรรทัด** → ไม่มีครั้งที่ 4 · attempts ไม่เปลี่ยนหลังรอ 5 วินาที |
| TC-G5-2 | BR-G5 · FR-06 · US-07 | `poison_x.jpg` | P0 → P1 ส่ง `poison_x.jpg` → P2 (ได้ ERROR) → P1 ส่งไฟล์เดิมอีกครั้งเป็นชุดใหม่ → P2 | ชุดใหม่ได้ 201 (ส่งใหม่ได้) · มี 2 แถว `data-item="poison_x.jpg"` ต่าง `data-id` · แถวเดิมยัง `ERROR`/3 · แถวใหม่จบที่ `ERROR`/3 อิสระจากแถวเดิม |
| TC-G6-1 | BR-G6 · FR-03 · FR-13 · TD-G6-1 · TD-G6-3 | OKf ปกติ: 6 ชุด × 30 (P = 180) · + 19 · + 1 | P0 → P4 หยุด → P3 ส่ง 6 × 30 → P3 ส่ง 19 → `admin1` อ่าน `telemetry-pending` → P1 ทาง UI ส่ง 1 ใบ → อ่าน pending | +19 (P + n = 199) → 201 · pending **199** · +1 (P + n = 200) → 201 · pending **200** |
| TC-G6-2 | BR-G6 · FR-03 · TD-G6-2 · V11 | P = 200 (6 × 30 + 20) · OKf 1 ใบ | P0 → P4 หยุด → P3 ทำ P = 200 → P1 `staff1` ทาง UI ส่ง 1 ใบ → อ่าน response · นับแถว · อ่าน pending | `POST /api/batches` **429** · header **`Retry-After: 60`** · `submit-error` "รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที" · ไม่มีแถวใหม่ (ยัง 200 แถว) · pending ยัง 200 |
| TC-G6-3 | BR-G6 · BR-G3 · FR-13 · TD-G6-4 | P = 200 · ด่วน 5 ใบ · `staff2` ปกติ 1 ใบ | P0 → P4 หยุด → P3 ทำ P = 200 → P1 `staff1` ติ๊กด่วนส่ง 5 ใบ → `admin1` อ่าน pending → P3 `staff2` ส่งปกติ 1 ใบ | ด่วน 5 → 201 (ไม่ถูกปฏิเสธ) · pending ยัง **200** (ด่วนไม่นับ) · `staff2` (U2) → 429 (P นับทั้งระบบ ไม่แยกแผนก) |
| TC-G6-4 | BR-G6 · TD-G6-5 | P = 190 (6 × 30 + 10) แล้วส่ง +18 · +19 · +30 · จากนั้นทำ P = 200 แล้วส่ง +30 | P0 → P4 หยุด → P3 ทำ P = 190 → P3 ส่ง 18 · 19 · 30 (อ่าน status + `Retry-After` ทีละชุด) → P3 ส่ง 10 (P = 200) → P3 ส่ง 30 → P7 | (ส่วนเพิ่มเส้นขั้นละ 8 ตาม §3 โดยใช้ P = 200 ใหม่ทุกจุด · n ≤ 25: 207/208/209 → 60/60/120 · 215/216/217 → 120/120/180 · 223/224/225 → 180/180/240 คือ n = 7/8/9 · 15/16/17 · 23/24/25 เมื่อ P = 200 ส่งแล้วถูกปฏิเสธไม่เพิ่ม P) · 208 → 429 `Retry-After: 60` · 209 → 429 `120` · 220 → 429 `180` · ชุด 10 → 201 · 230 → 429 `240` · pending ไม่เปลี่ยนหลังชุดที่ถูกปฏิเสธ (190 → 190 → 190 → 200 → 200) |
| TC-G6-5 | BR-G6 · DESIGN §6.2 | P = 190 · 3 ชุด × 10 ส่งพร้อมกัน | P0 → P4 หยุด → P3 ทำ P = 190 → ส่ง 3 ชุด × 10 ด้วย `Promise.all` → อ่าน pending → P7 | status เรียงแล้ว = `[201, 429, 429]` · pending จบที่ **200 พอดี** (ไม่ทะลุเพดานเมื่อส่งพร้อมกัน) |
| TC-G7-1 | BR-G7 · BR-R1..R4 · FR-08 · TD-PRI-4 · TD-PRI-5 | ชุดผสม 6 ใบ: `n934579_v65421_g1000002_m0.jpg` · `n10000_v700_g10702_m1.jpg` · OKf · WARNf · ALERTf · INVf | P0 → P1 ปกติ 6 ใบ → P2 → อ่านทุกแถว | R1 + R2 → `ALERT` · R1 + R3 (M 1) → `ALERT` · OK · WARN · ALERT · INVALID ตามลำดับ (แต่ละใบคิดอิสระในชุดเดียวกัน · `INVALID` > `ALERT` > `WARN` > `OK`) |
| TC-G8-1 | BR-G8 · FR-10 · TD-G8-1 | OKf 1 ใบ · เหตุผล `blurry-09` (9) | P0 → P1 `staff1` ส่ง → P2 → P6 `reviewer1` แก้ OK → WARN เหตุผล 9 ตัว | `override-error` แสดง (อย่างน้อย 10 ตัวอักษร) · กล่องยังเปิด · แถวยัง `data-status="OK"` `data-original-status="OK"` |
| TC-G8-2 | BR-G8 · FR-10 · TD-G8-2 | OKf 1 ใบ · เหตุผล `blurry-010` (10) | P0 → P1 → P2 → จำค่าทุกคอลัมน์ของแถว → P6 แก้ OK → WARN (เก็บ response ของ `POST /api/items/:id/override`) | 200 · กล่องปิด · แถว `data-status="WARN"` · **`data-original-status="OK"`** · `data-gross-c` · ยอด · หัวใบ · conf ไม่เปลี่ยน · response มีสถานะเดิม (`OK`) · ผู้แก้ `reviewer1` · เวลาแก้ (ISO ห่างเวลาเครื่องทดสอบ ≤ 120 วินาที) · เหตุผล · **จากนั้นเปิดผลใหม่ด้วยเซสชัน `reviewer1` (context ใหม่ · reload `/results` และ `GET /api/items`) ตรวจว่าประวัติถูกเก็บ: สถานะเดิม `OK` · สถานะใหม่ `WARN` · ข้อมูลที่อ่านไม่เปลี่ยน · ผู้แก้ · เวลา · เหตุผลเท่าที่ UI/API เปิดเผย · ช่องที่ยืนยันไม่ได้ให้ระบุเป็นข้อจำกัดในรายงาน** |
| TC-G8-3 | BR-G8 · TD-G8-3 · TD-G8-4 · TD-G8-5 | OKf 4 ใบ · เหตุผล `blurry-0011` (11) · `ภาพเบลอมาก` (10 code point) · `ภาพเบลอมา` (9) · `"  abcdefghi  "` (9 หลังตัดช่องว่าง) | P0 → P1 ส่ง 4 ใบ → P2 → P6 แก้แถวละ 1 เหตุผล | 11 → รับ · ภาษาไทย 10 → รับ · ภาษาไทย 9 → `override-error` · 9 หลัง trim → `override-error` · แถวที่ถูกปฏิเสธยัง OK/OK |
| TC-G8-4 | BR-G8 · BR-G12 · FR-10 · TD-G8-6 | OKf 1 ใบ · `poison_x.jpg` 1 ใบ | P0 → P1 ส่ง 2 ใบ → P2 → `staff1` ดู `/results` → เรียก override API ด้วย `staff1` · `admin1` · ไม่มีเซสชัน → `reviewer1` ดูแถว ERROR และเปิดกล่องแก้ของแถว OK → เรียก override API กับแถว ERROR และส่ง `status:"ERROR"` กับแถว OK → P7 | `staff1` ไม่เห็น `override-open` · API: `staff1` **403** · `admin1` **403** · ไม่ล็อกอิน **401** · แถว ERROR ไม่มี `override-open` · API แก้แถว ERROR → 4xx และแถวยัง ERROR · `status:"ERROR"` → 4xx · `override-status` มีตัวเลือก OK · WARN · ALERT · INVALID เท่านั้น |
| TC-G9-1 | BR-G9 · FR-11 · TD-G9-1 | OKf × 4 · ALERTf × 1 · INVf × 3 · ERRf × 2 (ชุดเดียว 10 ใบ) | P0 → P3 `staff1` ส่ง → P5 | U1: `data-total="10"` · `n-ok` 4 · `n-warn` 0 · `n-alert` 1 · `n-invalid` 3 · `n-error` 2 · **`data-ok-rate="80.0"`** (4 ÷ 5 · ไม่นับ INVALID/ERROR) · `data-alert="none"` · U2: total 0 · `NA` · `none` |
| TC-G9-2 | BR-G9 · BR-G10 · TD-G9-2 | INVf × 2 | P0 → P3 ส่ง → P5 | U1: total 2 · `n-invalid` 2 · **`data-ok-rate="NA"`** (ตัวหาร 0) · `data-alert="none"` |
| TC-G9-3 | BR-G9 · BR-G10 · TD-G9-3 | OKf × 7 · WARNf × 9 | P0 → P3 ส่ง → P5 | U1: total 16 · **`43.8`** (43.75 ปัดครึ่งขึ้น) · `red` (ตรวจทั้งตัวเลขและสี) |
| TC-G9-4 | BR-G9 · BR-G10 · BR-G8 · TD-G9-4 · (ข้อมูลดัดแปลงแบบแก้ต่อเนื่อง 4/0/1 → 4/1/0 → 3/1/1 · **ไม่ใช่** TD-G9-6 ซึ่ง 4/0/1 → 3/0/2 ตรวจแยกใน TC-G9-6) | OKf × 4 · ALERTf × 1 | P0 → P3 ส่ง → P5 (80.0) → P6 แก้แถว ALERT → WARN (เหตุผล ≥ 10) → reload `/report` → P6 แก้แถว OK 1 แถว → ALERT → reload | หลังแก้ครั้งแรก: ok 4 · warn 1 · alert 0 · **80.0** · `none` (ใช้สถานะหลังแก้ ตัวหารเท่าเดิม) · หลังแก้ครั้งที่สอง: ok 3 · warn 1 · alert 1 · **60.0** · `red` |
| TC-G9-5 | BR-G9 · FR-11 · BR-G12 | `staff1` OKf × 1 · `staff2` WARNf × 1 | P0 → P1 `staff1` → P1 `staff2` → P5 → อ่านค่า `report-date` → เปลี่ยน `report-date` เป็นเมื่อวาน (Asia/Bangkok) → อ่านแถว | `report-date` ตั้งต้น = **วันนี้ตาม Asia/Bangkok** · มี 2 `report-row` แยก U1 / U2: U1 total 1 · `100.0` · `none` · U2 total 1 · warn 1 · `0.0` · `red` · วันเมื่อวาน: ทั้ง 2 แผนก total 0 · `NA` · `none` |
| TC-G9-6 | BR-G9 · BR-G10 · BR-G8 · TD-G9-6 · REQUIREMENTS บรรทัด 58 | (ก) OKf × 1 + WARNf × 15 (1/16) · (ข) OKf × 21 + WARNf × 5 (21/26) · (ค) เริ่มใหม่: OKf × 4 + ALERTf × 1 | P0 → P3 ส่ง (ก) → P5 → P0 → P3 ส่ง (ข) → P5 → P0 → P3 ส่ง (ค) → P5 (80.0) → P6 แก้ OKf 1 แถว → ALERT → reload `/report` | (ก) total 16 · **`6.3`** (6.25 ปัดครึ่งขึ้น · ปัดครึ่งไปเลขคู่จะได้ 6.2) · `red` · (ข) total 26 · **`80.8`** (21/26 = 80.77) · `none` · (ค) ok 3 · warn 0 · alert 2 · **`60.0`** · `red` (ตรวจทั้งจำนวนและสี) |
| TC-G10-1 | BR-G10 · BR-G9 · TD-G10-1 | OKf × 107 · WARNf × 27 (ชุด 30 · 30 · 30 · 30 · 14) | P0 → P3 ส่ง 5 ชุด → P5 | U1: total 134 · **`79.9`** (107/134 = 79.85 ปัดขึ้น) · **`red`** |
| TC-G10-2 | BR-G10 · TD-G10-2 | OKf × 4 · ALERTf × 1 | P0 → P3 ส่ง → P5 | U1: total 5 · **`80.0`** · **`none`** (เท่ากับเกณฑ์ไม่แดง) |
| TC-G10-3 | BR-G10 · TD-G10-3 | OKf × 109 · WARNf × 27 (30 · 30 · 30 · 30 · 16) | P0 → P3 ส่ง 5 ชุด → P5 | U1: total 136 · **`80.1`** · **`none`** |
| TC-G10-4 | BR-G10 · BR-G9 · BR-G8 · TD-G9-5 | ข้อมูลของ TC-G10-1 | P0 → P3 ส่ง 107 + 27 → P5 (79.9 red) → P6 แก้แถว WARN 1 แถว → OK → reload `/report` | ok 108 · warn 26 · **`80.6`** · **`none`** (แดงหายหลังแก้ผล) |
| TC-G11-1 | BR-G11 · FR-12 · TD-G11-1 · V13 | ข้อมูลของ TC-G9-1 | P0 → P3 ส่ง 10 ใบ → P5 → คลิก `report-export-csv` (`page.waitForEvent('download')`) → อ่านไฟล์ → เทียบกับ `report-row` | บรรทัดแรก `date,unit,total,ok,warn,alert,invalid,error,ok_rate` ตรงทุกตัว · 1 แถวต่อแผนก: `<วันนี้>,U1,10,4,0,1,3,2,80.0` · `<วันนี้>,U2,0,0,0,0,0,0,NA` · ตัวเลขทุกช่องตรงกับแอตทริบิวต์ของ `report-row` |
| TC-G12-1 | BR-G12 · FR-09 · TD-G12-1 · V14 | `staff1` OKf × 2 · `staff2` WARNf × 1 | P0 → P1 `staff1` ส่ง 2 → P1 `staff2` ส่ง 1 → P2 → `staff2` เปิด `/results` และ `GET /api/items` → `staff1` เปิด `/results` | `staff2` เห็น 1 แถว `data-unit="U2"` · ไม่มีแถว/ชื่อไฟล์ของ U1 ทั้งหน้าและ API · ไม่มี `override-open` · `staff1` เห็นเฉพาะ 2 แถว U1 |
| TC-G12-2 | BR-G12 · TD-G12-2 · TD-G12-3 | `admin1` · OKf 1 ใบ | P0 → login `admin1` → เปิด `/submit` · `/results` · `/report` → เปิด `/telemetry` → API `POST /api/batches` · `GET /api/report.csv` ด้วยเซสชัน admin → P7 | 3 หน้าแรกถูกพากลับ `/login` (หรือ 403) · `/telemetry` เปิดได้ เห็น `telemetry-pending` · `POST /api/batches` **403** และไม่มีแถวใหม่ · `report.csv` **403** |
| TC-G12-3 | BR-G12 · TD-G12-4 · TD-G12-5 | `staff1` | P0 → login `staff1` → เปิด `/telemetry` · `/report` → API `GET /api/report.csv` → P7 | ทั้ง 2 หน้าถูกพากลับ `/login` (หรือ 403) · ไม่เห็น `telemetry-pending` / `report-row` · `report.csv` **403** |
| TC-G12-4 | BR-G12 · FR-01 · TD-G12-6 | `staff1` OKf × 1 · `staff2` OKf × 1 · ผู้ไม่ล็อกอิน | P0 → P1 `staff1` · P1 `staff2` → P2 → `reviewer1` เปิด `/results` → context ใหม่ไม่มีคุกกี้เปิด `/submit` `/results` `/report` `/telemetry` และ `GET /api/items` | `reviewer1` เห็นแถว U1 และ U2 ทุกแถวมี `override-open` · **`reviewer1` ถูกปฏิเสธที่ `/submit` และ `/telemetry` (พากลับ `/login` หรือ 403) · `POST /api/batches` ด้วยเซสชัน reviewer1 → 403 และไม่มีใบใหม่ (`GET /api/items` เท่าเดิม)** · ผู้ไม่ล็อกอิน: ทุกหน้าถูกพาไป `/login` · API **401** |

### 4.3 ระบบ · telemetry · NGINX · mock · BUG_MODE (13 ข้อ)

| รหัส | อ้าง | ข้อมูล | ขั้นตอน | ผลที่คาด |
|---|---|---|---|---|
| TC-AUTH-1 | FR-01 · BR-G12 · TD-LOGIN-1 · V1 | `staff1` / `wrong-pass` · `nobody` / `Hw-test-pass` | เปิด `/login` → กรอกรหัสผิด → `login-submit` → ตรวจ → กรอกผู้ใช้ที่ไม่มี → ตรวจ | ทั้ง 2 กรณี: `login-error` แสดง · URL ยังเป็น `/login` · `POST /api/auth/login` **401** · ไม่มีคุกกี้เซสชัน (เปิด `/results` แล้วถูกพาไป `/login`) |
| TC-AUTH-2 | FR-01 · BR-G12 · V1 | 4 บัญชี · `Hw-test-pass` | สำหรับแต่ละบัญชี: login ทาง UI → เปิดหน้าหลักของบทบาท → logout (`POST /api/auth/logout` หรือปุ่มออกจากระบบ) → เปิดหน้าเดิมอีกครั้ง | login สำเร็จทั้ง 4 (URL ไม่ใช่ `/login`) · `staff1`/`staff2` เห็น `submit-files` · `reviewer1` เห็น `report-date` · `admin1` เห็น `telemetry-pending` · หลัง logout เปิดหน้าเดิมถูกพาไป `/login` |
| TC-SYS-1 | FR-15 · FR-16 · V1 | `X-Test-Key`: ไม่มี · `wrong` · `hw-test-key` | `GET /api/health` → **ก่อนทดสอบ key:** สร้างผลที่รายงานนับได้ (ส่ง OKf 2 ใบ → จบ → รายงาน U1 total 2) · P4 หยุด Dispatcher · ส่งใบค้าง `QUEUED` 1 ใบ → `POST /api/test/reset` ไม่มี key / key ผิด **และ** `POST /api/test/dispatcher` ไม่มี key / key ผิด (ทั้ง 2 endpoint) → ตรวจข้อมูลไม่เปลี่ยน (3 แถว · รายงาน · Dispatcher ยังหยุด) → reset ด้วย key ถูก → ตรวจ `/api/items` ว่าง · รายงาน total 0 · `staff1` ล็อกอินได้ → P1 `staff1` ส่ง OKf 1 ใบ → P2 (จบเอง = Dispatcher เปิดคืน) → P7 | health **200** `{"status":"ok"}` · reset/dispatcher ไม่มีหรือผิด key → **404** · key ถูก → 200 · ใบแรกหลัง reset ได้ `data-seq="1"` (seq กลับเป็น 0) · รายการ/รายงานถูกล้าง · Dispatcher เปิดคืน · กรณี `ENABLE_TEST_API=0` (404 เมื่อปิด API) **แยกไปสภาพแวดล้อมที่ไม่พึ่ง P0** (เริ่มระบบใหม่ด้วย env นั้น · ไม่นับใน EC-3) |
| TC-SYS-2 | FR-14 | หน้า `/login` · `/submit` (`staff1`) · `/results` · `/report` (`reviewer1`) · `/telemetry` (`admin1`) | P0 → เปิดทุกหน้าตามบทบาท → อ่านข้อความ `build-stamp` | ทุกหน้ามี `build-stamp` รูปแบบ `hw-41b-ra2vua · mock · <7 hex> · <YYYY-MM-DDTHH:MM:SSZ>` · เวลา UTC ห่างเวลาเครื่องทดสอบ ≤ 120 วินาที · ถ้าโฟลเดอร์ app เป็น git repo: 7 hex = `git rev-parse --short=7 HEAD` (EXPLORATION F4-10 พบ `0000000` ในโฟลเดอร์ที่ไม่ใช่ git repo → บันทึกเป็นข้อจำกัดของสภาพแวดล้อม) |
| TC-RES-1 | FR-09 | OKf 330 ใบ (11 ชุด × 30) · OKf `_live` 1 ใบ | P0 → P3 ส่ง 11 ชุด (ชุดถัดไปหลังชุดก่อนจบ) → `staff1` เปิด `/results` → นับแถว · ตรวจลำดับ → P4 หยุด → P3 ส่ง `_live` → (ไม่ reload) เห็น `QUEUED` → P4 เปิด → รอ ≤ 3 วินาทีโดยไม่ reload | **330 แถวในหน้าเดียว** ไม่มีตัวแบ่งหน้า · แถวใหม่อยู่บน (`data-id` เรียงมากไปน้อย · ชุดสุดท้ายอยู่บนสุด) · แถว `_live` อยู่บนสุดและเปลี่ยนจาก `QUEUED` เป็น `OK` เองภายใน 3 วินาที (รีเฟรชอัตโนมัติ · **3 วินาทีเป็นเวลารอของสคริปต์ = ข้อมูลวินิจฉัย ไม่ใช่ข้อกำหนดตายตัว**) |
| TC-TEL-1 | FR-13 · FR-18 · TD-LB-1 · V15 | OKf 30 ใบ | P0 → จำขนาดล็อก → P1 `staff1` ส่ง 30 → P2 → `admin1` เปิด `/telemetry` → อ่าน `upstream-row` · ข้อความทั้งหน้า · บรรทัดใหม่ในล็อก | 2 `upstream-row` (พอร์ต `:8001` และ `:8002`) · `data-count` > 0 ทั้งคู่ และรวม = 30 · ทั้งคู่ `data-state="up"` · `telemetry-pending` = 0 · หน้าไม่มีชื่อไฟล์ ยอดเงิน (`$`) หรือ `MOCK` · ล็อกใหม่มี upstream ลงท้าย `:8001` และ `:8002` · **ระหว่างประมวลผล (`MOCK_DELAY_MS=200`) poll `telemetry-pending` กับผลรวม `QUEUED`+`PROCESSING` ของ `GET /api/items` ด้วยการอ่านใกล้กัน อ่านซ้ำถ้าไม่ตรง (กันการเปลี่ยนสถานะระหว่างอ่าน) · ต้องเห็นอย่างน้อย 1 ครั้งที่มี `PROCESSING` > 0 และ pending ตรงผลรวม · ถ้าสังเกต `PROCESSING` ไม่ได้ (200 ms เร็วเกิน) ให้ระบุเป็นข้อจำกัดในรายงาน ไม่ผ่านโดยปริยาย** |
| TC-FO-1 | FR-18 · FR-13 · NFR-06 (จำลอง) · TD-FO-1 · V16 | OKf 20 ใบ | P0 → `COMPOSE stop mock-ai-1` → รอ 10 วินาที → P1 `staff1` ส่ง 20 → P2 → `admin1` เปิด `/telemetry` → (ทุกกรณี) P8: `COMPOSE start mock-ai-1` ใน `finally` + ยืนยันความพร้อม | 20 แถวได้สถานะสุดท้าย **ไม่มี `ERROR`** (ทั้งหมด `OK`) · `upstream-row` `:8002` เป็น `down` · `:8001` เป็น `up` · แถวที่ NGINX ย้ายตัวมี `data-upstream` รูปแบบ `"…:8002, …:8001"` (ถ้ามี) |
| TC-FO-2 | FR-18 · TD-FO-2 | OKf 5 ใบ (ช่วงล้ม · FO-2a) · **30 ใบใหม่** OKf 15 + 15 (ช่วงฟื้น · FO-2b) รวม 35 ใบ | P0 → `COMPOSE stop mock-ai-1` → รอ 10 วินาที → P3 ส่ง 5 ใบ → P2 → `COMPOSE start mock-ai-1` (ซ้ำใน `finally` P8 ถ้าล้มกลางทาง) → **รอ ≥ 35 วินาทีหลังคำขอที่ล้มครั้งสุดท้าย** (`fail_timeout=30s` · EXPLORATION F4-05) → เริ่มบันทึกภาพ → P1 ส่ง 15 → P1 ส่ง 15 (ภายใน 30 วินาที) → P2 → `admin1` เปิด `/telemetry` | 5 ใบแรกจบ `OK` ครบ (ยืนยันจำนวนก่อนรอ) · `:8002` กลับเป็น `up` · `data-count` ของ `:8002` เพิ่มขึ้น (> 0) · 30 แถวใหม่ `OK` (รวม 35 แถว · แยกชุดด้วย `data-id`) · GIF บันทึกเฉพาะช่วงหลังรอ (≤ 20 วินาที) |
| TC-NGX-1 | FR-18 · FR-05 · NFR-09 | `POST {NGINX_URL}/v1/chat/completions` · `X-Item-Filename: n10000_v700_g10700_m0.jpg` · body ตาม DESIGN §5.2 (`model:"trained"` · `stream:false`) | จำขนาดล็อก → ยิงไม่มี `Authorization` → `Bearer wrong` → `Bearer <AI_API_KEY>` → อ่านบรรทัดใหม่ในล็อก → P7 | ไม่มี key **401** · key ผิด **401** · key ถูก **200** พร้อม `X-Request-Id` 32 hex และ `X-Upstream` ลงท้าย `:8001`/`:8002` · ล็อกมีบรรทัดของ request id นั้น 1 บรรทัด แยกด้วยอักขระ pipe ได้ 9 ช่อง · ช่อง 3 = `X-Upstream` · ช่อง 6 = 200 · ช่องสุดท้าย = `hw-41b-ra2vua` (ตัวคั่นคืออักขระ pipe จริงของล็อก) |
| TC-MOCK-3 | FR-17 · FR-21 · FR-22 · FR-07 · TD-ANS-1 | ผ่าน NGINX + key: `GET /v1/models` · POST `model` = `trained` และ `base` · `X-Item-Filename: n10000_v700_g10700_m2.jpg` · `logprobs:true` `top_logprobs:1` · `…_fail2.jpg` ด้วย `X-Attempt` 1 · 2 · 3 · `poison_x.jpg` `X-Attempt` 3 | ยิงตามลำดับ → แปลง `choices[0].message.content` เป็น JSON → หาช่วง token ของค่า `gross` ใน `logprobs.content` → P7 | `/v1/models` มี `base` และ `trained` · ทั้ง 2 model ตอบ 200 · JSON มี 7 ช่องตามลำดับ `invoice_no` `invoice_date` `seller` `client` `net` `vat` `gross` · `invoice_no` `invoice_date` = null · `seller` `client` = `MOCK` · `net` `"$ 100,00"` · `vat` `"$ 7,00"` · `gross` `"$ 107,00"` · Σ logprob ของ token ค่า `gross` ≈ ln 0.905 (±0.001) → ⌊exp(Σ logprob) × 100⌋ = **90** (ตรวจ `conf_pct = 90` เป็นหลัก · Σ ≈ ln 0.905 เป็นค่าวินิจฉัย) · `fail2`: 500 · 500 · **200** · `poison` ครั้งที่ 3: **500** |
| TC-STREAM-1 (**ตรวจสัญญา stream บางส่วน** ด้วย `fetch` 4 × 3 รอบ · **ไม่ใช่** loadgen N = 4 นาน 20 วินาทีตาม TD-STREAM-1 · ถ้ามีเครื่องมือ loadgen ให้รันเพิ่มและตรวจตาม TD · FR-20..23 ที่เหลือตรวจใน M/C) | FR-17 · FR-18 · FR-23 · NFR-01/03 (จำลอง) · TD-STREAM-1 | `stream:true` · `stream_options:{include_usage:true}` · 4 คำขอพร้อมกัน × 3 รอบ (12 คำขอ) | จำขนาดล็อก → ยิงด้วย `fetch` แบบอ่านทีละ chunk จับ `t_first` (chunk แรกที่ `delta.content` ไม่ว่าง) และ `t_end` → อ่านล็อก → P7 | ทุกคำขอ 200 · `Content-Type: text/event-stream` · มี chunk เนื้อหา ≥ 2 · จบด้วย `data: [DONE]` · chunk สุดท้ายก่อน `[DONE]` มี `usage.completion_tokens` ≥ 2 · `t_first` < `t_end` (ทยอยส่ง ไม่ buffer) และ `t_first` ≤ 3,000 ms · `X-Request-Id` ทุกคำขอพบในล็อก · error 0/12 (< 1 %) |
| TC-CFG-1 (**ตรวจไฟล์ภายใน · แยกจากชุด black-box** · ใช้ผลลัพธ์ที่ส่งมอบตามเอกสารเมื่อมี · ไม่มี → บันทึกเป็นเหลือตรวจใน M/C ไม่ผ่านโดยปริยาย) | FR-20 · FR-21 · NFR-12 · NFR-09 | `ai/common/prompt.json` (ไฟล์ที่ `README.md` ของ app ระบุว่าเว็บและสคริปต์ AI ใช้ร่วมกัน) · `results/train/train-config.json` และ `results/train/prompt.md` (ถ้ามี) · `.gitignore` | อ่านไฟล์ด้วย Node `fs` → ตรวจค่า → P7 | `prompt.json` มีคีย์ `system` `user` `image_size` `max_tokens` `temperature` · `max_tokens` = **256** · `temperature` = **0** · `image_size` เป็นจำนวนเต็ม · ถ้ามี `train-config.json`: `image_size` เท่ากัน · ถ้ามี `prompt.md`: มีข้อความ system prompt เดียวกัน · `.gitignore` มี `.env` (key ไม่ติดไปกับโค้ด) |
| TC-BUG-1 | FR-19 · BR-R1..R4 · BR-G3..G6 · V17 | probe 1 ชุดต่อกติกา: R1 `g10701`→OK · `g10702`→ALERT · `g10698`→ALERT · R2 `g999999`→OK · `g1000000`→WARN · R3 `m1`→WARN · `m2`→ALERT · R4 `n0_v0_g0_m0`→INVALID · `n1_v0_g1_m0`→OK · G3 ด่วน 5 → 201 · 6 → 400 · G4 ข้อมูล TC-G4-1 · G5 `fail2` → ALERT/3 · `poison` → ERROR/3 · G6 P 199 + 1 → 201 · + 1 → 429 `Retry-After: 60` | P0 → รัน probe ทีละกติกา (P0 คั่นระหว่างกติกา · ใช้ P3/P4) → สรุปกติกาที่ไม่ผ่าน → P7 แสดงตาราง 8 กติกา | ใช้**ผลคาดเดิมของกติกา (ตามเอกสาร) ทั้งสองโหมด** · เก็บผลย่อยทุกจุดแม้บางข้อผิด (ไม่หยุดที่ข้อแรกที่ล้ม) · probe เพิ่ม: R2 `g1000001`→WARN · R4 `n2_v0_g2_m0`→OK · `BUG_MODE=0`: **0/8** กติกาไม่ผ่าน · `BUG_MODE=1` (D5): รายงาน**จำนวนกติกาที่ผิดจริงจาก 3 กติกาที่ฝังบั๊ก พร้อมรหัสกติกาและหลักฐาน** · กติกาเดียวผิดหลายจุดนับ **1 ครั้ง** · เทียบรายข้อกับรอบ `BUG_MODE=0` และรวมหลักฐานจาก TC ทั้งชุด · แยกปัญหาสคริปต์/ระบบทดสอบ (P0 ล้ม · timeout) ออกจากบั๊กจริง · **V17 = เป้าตรวจแยก ≥ 3/8** · ถ้าจับไม่ครบ 3 ให้รวมสาเหตุและเพิ่ม TC |

---

## 5. Traceability

### 5.1 FR → Test Case (23/23 ข้อมี TC)

| FR | เรื่อง | Test Case | ครอบคลุม |
|---|---|---|---|
| FR-01 | login · `login-error` · logout | TC-AUTH-1 · TC-AUTH-2 · TC-G12-4 | ✅ |
| FR-02 | ส่งหลายรูปเป็น 1 ชุด · `submit-urgent` | TC-G1-1 · TC-G1-4 · TC-G3-1 · TC-R1-1..TC-MOCK-1 (ทุก TC ที่ใช้ P1) | ✅ |
| FR-03 | ตรวจ G1 · G2 · G3 · G6 คืนทั้งชุด · `submit-error` · 429 | TC-G1-2 · TC-G1-3 · TC-G2-2 · TC-G2-3 · TC-G3-2 · TC-G6-1 · TC-G6-2 | ✅ |
| FR-04 | Outbox `QUEUED` พร้อมแผนก · urgent | TC-G4-1 · TC-G1-1 · TC-ANS-1 | ✅ |
| FR-05 | Dispatcher ตาม G4 · seq · เรียก NGINX พร้อม key | TC-G4-1 · TC-G4-2 · TC-G4-3 · TC-ANS-1 · TC-NGX-1 | ✅ |
| FR-06 | บันทึก raw · request id · upstream · attempts · ลองซ้ำ | TC-G5-1 · TC-G5-2 · TC-ANS-1 | ✅ |
| FR-07 | แปลง `raw.text` → `answer` · เซนต์ · `conf_pct` | TC-ANS-1 · TC-R3-1..3 · TC-R4-1 · TC-MOCK-3 | ✅ |
| FR-08 | rules engine R1–R4 + G7 | TC-R1-1..5 · TC-R2-1..3 · TC-R3-1..4 · TC-R4-1..3 · TC-PRI-1..3 · TC-G7-1 · TC-MOCK-1 | ✅ |
| FR-09 | `/results` ไม่แบ่งหน้า · ใหม่อยู่บน · แอตทริบิวต์ · คอลัมน์ | TC-RES-1 · TC-ANS-1 · TC-G12-1 | ✅ |
| FR-10 | แก้ผล · เก็บสถานะเดิม ผู้แก้ เวลา เหตุผล | TC-G8-1 · TC-G8-2 · TC-G8-3 · TC-G8-4 | ✅ |
| FR-11 | `/report` ต่อแผนก · วันนี้ Asia/Bangkok · สีแดง | TC-G9-1..6 · TC-G10-1..4 | ✅ |
| FR-12 | ดาวน์โหลด CSV | TC-G11-1 | ✅ |
| FR-13 | `/telemetry` pending · upstream-row · ไม่แสดงข้อมูลใบ | TC-TEL-1 · TC-G6-1 · TC-G6-3 · TC-FO-1 | ✅ |
| FR-14 | `build-stamp` ทุกหน้า | TC-SYS-2 | ✅ |
| FR-15 | `/api/health` | TC-SYS-1 | ✅ |
| FR-16 | API ทดสอบ + `X-Test-Key` · ไม่เช่นนั้น 404 | TC-SYS-1 (+ P0/P4 ในทุก TC) | ✅ |
| FR-17 | mock contract · ชื่อไฟล์ · `poison` · `fail2` · stream | TC-MOCK-1 · TC-MOCK-2 · TC-MOCK-3 · TC-STREAM-1 · TC-G5-1 | ✅ |
| FR-18 | NGINX key · `least_conn` · buffering off · Failover · header · ล็อก `hw` | TC-NGX-1 · TC-TEL-1 · TC-FO-1 · TC-FO-2 · TC-STREAM-1 | ✅ |
| FR-19 | `BUG_MODE=1` เปิดบั๊ก 3 กติกา | TC-BUG-1 | ✅ |
| FR-20 | สคริปต์เทรน · prompt/`image_size` ชุดเดียว | TC-CFG-1 (ส่วนที่ตรวจได้ในโหมดจำลอง · การเทรนจริงตรวจในระยะ M) | ✅ บางส่วน |
| FR-21 | vLLM `base` / `trained` ต่อ GPU | TC-MOCK-3 (contract `/v1/models` + 2 model ผ่าน NGINX) · TC-CFG-1 | ✅ บางส่วน |
| FR-22 | สคริปต์วัดผล · header / logprobs ที่ต้องบันทึก | TC-MOCK-3 · TC-NGX-1 (`X-Request-Id` · `X-Upstream` · logprobs ของ `gross`) | ✅ บางส่วน |
| FR-23 | loadgen stream · `t_first` · `include_usage` | TC-STREAM-1 | ✅ บางส่วน |

"บางส่วน" = FR-20..23 ทำงานจริงบน GPU เช่า (ระยะ M/C) · แผนนี้ตรวจ contract และค่าที่ใช้ร่วมกันซึ่งตรวจได้ในโหมดจำลอง

### 5.2 BR → Test Case (16/16 ข้อมี TC)

| BR | ค่าขอบที่ตรวจ | Test Case | ครอบคลุม |
|---|---|---|---|
| BR-G1 ขนาดชุด | 0 → ปฏิเสธ · 1 → รับ · 29 → รับ · 30 → รับ · 31 → ปฏิเสธ | TC-G1-1 · TC-G1-2 · TC-G1-3 · TC-G1-4 | ✅ |
| BR-G2 ขนาด/ชนิดรายการ | 5,242,879 · 5,242,880 → รับ · 5,242,881 → ปฏิเสธทั้งชุด · PDF · `fake.jpg` → ปฏิเสธ · PNG รับ | TC-G2-1 · TC-G2-2 · TC-G2-3 · TC-MOCK-2 | ✅ |
| BR-G3 งานด่วน | 4 · 5 → รับ · 6 → ปฏิเสธ · `data-urgent` | TC-G3-1 · TC-G3-2 · TC-G6-3 | ✅ |
| BR-G4 ลำดับ 4 : 1 | ติดกัน 3 → ด่วนต่อได้ · 4 → ต้องปกติ · ไม่มีปกติรอ → เกิน 4 ได้ | TC-G4-1 · TC-G4-2 · TC-G4-3 · TC-BUG-1 | ✅ |
| BR-G5 ลองซ้ำ 3 ครั้ง | ล้ม 2 → ครั้งที่ 3 สำเร็จ · ล้ม 3 → ERROR · ไม่มีครั้งที่ 4 · ส่งใหม่ได้ | TC-G5-1 · TC-G5-2 · TC-MOCK-3 · TC-BUG-1 | ✅ |
| BR-G6 เพดาน 429 | 199 · 200 → รับ · 201 → 429/60 · 208/209/220/230 → 60/120/180/240 · ด่วนไม่นับ · พร้อมกัน | TC-G6-1 · TC-G6-2 · TC-G6-3 · TC-G6-4 · TC-G6-5 · TC-BUG-1 | ✅ |
| BR-G7 ลำดับสถานะ | R2+R3(M2) → ALERT · R4+R3 → INVALID · R2+R3(M1) → WARN · R1+R2 · R1+R3 → ALERT | TC-PRI-1 · TC-PRI-2 · TC-PRI-3 · TC-G7-1 | ✅ |
| BR-G8 การแก้ผล | 9 → ปฏิเสธ · 10 → รับ · 11 → รับ · code point ไทย · trim · เฉพาะ reviewer · เก็บสถานะเดิม | TC-G8-1 · TC-G8-2 · TC-G8-3 · TC-G8-4 | ✅ |
| BR-G9 อัตราปกติ | 80.0 (ไม่นับ INVALID/ERROR) · NA · 43.8 ปัดครึ่งขึ้น · ใช้สถานะหลังแก้ · วันตาม Asia/Bangkok | TC-G9-1 · TC-G9-2 · TC-G9-3 · TC-G9-4 · TC-G9-5 · TC-G9-6 · TC-G10-4 | ✅ |
| BR-G10 สีแดง | 79.9 → แดง · 80.0 → ไม่แดง · 80.1 → ไม่แดง · NA → ไม่แดง · แดงหาย/เกิดหลังแก้ | TC-G10-1 · TC-G10-2 · TC-G10-3 · TC-G10-4 · TC-G9-2 · TC-G9-4 | ✅ |
| BR-G11 CSV | หัวคอลัมน์ตามลำดับ · 1 แถวต่อแผนก · ตรงกับ `report-row` | TC-G11-1 | ✅ |
| BR-G12 สิทธิ์ | staff เห็นเฉพาะแผนก · reviewer ทุกแผนก · admin เฉพาะ `/telemetry` · ไม่ล็อกอิน → `/login` / 401 | TC-G12-1 · TC-G12-2 · TC-G12-3 · TC-G12-4 · TC-G8-4 · TC-AUTH-1 · TC-AUTH-2 | ✅ |
| BR-R1 ยอดไม่ลงตัว | D 0 · 1 · 2 (ด้านเกิน) · D 1 · 2 (ด้านขาด) | TC-R1-1 · TC-R1-2 · TC-R1-3 · TC-R1-4 · TC-R1-5 · TC-G7-1 · TC-BUG-1 | ✅ |
| BR-R2 ยอดสูง | 999,999 → OK · 1,000,000 → WARN · 1,000,001 → WARN | TC-R2-1 · TC-R2-2 · TC-R2-3 · TC-BUG-1 | ✅ |
| BR-R3 หัวใบไม่ครบ | M 0 → OK · 1 → WARN · 2 · 3 · 4 → ALERT | TC-R3-1 · TC-R3-2 · TC-R3-3 · TC-R3-4 · TC-BUG-1 | ✅ |
| BR-R4 อ่านยอดรวมไม่ได้ | gross null → INVALID · 1 → OK · 2 → OK | TC-R4-1 · TC-R4-2 · TC-R4-3 · TC-PRI-2 · TC-BUG-1 | ✅ (0 / ติดลบ: unit test · §8) |

### 5.3 ตรวจรายการขั้นต่ำ

| รายการ | Test Case | ครบ |
|---|---|---|
| ไฟล์โจทย์หัวข้อ 9 (16 ข้อ) | TC-R1-1 · TC-R1-2 · TC-R1-3 · TC-R1-4 · TC-R2-1 · TC-R2-2 · TC-R2-3 · TC-R3-1 · TC-R3-2 · TC-R3-3 · TC-R4-1 · TC-R4-2 · TC-R4-3 · TC-PRI-1 · TC-PRI-2 · TC-MOCK-1 | 16/16 |
| กติกากลาง G1–G12 (39 ข้อ) | G1 ×4 · G2 ×3 · G3 ×2 · G4 ×3 · G5 ×2 · G6 ×5 · G7 ×1 (+ TC-PRI-1..3) · G8 ×4 · G9 ×6 · G10 ×4 · G11 ×1 · G12 ×4 | 12/12 กติกา |
| หมวด V ของผู้สอน | V1 → TC-SYS-1 · TC-AUTH-1/2 · TC-MOCK-1 · V2–V5 → TC-R1-1.. TC-R1-5 · TC-R2-* · TC-R3-* · TC-R4-* (`TC-R1-` ถึง `TC-R4-`) · V6 → TC-PRI-* · TC-G7-1 · V7 → TC-G1-* · TC-G2-* · V8 → TC-G3-* · V9 → TC-G4-1 · V10 → TC-G5-1 · V11 → TC-G6-2/3 · V12 → TC-G8-* · V13 → TC-G9-* · TC-G10-* · TC-G11-1 · V14 → TC-G12-* · TC-G8-4 · V15 → TC-TEL-1 · V16 → TC-FO-1 · V17 → TC-BUG-1 | 17/17 |

### 5.4 NFR (ไม่บังคับใน D2c · ระบุเพื่อความครบ)

| NFR | Test Case ในโหมดจำลอง | ส่วนที่เหลือ |
|---|---|---|
| NFR-07 ชุด 30 ใบ ≤ 60 วินาที | TC-G1-1 | — |
| NFR-09 API key / ความลับ | TC-NGX-1 · TC-CFG-1 | สแกน `git log --all -p` ในระยะ E |
| NFR-12 ค่าชุดเดียวกัน | TC-CFG-1 | ตรวจ `train-config.json` จริงในระยะ M |
| NFR-01 · 03 · 06 (แบบจำลอง) | TC-STREAM-1 · TC-FO-1 | วัดจริงบน GPU ระยะ C |
| NFR-02 · 04 · 05 · 08 · 10 · 11 · 13 | — | ระยะ M/C/E (ต้องใช้ GPU · ชุดวัดผลลับ · fresh clone) |

---

## 6. Entry · Exit Criteria

### 6.1 Entry (ก่อนเริ่มรัน D4)

- `GET /api/health` = 200 `{"status":"ok"}` · `.env` มี `BUG_MODE=0` · `ENABLE_TEST_API=1` · `MOCK_DELAY_MS=200`
- container `web` `db` `nginx` `mock-ai-0` `mock-ai-1` ทำงานครบ · fixtures ตาม §2.2 สร้างครบและขนาดไฟล์ตรง (ตรวจด้วย `fs.statSync`)
- Playwright ตั้ง `workers: 1` · ทุก TC เริ่มด้วย P0

### 6.2 Exit (ตัวเลขทุกข้อ · ต้องผ่านครบจึงปิด D4)

| รหัส | เงื่อนไข | เกณฑ์ |
|---|---|---|
| EC-1 | Test Case ขั้นต่ำของไฟล์โจทย์ (16 ข้อ) ผ่าน | **16/16 = 100 %** |
| EC-2 | Test Case กติกา (TC-R* · TC-PRI-* · TC-MOCK-1/2 · TC-G*) ผ่าน | **100 %** (59/59) |
| EC-3 | Test Case ทั้งหมดผ่าน (`BUG_MODE=0`) | **≥ 95 %** (≥ 70 จาก 73) |
| EC-4 | บั๊กรุนแรง Critical / High ที่ยังค้าง | **0 ข้อ** · Medium ค้าง ≤ 2 ข้อ (มีวิธีเลี่ยงบันทึกใน `TEST-REPORT.md`) |
| EC-5 | TC ที่ไม่ผ่านจริงถูกจำแนกสาเหตุเป็น เว็บผิด / แผนผิด / สคริปต์ผิด (3 หมวดตาม D4b) ด้วยหลักฐาน · ถ้าเงื่อนไขเริ่มรันไม่พร้อม (compose/พอร์ต/fixture) ให้บันทึกเป็น **เหตุขัดข้อง** แก้แล้วรันใหม่ ไม่นับเป็นผลไม่ผ่าน · สภาพแวดล้อมเก็บเป็นข้อมูลประกอบ | **100 %** ของข้อที่ไม่ผ่านจริง |
| EC-6 | Traceability: FR และ BR ที่มี TC ถูกรันจริงและมีผล | FR **23/23** · BR **16/16** |
| EC-7 | GIF ต่อ TC ใน `evidence/gif/TC-*.gif` (10 fps · กว้าง ≤ 960 px) | **73/73** · แต่ละไฟล์ **≤ 20 วินาที และ ≤ 3 MB** · ส่วน TC รวม **≤ 81 MB** (กัน 9 MB ให้ GIF ฉาก GPU 3 ฉาก → ยอดรวมทุกฉาก **≤ 90 MB**) · ชื่อ GIF ตรงรหัส TC ทุกข้อ · ภาพมีผลจริงรวมกรณี assertion ล้ม (P8) · ปิดบัง API key / คุกกี้ในภาพ |
| EC-8 | ความนิ่ง: รันทั้งชุด 2 รอบติดกัน ผลรายข้อตรงกัน | **≥ 97 %** (ต่างกันได้ ≤ 2 ข้อ · ข้อที่ต่างต้องจัดเป็น flaky และแก้สคริปต์) |
| EC-9 | เวลารันทั้งชุด (`workers: 1`) | **≤ 20 นาที** |

เป้าของระยะ D5 (ไม่ใช่เงื่อนไขปิด D4): รันชุดเดียวกันกับ `BUG_MODE=1` แล้ว TC-BUG-1 รายงานจำนวนกติกาที่ผิดจริงจาก 3 กติกา (D5a–b) พร้อมรหัสและหลักฐาน และเป้า V17 แยกต่างหากคือไม่ผ่าน **≥ 3 จาก 8** และทุกบั๊กที่จับได้ชี้ไปยัง TC ของกติกานั้นอย่างน้อย 1 ข้อ

---

## 7. ระดับความรุนแรงและการจัดสาเหตุ

| ระดับ | ความหมาย | ตัวอย่าง |
|---|---|---|
| Critical | ระบบใช้งานไม่ได้ หรือข้อมูลรั่ว/หาย | `/api/health` ไม่ตอบ · staff เห็นใบของแผนกอื่น · ชุดที่ถูกปฏิเสธถูกบันทึกบางส่วน |
| High | กติกา R1–R4 · G1–G12 ให้ผลผิดที่ค่าขอบ หรือสิทธิ์ผิด | `g10701` ได้ ALERT · ด่วน 6 ใบถูกรับ · `Retry-After` ผิดสูตร · เหตุผล 9 ตัวถูกรับ · 79.9 ไม่แดง |
| Medium | ฟังก์ชันรองผิดแต่มีทางเลี่ยง | `build-stamp` ขาดบางส่วน · upstream ฟื้นช้ากว่าที่ออกแบบ · ข้อความ error ไม่ตรงถ้อยคำ |
| Low | ความสวยงาม / ข้อความ | การจัดวาง · สะกด |

| สาเหตุ (ใช้ใน `TEST-REPORT.md`) | เมื่อ |
|---|---|
| เว็บผิด | ผลจริงขัดกับเอกสารใน `ref/` และทำซ้ำได้ |
| แผนผิด | ผลที่คาดในแผนนี้ไม่ตรงกับเอกสาร หรือไม่ได้คิดข้อจำกัดที่เอกสารระบุ (เช่น `fail_timeout`) |
| สคริปต์ผิด | selector / การรอ / fixture ผิด · แก้สคริปต์แล้วผ่าน |
| (ข้อมูลประกอบ · ไม่ใช่หมวดจำแนกผลไม่ผ่าน) สภาพแวดล้อม / เหตุขัดข้อง | เกิดจากเครื่อง/compose ไม่ใช่เว็บ (เช่น commit `0000000` นอก git repo) → บันทึกเหตุขัดข้อง แก้แล้วรันใหม่ · ถ้ายังไม่ผ่านจึงจัดเป็น 3 หมวดข้างบน |

---

## 8. ความเสี่ยงและข้อจำกัด

| เรื่อง | ผลกระทบ | การจัดการ |
|---|---|---|
| เส้นวัน G9 16:59:59 / 17:00:00 UTC | ไม่มี TC ระดับ E2E สำหรับเส้นนี้ | TC-G9-5 ตรวจวันตั้งต้น Asia/Bangkok และการแยกวัน · เส้นเวลาให้ตรวจด้วย unit test ของฝั่งรายงาน · ถ้ารันชุดในช่วง 23:59 ICT อาจเห็นผลข้ามวัน → ห้ามรัน TC-G9/G10/G11 ระหว่าง 23:58–00:01 ICT |
| G5 timeout 59 / 60 วินาที | ไม่มี TC | ต้องเปลี่ยน `MOCK_DELAY_MS` ทั้งระบบ (≥ 60,000) ซึ่งทำให้ TC อื่นใช้ไม่ได้และ GIF เกิน 20 วินาที → นอกขอบเขต |
| R4 gross = 0 / ติดลบ | ไม่มี TC ระดับ E2E | ชื่อไฟล์จำลองแทนค่าไม่ได้ (TEST-DATA TD-R4-4/5 เป็น unit test) |
| PNG จริงที่ตั้งนามสกุล `.jpg` | เว็บปฏิเสธ (EXPLORATION F1-13) ซึ่งเข้มกว่าที่เอกสารเขียน | ไม่เขียน TC ที่คาดว่ารับ · ไม่นับเป็นบั๊ก |
| `data-state="down"` ปลอมเมื่อโหลดต่ำ (F4-06) | TC ที่ตรวจ `up` อาจล้มเพราะแผน | ส่ง ≥ 2 ใบภายใน 30 วินาทีก่อนตรวจ (TC-TEL-1 · TC-FO-2) |
| Failover ฟื้นช้า (F4-05 · `fail_timeout=30s`) | TC-FO-2 ใช้เวลา ~60 วินาที | รอ ≥ 35 วินาทีก่อนบันทึกภาพ · GIF ครอบเฉพาะช่วงหลังรอ · ใส่ `COMPOSE start mock-ai-1` ใน `finally` ทุกครั้ง |
| สถานะร่วมทั้งระบบ (seq · P · upstream stats) | TC รบกวนกันถ้ารันขนาน | `workers: 1` · P0 ทุก TC · TC-G6-* และ TC-BUG-1 ต้องเปิด Dispatcher คืน (P0 ของ TC ถัดไปตั้งให้) |
| GIF รวม ≤ 90 MB | 73 ไฟล์ · ส่วน TC รวม ≤ 81 MB (เฉลี่ย ≤ 1.1 MB) + กัน 9 MB ให้ GIF ฉาก GPU 3 ฉาก → รวม ≤ 90 MB | ตั้ง 10 fps · กว้าง 960 px · ตัดช่วงเตรียมข้อมูลทาง API ออก บันทึกเฉพาะช่วง UI ที่ตรวจ · TC ที่เตรียมข้อมูลมาก (TC-G6-* · TC-G10-* · TC-RES-1) ให้บันทึกเฉพาะช่วงหลังเตรียมเสร็จ |
| `PROCESSING` ค้าง > 90 วินาทีตอนเริ่มใหม่ | ไม่มี TC | ต้อง restart web ระหว่างมีงาน · เสี่ยงกระทบ TC อื่น → นอกขอบเขต |

---

## 9. ลำดับการรันที่แนะนำ (สำหรับ D4/D5)

| กลุ่ม | TC | เวลาโดยประมาณ |
|---|---|---|
| 1 ระบบ | TC-SYS-1 · TC-SYS-2 · TC-AUTH-1 · TC-AUTH-2 | ~1 นาที |
| 2 สถานะ | 16 TC ขั้นต่ำ · TC-R1-5 · TC-R3-4 · TC-PRI-3 · TC-MOCK-2 · TC-ANS-1 · TC-G7-1 | ~3 นาที |
| 3 ส่งชุด | TC-G1-* · TC-G2-* · TC-G3-* | ~1.5 นาที |
| 4 คิว | TC-G4-* · TC-G5-* · TC-G6-* · TC-RES-1 | ~3 นาที |
| 5 แก้ผล/รายงาน/สิทธิ์ | TC-G8-* · TC-G9-* · TC-G10-* · TC-G11-1 · TC-G12-* | ~4 นาที |
| 6 infra | TC-TEL-1 · TC-NGX-1 · TC-MOCK-3 · TC-STREAM-1 · TC-CFG-1 · TC-FO-1 · TC-FO-2 | ~3 นาที |
| 7 สรุป | TC-BUG-1 | ~0.5 นาที |

ชื่อไฟล์ GIF: `evidence/gif/<รหัส TC>.gif` (เช่น `evidence/gif/TC-R1-3.gif`) · ชื่อ test ใน Playwright ขึ้นต้นด้วยรหัส TC เพื่อให้ `TEST-REPORT.md` จับคู่ผลรายข้อได้
