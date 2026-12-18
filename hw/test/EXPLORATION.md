# Exploration · InvoiceFlow (ระยะ D1 · โหมดจำลอง · `BUG_MODE=0`)

**วันที่สำรวจ:** 2026-12-18 10:38–10:53 ICT (03:38–03:53 UTC) · **Charter:** [CHARTERS.md](CHARTERS.md) · **หลักฐาน:** [`test/evidence/exploration/`](evidence/exploration/) · **คำสั่ง playwright-cli ทั้งหมดที่รันจริง:** [`evidence/exploration/cli-logs/`](evidence/exploration/cli-logs/) (1 ไฟล์ต่อ session)

วิธีอ่าน: ทุกข้อเขียน **ผลที่คาด** (อ้าง REQUIREMENTS = `REQ` · DESIGN = `DES` · TEST-DATA = `TD`) **ก่อน** ผลที่พบ แล้วบอกว่า **ตรง ✅ / ไม่ตรง ❌ / ข้อสังเกต ⚠️** (ตรงกับเอกสาร แต่มีผลต่อการเขียน Test Plan หรือเอกสารไม่ชัด)

## สรุป

| Charter | ข้อที่พบ | ✅ ตรง | ❌ ไม่ตรง | ⚠️ ข้อสังเกต |
|---|---|---|---|---|
| CH-1 ส่งใบและสถานะ R1–R4/G7 · G1 · G2 | 13 | 12 | 0 | 1 |
| CH-2 คิวด่วน · Outbox · Dispatcher G3–G6 | 12 | 12 | 0 | 0 |
| CH-3 แก้ผล · สิทธิ์ · รายงาน G8–G12 | 15 | 15 | 0 | 0 |
| CH-4 telemetry · upstream · failover · stream | 13 | 9 | 1 | 3 |
| **รวม** | **53** | **48** | **1** | **4** |

