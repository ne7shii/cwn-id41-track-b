# Test Charters · InvoiceFlow (โจทย์ 3 · แทร็ก B · `hw-41b-ra2vua`)

ระยะ D1 · ทดสอบแบบ black-box จาก `ref/docs/REQUIREMENTS.md` · `DESIGN.md` · `TEST-DATA.md` · `USER-STORIES.md` เท่านั้น (ไม่เปิดซอร์สใน `web/` `mock-ai/` `nginx/`)

**สภาพแวดล้อมที่ใช้สำรวจ (ทุก Charter)**

| เรื่อง | ค่า |
|---|---|
| เปิดระบบ | `cp .env.example .env` (`BUG_MODE=0` · `MOCK_DELAY_MS=200`) → `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build` |
| URL เว็บ | `http://127.0.0.1:3432` (ลอง `http://host.docker.internal:3432` แล้วต่อไม่ได้ → ใช้ 127.0.0.1 ตามข้อกำหนดงาน) |
| NGINX จำลอง | `http://127.0.0.1:8080` (compose เปิดพอร์ตนี้ไว้ที่ loopback) |
| ล้างข้อมูล | `POST /api/test/reset` + `X-Test-Key: hw-test-key` · หยุด/เปิด Dispatcher ด้วย `POST /api/test/dispatcher {"paused":true|false}` |
| เครื่องมือ | `playwright-cli -s=<ชื่อ session>` (config `.playwright/cli.config.json` · headless) + `curl` สำหรับสร้างคิวจำนวนมาก/อ่าน header |
| ข้อมูลทดสอบ | ภาพ JPG 64 × 90 สีเดียว / PNG สร้างด้วย `ffmpeg -f lavfi -i color=…:s=64x90 -frames:v 1 <ชื่อ>.jpg` ตั้งชื่อตาม TEST-DATA §1 · ไฟล์ขนาดพอดีต่อ `0x00` หลัง `FF D9` จนได้ 5,242,879 / 5,242,880 / 5,242,881 ไบต์ · PDF จริง (`%PDF-1.4`) · `fake.jpg` (ข้อความ) |
| ผู้ใช้ | `staff1` (U1) · `staff2` (U2) · `reviewer1` · `admin1` · รหัสผ่าน `Hw-test-pass` (DESIGN §7.2) |

รูปแบบ Charter: **Explore** <พื้นที่> **With** <ทรัพยากร/ข้อมูล> **To discover** <ข้อมูลที่อยากรู้ / ความเสี่ยง>

---

## CH-1 · ส่งใบแจ้งหนี้และสถานะ R1–R4 / G7 (+ G1 · G2)

| ช่อง | ค่า |
|---|---|
| **Explore** | หน้า `/submit` → `/results` (การส่งหลายรูปเป็น 1 ชุด · การคิดสถานะของแต่ละใบ · คอลัมน์ M · D · ยอดเงิน · `conf_pct`) |
| **With** | `staff1` · ภาพจำลองชื่อ `n<net_c>_v<vat_c>_g<gross_c>_m<M>` ครบทุกแถวของ TEST-DATA §2 (TD-R1-1..5 · TD-R2-1..3 · TD-R3-1..5 · TD-R4-1..3 · TD-PRI-1..5 · TD-MOCK-1..3) · ชุด 0 / 30 / 31 ไฟล์ · ไฟล์ 5,242,879 / 5,242,880 / 5,242,881 ไบต์ · `invoice.pdf` · `fake.jpg` |
| **To discover** | สถานะที่ค่าขอบ D = 1 / 2 (ทั้งด้านเกินและด้านขาด) · `gross_c` = 999999 / 1000000 / 1000001 · `gross_c` null / 1 / 2 · M = 0..4 · ลำดับความสำคัญ G7 เมื่อหลายกติกาชนกัน · ชื่อไฟล์ไม่ตรงรูปแบบ / มีส่วนต่อท้าย / PNG · ชุดผิด G1/G2 ถูกคืนทั้งชุดและไม่มีแถวใหม่หรือไม่ · `data-status` = `data-original-status` หลังได้ผล · ชุด 30 ใบเสร็จใน 60 วินาที (NFR-07) |
| **เวลา** | กรอบเวลา 45 นาที · ใช้จริง ~15 นาที (10:38–10:53 ICT ช่วงแรก รวมเตรียมภาพ) |
| **ผู้ใช้** | `staff1` (ส่งงาน · ดูผล U1) |
| **ข้อมูล** | 23 ไฟล์ R1–R4/G7 ในชุดเดียว · `scan.jpg` · `n10000_v700_g10702_m0_a.jpg` · `n10000_v700_g10700_m1.png` · ชุด G1/G2 ตาม TD-G1-1..4 · TD-G2-1..5 |
| **ความเสี่ยงที่มุ่งหา** | off-by-one ที่ `D > 1` · `gross_c ≥ 1,000,000` · `M ≥ 2` · `gross ≤ 0` · G7 เลือกสถานะต่ำกว่าที่ควร · G2 ตรวจแค่นามสกุลไม่ตรวจ magic bytes · ชุดผิดบางส่วนถูกบันทึก |
| **session** | `playwright-cli -s=ch1-status` |