- ใน `BUG_MODE=0` เว็บตรงตามเอกสารเกือบทุกข้อ ทั้งค่าขอบของ R1–R4 · G1–G12 (23/23 ไฟล์ค่าขอบได้สถานะตามที่คาด)
- ❌ 1 ข้อ (F4-10): `build-stamp` แสดง commit เป็น `0000000` ไม่ใช่ git sha 7 ตัวจริง (โฟลเดอร์ app ไม่ใช่ git repo ในสภาพแวดล้อมนี้ จึงอาจเป็นผลจากสภาพแวดล้อม ไม่ใช่บั๊กของเว็บ)
- ⚠️ 4 ข้อที่ Test Plan (D2) และสคริปต์ (D4) ต้องรู้ ดู [§6 ข้อควรรู้สำหรับ D2/D4](#6-ข้อควรรู้สำหรับ-d2--d4)

---

## 0. การเตรียมและคำสั่งที่ใช้จริง

```bash
cp .env.example .env                       # BUG_MODE=0
docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build
curl -s http://host.docker.internal:3432/api/health   # ต่อไม่ได้ (000)
curl -s http://127.0.0.1:3432/api/health              # {"status":"ok"} 200 → ใช้ 127.0.0.1:3432 ตลอด
curl -s -X POST -H 'X-Test-Key: hw-test-key' http://127.0.0.1:3432/api/test/reset
# ภาพทดสอบ (ไม่มี Pillow ในเครื่อง ใช้ ffmpeg แทน) · ตั้งชื่อตาม TEST-DATA §1
ffmpeg -loglevel error -y -f lavfi -i color=c=0x305060:s=64x90 -frames:v 1 n10000_v700_g10702_m0.jpg
# ไฟล์ขนาดพอดี: คัดลอก JPG แล้วต่อ 0x00 ท้ายไฟล์ จนได้ 5242879 / 5242880 / 5242881 ไบต์
head -c $((5242880 - $(stat -c%s base.jpg))) /dev/zero >> n10000_v700_g10700_m0_5mb.jpg
```

คำสั่ง playwright-cli ตัวอย่าง (ครบทุกบรรทัดอยู่ใน `cli-logs/cmds-<session>.log`):

```bash
playwright-cli -s=ch1-status open --config=.playwright/cli.config.json http://127.0.0.1:3432/login
playwright-cli -s=ch1-status fill e13 staff1
playwright-cli -s=ch1-status fill e15 wrong-pass
playwright-cli -s=ch1-status click e16
playwright-cli -s=ch1-status eval "document.querySelector('[data-testid=login-error]')?.textContent"
playwright-cli -s=ch1-status screenshot --filename=test/evidence/exploration/ch1-01-login-error.png
playwright-cli -s=ch1-status click f1e18                 # submit-files → file chooser
playwright-cli -s=ch1-status upload .tmp-D01/img/n10000_v700_g10700_m0.jpg … (23 ไฟล์)
playwright-cli -s=ch1-status click f1e22                 # submit-send
playwright-cli -s=ch1-status goto http://127.0.0.1:3432/results
playwright-cli -s=ch1-status eval "JSON.stringify([...document.querySelectorAll('[data-testid=result-row]')].map(r=>({...r.dataset})))"
playwright-cli -s=ch1-status screenshot --full-page --filename=test/evidence/exploration/ch1-02-results-r1-r4.png
playwright-cli -s=ch1-status snapshot --filename=test/evidence/exploration/ch1-02-results-snapshot.yml
playwright-cli -s=ch2-queue check "getByTestId('submit-urgent')"
playwright-cli -s=ch3-review click "locator('[data-testid=result-row][data-item=\"n10000_v700_g10700_m0_01.jpg\"]').getByTestId('override-open')"
playwright-cli -s=ch3-review select "getByTestId('override-status')" WARN
playwright-cli -s=ch3-review fill "getByTestId('override-reason')" blurry-09
playwright-cli -s=ch3-review click "getByTestId('override-submit')"
playwright-cli -s=ch3-review click "getByTestId('report-export-csv')"   # ดาวน์โหลด report-2026-12-18.csv
playwright-cli -s=ch3-perm goto http://127.0.0.1:3432/telemetry          # staff1 → /login?denied=1
playwright-cli -s=ch4-telemetry reload
playwright-cli -s=ch4-telemetry eval "[...document.querySelectorAll('[data-testid=upstream-row]')].map(r=>r.dataset.upstream+'='+r.dataset.state+'/'+r.dataset.count).join(' ')"
```

API ที่ค้นพบจากการสังเกต network (ใช้ต่อใน D4 ได้): `POST /api/auth/login` JSON `{"username","password"}` → `{"ok":true,"user":{…},"redirect":"/submit"}` · `POST /api/auth/logout` · `POST /api/batches` multipart ช่อง `files` (หลายค่า) + `urgent=true` · `POST /api/items/:id/override` JSON `{"status","reason"}` · `GET /api/items` (และ `/api/results`) กรองตามแผนก · `GET /api/telemetry` · `GET /api/report.csv?date=YYYY-MM-DD`

---

## 1. CH-1 · ส่งใบแจ้งหนี้และสถานะ R1–R4 / G7 (+ G1 · G2)

session `ch1-status` · ผู้ใช้ `staff1` · reset ก่อนเริ่ม · ส่ง 23 ไฟล์ค่าขอบเป็นชุดปกติชุดเดียว (ไม่เกิน 30 ตาม G1)

| รหัส | ผลที่คาด (อ้างอิง) | ผลที่พบ | ตรง | หลักฐาน |
|---|---|---|---|---|
| F1-01 | รหัสผ่านผิดแสดง `login-error` และอยู่ที่ `/login` (REQ FR-01 · TD-LOGIN-1) | `login-error` = "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" · API `/api/auth/login` ตอบ 401 · URL ยังเป็น `/login` | ✅ | `ch1-01-login-error.png` |
| F1-02 | R1 เส้น D = 1: `g10700` (D 0) OK · `g10701` (D 1) OK · `g10702` (D 2) ALERT · ด้านขาด `g10699` (D 1) OK · `g10698` (D 2) ALERT (REQ BR-R1 · TD-R1-1..5) | OK · OK · ALERT · OK · ALERT · คอลัมน์ D = 0 · 1 · 2 · 1 · 2 | ✅ | `ch1-02-status-table.txt` · `ch1-02-results-r1-r4.png` |
| F1-03 | R2 `gross_c` 999999 → OK · 1000000 → WARN · 1000001 → WARN (REQ BR-R2 · TD-R2-1..3) | OK · WARN · WARN · ยอดแสดง `$9,999.99` · `$10,000.00` · `$10,000.01` | ✅ | `ch1-02-status-table.txt` |
| F1-04 | R3 M = 0 → OK · 1 → WARN · 2/3/4 → ALERT · ช่อง null เรียง `invoice_no` → `invoice_date` → `seller` → `client` (REQ BR-R3 · TD-R3-1..5 · DES §7.3) | OK · WARN · ALERT · ALERT · ALERT · คอลัมน์ M = 0..4 · ช่องหัวใบเป็น `null` จากซ้ายไปขวาตามลำดับที่ระบุ | ✅ | `ch1-02-results-r1-r4.png` |
| F1-05 | R4 `n0_v0_g0_m0` (gross null) → INVALID · `n1_v0_g1` → OK · `n2_v0_g2` → OK (REQ BR-R4 · TD-R4-1..3) | INVALID (ยอดรวมแสดง `—` · D `—`) · OK (`$0.01`) · OK (`$0.02`) | ✅ | `ch1-02-status-table.txt` |
| F1-06 | G7 สถานะสูงสุด: TD-PRI-1 ALERT · TD-PRI-2 INVALID · TD-PRI-3 WARN · TD-PRI-4 ALERT · TD-PRI-5 ALERT (REQ BR-G7 · TD §2) | ALERT · INVALID · WARN · ALERT · ALERT | ✅ | `ch1-02-status-table.txt` |
| F1-07 | ค่าตั้งต้น/ชื่อพิเศษ: `scan.jpg` → OK · `…g10702_m0_a.jpg` → ALERT · `…g10700_m1.png` → WARN (TD-MOCK-1..3) | OK · ALERT · WARN | ✅ | `ch1-02-status-table.txt` |
| F1-08 | ทุกแถว `data-status` = `data-original-status` · `conf_pct` = 90 · `data-attempts` = 1 · มี `data-upstream` และ `data-request-id` (TD §2 · TD-ANS-1 · DES §7.4) | ตรงทั้ง 23 แถว · `conf` 90% ทุกแถว (รวมแถวที่ gross เป็น null) · `data-request-id` 32 hex | ✅ | `ch1-02-results-snapshot.yml` |
| F1-09 | G1 ชุด 0 ไฟล์ → ปฏิเสธ ไม่มีแถวใหม่ (TD-G1-3) | UI: `submit-error` "กรุณาเลือกรูปอย่างน้อย 1 ใบ (ส่งได้ชุดละ 1–30 ใบ)" · API ตอบ 400 `rule:"G1"` เช่นกัน · จำนวนแถวไม่เปลี่ยน | ✅ | `ch1-03-g1-zero-files.png` |
| F1-10 | G1 ชุด 31 ไฟล์ → 400 · `submit-error` · ไม่มีแถวใหม่ (TD-G1-2) | `submit-error` "ส่งได้ชุดละไม่เกิน 30 ใบ (เลือกมา 31 ใบ)" · API 400 · แถวยังเป็น 23 | ✅ | `ch1-04-g1-31-files.png` |
| F1-11 | G1 ชุด 30 ไฟล์ → 201 · ได้ OK ครบภายใน 60 วินาที (TD-G1-1 · NFR-07) | 201 · ได้สถานะสุดท้ายครบ 30 แถวใน **1.4 วินาที** (วัดจาก POST ถึงแถวสุดท้าย) · กระจาย 15/15 ที่ 2 upstream | ✅ | `ch1-06-g1-30-files-done.png` |
| F1-12 | G2 5,242,879 และ 5,242,880 ไบต์ → รับ · 5,242,881 ในชุดกับไฟล์ปกติ 2 ไฟล์ → 400 ทั้งชุด · PDF + JPG → 400 · `fake.jpg` → 400 (REQ BR-G2 · TD-G2-1..5) | รับ (OK) · รับ (OK) · `submit-error` "ไฟล์ …_5mb1.jpg ใหญ่เกิน 5 MB (5,242,881 ไบต์ · รับได้ไม่เกิน 5,242,880 ไบต์)" · "ไฟล์ invoice.pdf ไม่ใช่รูป JPG หรือ PNG …" · "ไฟล์ fake.jpg ไม่ใช่รูป …" · ไม่มีแถวใหม่จากชุดที่ถูกปฏิเสธ (นับแถวก่อน/หลัง) · API ตอบ 400 `rule:"G2"` | ✅ | `ch1-05-g2-*.png` |
| F1-13 | G2 ตรวจ "magic bytes และนามสกุล" (REQ BR-G2 · DES §6.1) — เอกสารไม่ระบุกรณี PNG จริงแต่นามสกุล `.jpg` และนามสกุลตัวใหญ่ | `.JPG` (ตัวใหญ่) → รับ · `.jpeg` → รับ · ไฟล์ PNG จริงชื่อ `.jpg` → **ปฏิเสธ** 400 `bad_file_type` (เว็บตรวจว่านามสกุลตรงกับชนิดไฟล์จริง เข้มกว่าที่เอกสารเขียน) | ⚠️ | API (curl) — ดู §6 |

## 2. CH-2 · ลำดับคิวงานด่วน และ Outbox / Dispatcher (G3–G6)

session `ch2-queue` · ผู้ใช้ `staff1` · หยุด/เปิด Dispatcher ด้วย `/api/test/dispatcher`

| รหัส | ผลที่คาด (อ้างอิง) | ผลที่พบ | ตรง | หลักฐาน |
|---|---|---|---|---|
| F2-01 | ชุดด่วน 6 → 400 ทั้งชุด ข้อความ "ชุดด่วนส่งได้ไม่เกิน 5 ใบ" (REQ BR-G3 · DES §6.1 · TD-G3-3) | `submit-error` "ชุดด่วนส่งได้ไม่เกิน 5 ใบ" · ไม่มีแถว `urg6_*` | ✅ | `ch2-01-g3-urgent6-rejected.png` |
| F2-02 | ชุดด่วน 5 และ 4 → รับ · ทุกแถว `data-urgent="true"` (TD-G3-1 · TD-G3-2) | "รับแล้ว 5 ใบ" · "รับแล้ว 4 ใบ" · 9 แถว `data-urgent="true"` | ✅ | `cli-logs/cmds-ch2-queue.log` |
| F2-03 | หยุด Dispatcher แล้วส่งงาน → ทุกแถวค้าง `QUEUED` · `data-seq` ว่าง (DES §6.3 · FR-04) | 20 แถว `QUEUED` ทั้งหมด · seq ว่าง | ✅ | `ch2-02-g4-paused-queued.png` |
| F2-04 | TD-G4-1 ปกติ 10 → ด่วน 5 → ด่วน 5 → เปิด: seq 1–4 ด่วน · 5 ปกติ · 6–9 ด่วน · 10 ปกติ · 11–12 ด่วน · 13–20 ปกติ (REQ BR-G4 · DES §6.3) | `1U 2U 3U 4U 5N 6U 7U 8U 9U 10N 11U 12U 13N … 20N` ตรงทุกตำแหน่ง | ✅ | `ch2-03-g4-seq-after-resume.png` |
| F2-05 | TD-G4-2 ด่วน 5 + 5 ไม่มีปกติ → seq 1–10 ด่วนทั้งหมด (ด่วนติดกันเกิน 4 ได้) | seq 1–10 = U ทั้งหมด | ✅ | API + `/results` |
| F2-06 | TD-G4-3 ปกติ 2 → ด่วน 3 → seq 1–3 ด่วน · 4–5 ปกติ | `1U 2U 3U 4N 5N` | ✅ | API + `/results` |
| F2-07 | TD-G5-1 `…fail2` → ALERT `attempts=3` · `poison_x` → ERROR `attempts=3` · ใบปกติ → OK `attempts=1` · ไม่มีครั้งที่ 4 · seq คงเดิม (REQ BR-G5 · DES §6.4) | ALERT/3 (seq 1) · ERROR/3 (seq 2) · OK/1 (seq 3) · `nginx_access.log` มี 500 ของ poison 3 ครั้งและ fail2 2 ครั้ง แล้ว 200 · ช่วงห่างลองซ้ำ ~0.9 s และ ~1.4 s (สอดคล้อง backoff 0.5 s × attempt) | ✅ | `ch2-04-g5-retry.png` · `ch2-04-g5-retry-snapshot.yml` |
| F2-08 | TD-G6-1 P = 199 + ปกติ 1 → รับ (P = 200) · TD-G6-2 P = 200 + 1 → 429 `Retry-After: 60` · P ยังเป็น 200 (REQ BR-G6) | 201 · `telemetry-pending` 200 · จากนั้น 429 `retry-after: 60` · pending ยัง 200 | ✅ | API headers |
| F2-09 | `submit-error` เมื่อ 429: "รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที" (DES §6.2) | ข้อความตรงทุกตัวอักษร | ✅ | `ch2-05-g6-429-ui.png` |
| F2-10 | TD-G6-4 P = 200 + ชุดด่วน 5 → รับ · `telemetry-pending` = 200 · TD-G6-3 P = 180 + 19 → รับ · TD-G6-5 P = 190 + 30 → 429 `Retry-After: 180` · สูตร 208 → 60 · 209 → 120 · 230 → 240 (REQ BR-G6) | 201 · pending 200 · 201 · 429/180 · P=190+18 → 429/60 · P=190+19 → 429/120 · P=200+30 → 429/240 · `staff2` (U2) ส่งตอน P=200 ก็ได้ 429 (P นับทั้งระบบ) | ✅ | API headers |
| F2-11 | ชุดที่ส่งพร้อมกันไม่ผ่านการตรวจพร้อมกันจนเกินเพดาน (DES §6.2 advisory lock) | P = 190 ส่ง 3 ชุด × 10 พร้อมกัน → `201 429 429` · pending จบที่ 200 พอดี | ✅ | API |
| F2-12 | `/results` รีเฟรชเองทุก 1 วินาที · ไม่แบ่งหน้า ≥ 300 แถว · ใหม่อยู่บน (REQ FR-09 · DES §7.4) | หยุด → `QUEUED` ×2 · เปิด Dispatcher โดยไม่ reload 2.5 s → WARN/ALERT ขึ้นเอง · 330 แถวในหน้าเดียว ไม่มีตัวแบ่งหน้า · `data-id` เรียงจากมากไปน้อย | ✅ | `ch2-06-autorefresh-before.png` · `ch2-07-autorefresh-after.png` · `ch2-08-results-330-rows.png` |

## 3. CH-3 · แก้ผล / สิทธิ์ / รายงาน (G8–G12)

session `ch3-review` (`reviewer1`) และ `ch3-perm` (สลับบทบาท) · reset ก่อนแต่ละกรณีรายงาน และรอให้ไม่มีแถว `QUEUED/PROCESSING` ก่อนอ่านรายงาน

| รหัส | ผลที่คาด (อ้างอิง) | ผลที่พบ | ตรง | หลักฐาน |
|---|---|---|---|---|
| F3-01 | `reviewer1` เห็นทั้ง U1 และ U2 · มี `override-open` (TD-G12-6) | เห็น U1 ×5 และ U2 ×1 · ทุกแถวสถานะสุดท้ายมี `override-open` | ✅ | `ch3-01-reviewer-results.png` |
| F3-02 | เหตุผล 9 ตัวอักษร `blurry-09` → ปฏิเสธ `override-error` (TD-G8-1 · REQ BR-G8) | `override-error` "เหตุผลต้องมีอย่างน้อย 10 ตัวอักษร" · กล่องยังเปิด · แถวยัง OK/OK · API ตอบ 400 `reason_too_short` | ✅ | `ch3-02-g8-reason9-rejected.png` |
| F3-03 | `"  abcdefghi  "` (9 หลัง trim) → ปฏิเสธ (TD-G8-5) | ปฏิเสธ ข้อความเดียวกัน · ตัวนับใต้ช่องเขียน "(ไม่นับช่องว่างหัวท้าย)" | ✅ | `cli-logs/cmds-ch3-review.log` |
| F3-04 | `blurry-010` (10) → รับ · `data-status="WARN"` · `data-original-status="OK"` · ค่าที่อ่านได้ไม่เปลี่ยน (TD-G8-2 · REQ FR-10) | กล่องปิด · แถวเป็น WARN/OK · `data-gross-c` ยัง 10700 · ยอด/หัวใบเหมือนเดิม | ✅ | `ch3-03-g8-reason10-accepted.png` |
| F3-05 | `blurry-0011` (11) → รับ · `ภาพเบลอมาก` (10 code point) → รับ · `ภาพเบลอมา` (9) → ปฏิเสธ (TD-G8-3 · TD-G8-4) | 200 · 200 · 400 · คำตอบ API มี `old_status` · `new_status` · `original_status` · `reason` · `by:"reviewer1"` · `at` | ✅ | API |
| F3-06 | `staff1` เรียก override API ตรง → 403 (TD-G8-6) · admin → 403 · ไม่ล็อกอิน → 401 (DES §7.4) | 403 `forbidden` · 403 · 401 `unauthorized` | ✅ | API |
| F3-07 | แถว `ERROR` ไม่มี `override-open` และแก้ไม่ได้ · สถานะใหม่เลือกได้เฉพาะ OK/WARN/ALERT/INVALID (DES §4 · §7.4) | แถว ERROR ไม่มีปุ่ม · API แก้แถว ERROR → 409 `not_final` · ส่ง `status:"ERROR"` → 400 `bad_status` · dropdown มี 4 ค่า | ✅ | `cli-logs/cmds-ch3-review.log` · API |
| F3-08 | รายงานใช้สถานะหลังแก้ (REQ BR-G9) | หลังแก้ 3 แถว U1 = OK1 · WARN2 · ALERT2 → `data-ok-rate` 20.0 · `red` | ✅ | `ch3-04-report-after-overrides.png` |
| F3-09 | TD-G10-1 107 OK + 27 WARN → 79.9 · `red` · TD-G10-2 4 OK + 1 ALERT → 80.0 · `none` · TD-G10-3 109 + 27 → 80.1 · `none` (REQ BR-G10) | 79.9/red (total 134) · 80.0/none · 80.1/none (total 136) | ✅ | API `/report` |
| F3-10 | TD-G9-3 7 OK + 9 WARN → 43.8 · red · TD-G9-2 INVALID ×2 → `NA` · none (REQ BR-G9) | 43.8/red · NA/none (total 2) | ✅ | API `/report` |
| F3-11 | TD-G9-1 4·0·1·3·2 → 80.0 · total 10 (ไม่นับ INVALID/ERROR ในตัวหาร) | `data-total=10` · ok 4 · alert 1 · invalid 3 · error 2 · 80.0 · none | ✅ | `ch3-05-report-td-g9-1.png` |
| F3-12 | TD-G9-4 แก้ ALERT → WARN → 80.0 · TD-G9-5 แก้ WARN → OK 1 แถว (จาก G10-1) → 80.6 แดงหาย · TD-G9-6 แก้ OK → ALERT → 60.0 แดง | 80.0/none (4·1·0) · 80.6/none (108·26) · 60.0/red (3·0·2) | ✅ | API `/report` |
| F3-13 | TD-G11-1 CSV หัว `date,unit,total,ok,warn,alert,invalid,error,ok_rate` · `<วันนี้>,U1,10,4,0,1,3,2,80.0` · `<วันนี้>,U2,0,0,0,0,0,0,NA` (REQ BR-G11 · FR-12) | ปุ่ม `report-export-csv` ดาวน์โหลด `report-2026-12-18.csv` เนื้อหาตรงทุกบรรทัด · `Content-Type: text/csv` · เปลี่ยน `report-date` เป็น 2026-12-17 → U1/U2 total 0 · NA · `report-date` เริ่มต้น = 2026-12-18 (วันนี้ ICT) | ✅ | `ch3-06-report-download.csv` |
| F3-14 | G12: staff1 เปิด `/telemetry` และ `/report` → redirect/403 · admin1 เปิด `/submit` `/results` `/report` → redirect · `POST /api/batches` → 403 · ไม่ล็อกอิน → `/login` (TD-G12-2..5 · DES §7.4) | staff1 → `/login?denied=1` ทั้ง 2 หน้า · admin1 → `/login?denied=1` ทั้ง 3 หน้า · API batches 403 · `report.csv` 403 · ไม่ล็อกอิน → `/login?next=%2F…` · admin1 เข้าได้เฉพาะ `/telemetry` | ✅ | `ch3-07-g12-staff1-report.png` |
| F3-15 | TD-G12-1 staff2 ไม่เห็นแถวของ U1 (ทั้งหน้าและ API) | หน้า `/results` ของ staff2: 0 แถว ขณะ U1 มี 10 · หลัง staff2 ส่ง 1 ใบ เห็นเฉพาะ U2 · `GET /api/items` ของ staff2 คืนเฉพาะ U2 · staff1 ไม่เห็น U2 | ✅ | `ch3-08-g12-staff2-results.png` |

## 4. CH-4 · Telemetry / upstream 2 ตัว / Failover / Stream

session `ch4-telemetry` (`admin1`) · NGINX จำลองที่ `http://127.0.0.1:8080` · log ที่ `logs/nginx_access.log` / `logs/nginx_error.log`

| รหัส | ผลที่คาด (อ้างอิง) | ผลที่พบ | ตรง | หลักฐาน |
|---|---|---|---|---|
| F4-01 | หลัง reset ไม่มีสถิติ upstream · pending 0 (DES §7.3 reset ล้าง `upstream_stats`) | `telemetry-pending` 0 · ไม่มี `upstream-row` | ✅ | `cli-logs/cmds-ch4-telemetry.log` |
| F4-02 | TD-LB-1 ส่ง 30 ใบ → `upstream-row` 2 แถว `data-count` > 0 ทั้งคู่ · log มี `:8001` และ `:8002` | 2 แถว `up` · count 15 / 15 · access log 15 × `…:8001` 200 และ 15 × `…:8002` 200 | ✅ | `ch4-01-telemetry-lb-30.png` |
| F4-03 | TD-FO-1 `stop mock-ai-1` → รอ 10 s → ส่ง 20 ใบ → ไม่มี ERROR · `:8002` เป็น `down` (REQ FR-18 · NFR-06 · DES §6.5) | 20 แถว OK ทั้งหมด (`attempts=1`) · `:8002` `down` (`last_result=fail`) · `:8001` `up` 35 | ✅ | `ch4-02-failover-8002-down.png` |
| F4-04 | เมื่อ NGINX ต่อ replica ไม่ได้ `X-Upstream` เป็น `<ตัวที่ล้ม>, <ตัวที่ตอบ>` (DES §5.3 · §6.5) | 4 แถวมี `data-upstream="172.18.0.3:8002, 172.18.0.4:8001"` · access log `upstream_response_time` = `2.000, 0.206` (connect timeout 2 s แล้วไปอีกตัว) | ✅ | `ch4-07-nginx-access-failover.txt` · `ch4-06-nginx-error-failover.txt` |
| F4-05 | TD-FO-2 `start mock-ai-1` → ส่ง 30 ใบ → `:8002` กลับเป็น `up` | ส่งทันทีหลัง start (t+6 s และ t+16 s) งานทั้ง 30 ไปที่ `:8001` อย่างเดียว · `:8002` ยัง `down` · ที่ t+25 s (≈ 30 s หลังความล้มเหลวครั้งสุดท้าย = `fail_timeout=30s`) `:8002` ได้ 12 ใบ และกลับเป็น `up` | ⚠️ | `ch4-03-failover-recovery.png` — ดู §6 |
| F4-06 | `data-state="down"` เมื่อ `last_ok_at` เก่ากว่า 30 s และมี upstream อื่นตอบใน 30 s ล่าสุด (DES §6.5) | รอ 32 s แล้วส่ง 1 ใบ (ไปที่ `:8001`) → `:8002` แสดง `down` ทั้งที่ replica ปกติ (`last_result=ok`) | ⚠️ | `ch4-04-idle-replica-down.png` — ตรงตามสูตรใน DESIGN แต่ทำให้ "down" ปลอมเมื่อโหลดต่ำ |
| F4-07 | `telemetry-pending` = P ของ G6 · ไม่แสดงข้อมูลใบแจ้งหนี้ (REQ FR-13) | ค่า 199 / 200 ตรงกับ P · ชุดด่วนไม่เพิ่มค่า · หน้า/`/api/telemetry` มีแค่ pending และ upstream (ไม่มีชื่อไฟล์ ยอด หัวใบ) | ✅ | `ch4-02-failover-8002-down.png` |
| F4-08 | NGINX ไม่มี/ผิด `Authorization` → 401 (REQ FR-18 · NFR-09 · DES §5.5) | ไม่มี key → 401 · `Bearer wrong` → 401 · key ถูก → 200 พร้อม `X-Request-Id` (32 hex) และ `X-Upstream` | ✅ | curl |
| F4-09 | TD-STREAM-1 stream ผ่าน NGINX: SSE `data: {...}` → `data: [DONE]` · chunk สุดท้ายมี `usage` · `completion_tokens` ≥ 2 · `request_id` อยู่ใน access log · chunk มาทันที (proxy_buffering off) (REQ FR-17 · DES §5.6 · §7.3) | 24 chunk + `[DONE]` · chunk แรกที่ 249 ms (≈ `MOCK_DELAY_MS` 200) แล้วทยอยมาทุก ~3 ms ถึง 309 ms · `usage.completion_tokens` 22 · `Content-Type: text/event-stream` · `X-Request-Id` พบใน log 1 บรรทัด | ✅ | `ch4-05-stream-sample.txt` |
| F4-10 | `build-stamp` ทุกหน้า = `hw-41b-ra2vua · mock · <git sha 7 ตัว> · <UTC>` (REQ FR-14 · DES §7.4) | ทุกหน้า (`/login` `/submit` `/results` `/report` `/telemetry`) แสดง `hw-41b-ra2vua · mock · 0000000 · 2026-12-18T03:50:25Z` · ส่วน commit เป็น `0000000` ไม่ใช่ sha จริง | ❌ | `ch3-05-report-td-g9-1.png` (ท้ายหน้า) — น่าจะเพราะโฟลเดอร์นี้ไม่ใช่ git repo ต้องตรวจซ้ำใน repo จริง |
| F4-11 | `GET /api/health` → 200 `{"status":"ok"}` (REQ FR-15) | 200 `{"status":"ok"}` | ✅ | curl |
| F4-12 | API ทดสอบไม่มี/ผิด `X-Test-Key` → 404 (REQ FR-16) | reset ไม่มี key → 404 · key ผิด → 404 · dispatcher key ผิด → 404 | ✅ | curl |
| F4-13 | mock: `fail2` 500 ที่ `X-Attempt` 1–2 แล้ว 200 · logprob ของค่า `gross` รวม ln(0.905) → `conf_pct` 90 · token อื่น −0.01 · `GET /v1/models` มี `base` และ `trained` (DES §7.3 · TD-ANS-1) | 500 · 500 · 200 · token `"$ 107,00"` logprob −0.0998 (= ln 0.905) → ⌊90.5⌋ = 90 · token อื่น −0.01 · models = `base`, `trained` | ✅ | curl |

---

## 5. สิ่งที่ยังไม่ได้สำรวจ (ส่งต่อ D2)

| เรื่อง | เหตุผล |
|---|---|
| G9 เส้นวัน 16:59:59 / 17:00:00 UTC | ควบคุมเวลาที่รับงานจากภายนอกไม่ได้ (black-box) · ต้องใช้วิธีอื่นใน D2 (เช่นรันใกล้เวลานั้น หรือระบุว่าเป็นข้อจำกัด) |
| G5 timeout 59 / 60 วินาที | mock ไม่มีโหมดหน่วงต่อไฟล์ · ต้องปรับ `MOCK_DELAY_MS` ทั้งระบบ |
| R4 gross = 0 / ติดลบ | TEST-DATA กำหนดเป็น unit test (ชื่อไฟล์จำลองแทนค่าไม่ได้) |
| `PROCESSING` ค้าง > 90 s ตอนเริ่มใหม่ | ต้อง restart web ระหว่างมีงานค้าง — เสี่ยงกระทบงานอื่น ไม่ได้ทำในรอบสำรวจ |

## 6. ข้อควรรู้สำหรับ D2 / D4

1. **URL:** `host.docker.internal:3432` ต่อไม่ได้จากเครื่องนี้ ใช้ `http://127.0.0.1:3432` · NGINX จำลองเปิดที่ `127.0.0.1:8080`
2. **ชื่อไฟล์ต้องขึ้นต้นด้วย `n<net>_…`:** mock จับ regex `^n(\d+)_v(\d+)_g(\d+)_m(\d)` (DES §7.3) · ถ้าเติมคำนำหน้า (เช่น `urgA_n10000_…_m1`) จะได้ค่าตั้งต้น OK ไม่ใช่ WARN · ชื่อซ้ำให้เติม `_NN` **ต่อท้าย** · ยกเว้น `poison` ที่อยู่ตรงไหนก็ได้
3. **อ่านรายงานหลังคิวว่างเท่านั้น:** `total` นับเฉพาะสถานะสุดท้าย · ชุด 134 ใบใช้ ~4–5 s · ส่ง 5 ชุดติดกันเร็ว ๆ อาจชน G6 ไม่ได้ แต่ถ้าส่ง > 200 ใบเร็ว ๆ จะได้ 429 (P นับ QUEUED + PROCESSING) — ให้รอ `telemetry-pending` = 0 หรือไม่มี `QUEUED/PROCESSING` ก่อน assert
4. **TD-FO-2 ต้องรอ ≥ 30 s หลังความล้มเหลวครั้งสุดท้าย** (`fail_timeout=30s`) ก่อนส่งงานแล้วคาด `:8002` = `up` ไม่เช่นนั้นงานทั้งหมดไป `:8001` และ test จะล้มเพราะแผน ไม่ใช่เพราะเว็บ (F4-05)
5. **`data-state="down"` ปลอมเมื่อโหลดต่ำ** (F4-06): ถ้า assert ว่าทั้ง 2 ตัว `up` ให้ส่งงาน ≥ 2 ใบภายใน 30 s ก่อน assert
6. **`data-upstream` เป็น IP:port** (`172.18.0.x:8001` / `:8002`) ไม่ใช่ชื่อ `mock-ai-0` — assert ด้วย port ลงท้าย (`/:8001$/`)
7. **G2 เข้มกว่าที่เขียน:** PNG จริงที่ตั้งนามสกุล `.jpg` ถูกปฏิเสธ (F1-13) · อย่าเขียน TC ที่คาดว่ารับ · `.JPG` ตัวใหญ่และ `.jpeg` รับ
8. `result-row` มีแอตทริบิวต์เพิ่ม `data-id` · `data-gross-c` · `data-conf-pct` ใช้หา id สำหรับเรียก override API ได้ · `report-row` มี `data-date`
9. G6 ทำ P ได้เร็วด้วย `POST /api/test/dispatcher {"paused":true}` แล้วส่ง 30 × 6 + n ผ่าน API (ทั้งชุดใช้ < 3 s) · อย่าลืมเปิด Dispatcher คืน (reset ก็ตั้ง `paused=false` ให้)

BOARD-ready สรุปอยู่ในคำตอบของบล็อก D01