## CH-2 · ลำดับคิวงานด่วน และ Outbox / Dispatcher (G3 · G4 · G5 · G6)

| ช่อง | ค่า |
|---|---|
| **Explore** | การติ๊ก `submit-urgent` · การหยิบงานของ Dispatcher (`data-seq`) · การลองซ้ำ (`data-attempts`) · เพดานคิวปกติ 200 และ 429 |
| **With** | `staff1` (+ `staff2` สำหรับ P ทั้งระบบ) · `POST /api/test/dispatcher` หยุด/เปิด · ชุดด่วน 4 / 5 / 6 · ปกติ 10 + ด่วน 5 + 5 · `…_fail2.jpg` · `poison_x.jpg` · ชุดปกติ 30 × 6 + 19 / + 10 เพื่อทำ P = 180 / 190 / 199 / 200 |
| **To discover** | ชุดด่วน 6 ถูกปฏิเสธทั้งชุดหรือไม่ · ลำดับ 4 : 1 ตาม TD-G4-1..3 · ไม่มีปกติรอแล้วด่วนติดกันเกิน 4 ได้ · `fail2` สำเร็จครั้งที่ 3 · `poison` เป็น `ERROR` ที่ `data-attempts=3` และไม่มีครั้งที่ 4 · `seq` คงเดิมระหว่างลองซ้ำ · 429 ที่ P + n = 201 · สูตร `Retry-After` (208 → 60 · 209 → 120 · 220 → 180 · 230 → 240) · ชุดด่วนไม่ถูกนับ/ไม่ถูกปฏิเสธ · ชุดที่ส่งพร้อมกันไม่ทะลุเพดาน · `/results` รีเฟรชเองทุก 1 วินาที · ≥ 300 แถวไม่แบ่งหน้า ใหม่อยู่บน |
| **เวลา** | กรอบเวลา 45 นาที · ใช้จริง ~12 นาที |
| **ผู้ใช้** | `staff1` · `staff2` · (`admin1` อ่าน `telemetry-pending`) |
| **ข้อมูล** | TD-G3-1..3 · TD-G4-1..3 · TD-G5-1 · TD-G6-1..5 · ภาพปกติ `n10000_v700_g10700_m0_NN.jpg` |
| **ความเสี่ยงที่มุ่งหา** | นับ urgent streak ผิด (3/4/5) · ปกติค้าง (starvation) · ลองซ้ำครั้งที่ 4 · seq ใหม่เมื่อลองซ้ำ · สูตร ceil ผิด · ชุดด่วนโดน 429 · race ระหว่าง 2 ชุดพร้อมกัน |
| **session** | `playwright-cli -s=ch2-queue` |

## CH-3 · แก้ผล / สิทธิ์ / รายงาน (G8 · G9 · G10 · G11 · G12 · FR-01)

| ช่อง | ค่า |
|---|---|
| **Explore** | กล่องแก้ผล (`override-open` · `override-status` · `override-reason` · `override-submit` · `override-error`) · หน้า `/report` · `report-export-csv` · การกั้นสิทธิ์ทุกหน้าและ API · login/logout |
| **With** | `reviewer1` · `staff1` · `staff2` · `admin1` · ไม่ล็อกอิน · เหตุผล `blurry-09` (9) · `blurry-010` (10) · `blurry-0011` (11) · `ภาพเบลอมาก` (10 code point) · `ภาพเบลอมา` (9) · `"  abcdefghi  "` · ชุดรายงาน TD-G10-1..3 · TD-G9-1..6 · TD-G11-1 |
| **To discover** | ค่าขอบ 9/10 ตัวอักษรนับแบบ code point หลัง trim · สถานะเดิม (`data-original-status`) และค่าที่อ่านได้ไม่เปลี่ยนหลังแก้ · แถว `ERROR` แก้ไม่ได้ · รายงานใช้สถานะหลังแก้ · อัตรา 79.9 / 80.0 / 80.1 / 43.8 / NA และสีแดง · ไม่นับ INVALID/ERROR ในตัวหาร · CSV หัวคอลัมน์และ 1 แถวต่อแผนก (รวมแผนกที่ไม่มีงาน) · staff เห็นเฉพาะแผนกตัวเอง (ทั้งหน้าและ API) · admin เข้าได้แค่ `/telemetry` · API ไม่มีสิทธิ์ → 403 / ไม่ล็อกอิน → 401 |
| **เวลา** | กรอบเวลา 60 นาที · ใช้จริง ~15 นาที |
| **ผู้ใช้** | `reviewer1` · `staff1` · `staff2` · `admin1` · ผู้ไม่ล็อกอิน |
| **ข้อมูล** | TD-G8-1..6 · TD-G9-1..6 · TD-G10-1..3 · TD-G11-1 · TD-G12-1..6 · TD-LOGIN-1 |
| **ความเสี่ยงที่มุ่งหา** | นับความยาวเป็น byte / UTF-16 แทน code point · ไม่ trim · ปัดครึ่งผิด (79.85 → 79.8 / 80.0 แดง) · ใช้สถานะเดิมแทนสถานะหลังแก้ · ข้อมูลรั่วข้ามแผนกทาง API · บทบาทผิดเข้าหน้าอื่นได้ |
| **session** | `playwright-cli -s=ch3-review` · `playwright-cli -s=ch3-perm` |

## CH-4 · Telemetry / upstream 2 ตัว / Failover / Stream (FR-13 · FR-14 · FR-15 · FR-17 · FR-18)

| ช่อง | ค่า |
|---|---|
| **Explore** | หน้า `/telemetry` (`telemetry-pending` · `upstream-row` `data-state` `data-count`) · `nginx_access.log` / `nginx_error.log` · NGINX `:8080` ทั้งแบบ stream และไม่ stream · `build-stamp` · `/api/health` |
| **With** | `admin1` · ชุด 30 / 20 / 30 ใบ · `docker compose -p ifd … stop mock-ai-1` / `start mock-ai-1` · `curl` ยิง `/v1/chat/completions` ไม่มี key / key ผิด / key ถูก (`mock-key-not-secret` จาก `.env.example`) · `stream: true` + `include_usage` |
| **To discover** | กระจายงานทั้ง 2 upstream (TD-LB-1) · หยุด replica แล้วไม่มี `ERROR` และ `:8002` เป็น `down` (TD-FO-1) · กลับมา `up` เมื่อเปิดใหม่ (TD-FO-2) และใช้เวลานานเท่าไร · `X-Upstream` เมื่อ failover · หน้า telemetry ไม่แสดงข้อมูลใบแจ้งหนี้ · 401 เมื่อไม่มี key · stream ส่ง chunk ทันที (proxy_buffering off) และ chunk สุดท้ายมี `usage` · `request_id` ตรงกับ log · logprob ของ `gross` ให้ `conf_pct` 90 · `build-stamp` ครบ 4 ส่วนทุกหน้า |
| **เวลา** | กรอบเวลา 45 นาที · ใช้จริง ~10 นาที |
| **ผู้ใช้** | `admin1` (หน้าเว็บ) · `staff1` (ส่งงาน) · ผู้ทดสอบในฐานะ client ของ NGINX |
| **ข้อมูล** | TD-LB-1 · TD-FO-1 · TD-FO-2 · TD-STREAM-1 (ทำด้วย `curl -N` แทน loadgen) · TD-ANS-1 |
| **ความเสี่ยงที่มุ่งหา** | สถานะ upstream ไม่อัปเดต / ค้าง `down` · งานที่ตกไป replica ที่ตายกลายเป็น `ERROR` · NGINX buffer stream · key ไม่ถูกตรวจ · telemetry รั่วข้อมูลใบ |
| **session** | `playwright-cli -s=ch4-telemetry` |
