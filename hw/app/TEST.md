# TEST.md · InvoiceFlow โหมดจำลอง (B12 · รวมระบบ + ทดสอบ V1–V17)

ป้ายเครื่อง `hw-41b-ra2vua` · ทดสอบเมื่อ 2026-12-18 (UTC 03:15–03:25) · Docker 29.10.0 · Compose v5.8.0 · Next.js 15.5.31 · Postgres 16 · nginx 1.27

## วิธีรันซ้ำ

```sh
cp .env.example .env && docker compose up -d --build
curl -fsS http://127.0.0.1:3430/api/health               # {"status":"ok"}
python3 scripts/smoke.py                                 # stdlib อย่างเดียว · ทุกส่วน HTTP (BUG_MODE=0)
python3 scripts/smoke.py --only failover                 # stop/start mock-ai-1 ด้วย docker compose
PY=<python ที่มี aiohttp+Pillow> scripts/loadgen_mock.sh  # TD-STREAM-1
# ทั้งหมดในคำสั่งเดียว (ล้าง volume · build · smoke · failover · loadgen · BUG_MODE=1 · คืน BUG_MODE=0)
PY=<python ที่มี aiohttp+Pillow> scripts/run_all.sh       # DOWN=1 เพื่อ down -v ตอนจบ
```

| ไฟล์ | หน้าที่ |
|---|---|
| `scripts/smoke.py` | ชุดทดสอบ HTTP ตาม TEST-DATA §2–§4 · ภาพ JPG 64×90 ฝังใน script · PNG สร้างด้วย zlib · ไฟล์ขนาดพอดีเติม `0x00` หลัง `FF D9` · section: `health login rules g1g2 g3 g4 g5 g6 g8 report g12 lb failover bugmode` · `--json` เขียนผลรายข้อ |
| `scripts/loadgen_mock.sh` | สร้าง input 26 ภาพ + `manifest.csv` แล้วรัน `ai/loadgen/loadgen.py --config c3 --levels 4 --warmup 0 --measure 20` ใส่ nonce `ra2vua2co2v6` ไปที่ NGINX จำลอง แล้วตรวจทุกแถว |
| `scripts/run_all.sh` | ลำดับการรับงานทั้งหมดจากสถานะว่าง |

## ผลตามเกณฑ์เสร็จ (รันสุดท้ายด้วย `scripts/run_all.sh` จาก `down -v` → **ALL PASS**)

| เกณฑ์ | ผล | หลักฐาน |
|---|---|---|
| `cp .env.example .env && docker compose up -d --build` → `/api/health` 200 ภายใน 600 s | **PASS** | build ครั้งแรกแบบไม่มี cache 1 นาที 56 วินาที แล้ว health ตอบ 200 ในการเรียกครั้งแรก · รอบสุดท้ายใช้ cache: build+health 18 วินาที · migration `001_init.sql`, `002_seed.sql` รันเองอัตโนมัติ |
| ล็อกอิน 4 บัญชี | **PASS** | staff1 (staff/U1) · staff2 (staff/U2) · reviewer1 · admin1 ได้ 200 และ `/api/auth/me` ใช้คุกกี้ได้ · รหัสผิดได้ 401 (TD-LOGIN-1) · ยังไม่ login แล้วเปิด `/results` ได้ 307 ไป `http://127.0.0.1:3430/login?next=…` |
| ค่าขอบ R1–R4 (TEST-DATA §2) | **PASS 24/24** | TD-R1-1..5 · TD-R2-1..3 · TD-R3-1..5 · TD-R4-1..3 · TD-PRI-1..5 · TD-MOCK-1..3 ได้ `data-status` = `data-original-status` = ค่าที่คาด · TD-ANS-1 `conf_pct`=90 · `gross_c`=10700 |
| G3 | **PASS** | ด่วน 4 → 201 · ด่วน 5 → 201 และ `urgent=true` ครบ · ด่วน 6 → 400 "ชุดด่วนส่งได้ไม่เกิน 5 ใบ" และไม่มีแถวใหม่ |
| G4 (ตัวอย่าง V9) | **PASS** | TD-G4-1 ลำดับตาม seq `UUUUNUUUUNUUNNNNNNNN` ตรงกับ 1–4 U · 5 N · 6–9 U · 10 N · 11–12 U · 13–20 N · TD-G4-2 `U×10` · TD-G4-3 `UUUNN` |
| G5 (fail2/poison) | **PASS** | `…_fail2` ได้ ALERT และ attempts 3 · `poison_x` ได้ ERROR และ attempts 3 · ใบปกติได้ OK และ attempts 1 |
| G6 (200/201) | **PASS** | P=199+1 → 201 · P=200+1 → 429 `Retry-After: 60` ข้อความตรง และ P ยังเป็น 200 · P=200 ส่งด่วน 5 → 201 และ pending=200 · P=190+30 → 429 `Retry-After: 180` · P=180+19 → 201 (199) |
| upstream 2 ตัว (TD-LB-1) | **PASS** | หลังส่ง 30 ใบ `/api/telemetry` มี 2 แถวและ `ok_count` > 0 ทั้งคู่ · `logs/nginx_access.log` มี `:8001`, `:8002` และป้ายเครื่อง · `request_id` ทุกตัวอยู่ใน log |
| stop mock-ai-1 แล้ว 20 รายการไม่มี ERROR (TD-FO-1/2) | **PASS** | 20/20 OK ใน 2.6 วินาที · ทุกใบตอบจาก `:8001` (บางใบมี `X-Upstream` = `…:8002, …:8001`) · `:8002` เป็น `down` · หลัง `start mock-ai-1` รอ 32 วินาทีแล้วส่ง 30 ใบ `:8002` กลับเป็น `up` |
| loadgen กับ mock ได้ `t_first` ทุกคำขอ (TD-STREAM-1) | **PASS** | N=4 นาน 20 s ได้ 376 คำขอ · ไม่มี `t_first` 0 แถว · `completion_tokens`<2 0 แถว · ไม่ใช่ 200 0 แถว · `request_id` ที่ไม่พบใน nginx log 0 แถว · ใช้ทั้ง `:8001` และ `:8002` · TTFT p95 217 ms |
| `BUG_MODE=1` ผิด 3 กติกา | **PASS 28/28** | R1: `g10701` และ `g10699` ได้ ALERT (BUG-1) · R2: `g1000000_m0` ได้ OK (BUG-2) · G6: P=200+1 ได้ 201 (BUG-3) · อีก 21 ค่าขอบยังถูก รวม PRI-1 = ALERT · P=200+2 ยังได้ 429 · คืนค่าเป็น `BUG_MODE=0` แล้วตรวจ rules ซ้ำผ่าน |
| TEST.md บันทึกผลทุกข้อ | **PASS** | ไฟล์นี้ · รายการผลทุกข้ออยู่ในภาคผนวก |

## ตาราง V1–V17

| V | ส่วน smoke | ผล |
|---|---|---|
| V1 เปิดระบบ · บัญชี · ค่าเริ่ม `scan.jpg` → OK | health · login · TD-MOCK-1 | PASS |
| V2–V5 R1 · R2 · R3 · R4 | rules | PASS |
| V6 G7 | TD-PRI-1..5 | PASS |
| V7 G1 · G2 | g1g2: ส่ง 30 ใบได้ OK ครบใน 60 s · ส่ง 31 ใบหรือ 0 ใบได้ 400 · ไฟล์ 5,242,880 และ 5,242,879 ไบต์ได้ OK · ไฟล์ 5,242,881 ไบต์ ไฟล์ PDF และไฟล์ fake.jpg ทำให้ทั้งชุดได้ 400 | PASS |
| V8 G3 | g3 | PASS |
| V9 G4 | g4 | PASS |
| V10 G5 | g5 | PASS |
| V11 G6 | g6 | PASS |
| V12 override (G8) | g8: เหตุผล 9 ตัวและเหตุผลที่เหลือ 9 ตัวหลังตัดช่องว่างได้ 400 · 10 ตัว 11 ตัว และ "ภาพเบลอมาก" ได้ 200 · original คงเดิม · staff ได้ 403 · แถว ERROR ได้ 409 | PASS |
| V13 รายงาน · CSV (G9–G11) | report: TD-G9-1 ได้ U1 10/4/0/1/3/2 อัตรา 80.0 none · U2 ได้ NA · CSV ตรงกับ TD-G11-1 · TD-G9-6 ได้ 60.0 red | PASS |
| V14 สิทธิ์ (G12) | g12: TD-G12-1..6 · ไม่ได้เข้าสู่ระบบได้ 401 | PASS |
| V15 least_conn · upstream_stats | lb | PASS |
| V16 Failover | failover | PASS |
| V17 BUG_MODE | bugmode | PASS |

ทดสอบเพิ่มเติม: `python3 -m unittest` ผ่านทั้ง `ai/common` (25), `ai/loadgen` (17) และ `mock-ai` (4) · ใน container web `npx tsx --test test/unit/*.test.ts` ได้ pass 25 และ skip 1 · `npx tsc --noEmit` ไม่มี error · `nginx -t` ของ `ai/serve/nginx_{gpu,c1,c2}.conf` ผ่านเมื่อครอบด้วย `http{}`

## การแก้ไฟล์ของบล็อกอื่น (B12 แก้เพื่อให้ระบบทำงานร่วมกัน)

| ไฟล์ (เจ้าของ) | การแก้ | เหตุผล |
|---|---|---|
| `web/db/migrate.ts` (ไม่มีเจ้าของ · B03 แจ้งบน board) | **สร้างใหม่** ด้วย `import "./migrations/run";` | `npm run migrate` ใน CMD ของ Dockerfile เรียกไฟล์นี้ ถ้าไม่มี container web จะเปิดไม่ได้ |
| `web/middleware.ts` (B03) | matcher เพิ่ม `api/batches` ในรายการที่ยกเว้น | Next 15.5 + middleware แบบ nodejs ทำให้ POST multipart ได้ 500 "Response body object should not be disturbed or locked" แบบสุ่ม (B05/B07 แจ้งบน board) · route เรียก `requireRole(["staff"])` เองอยู่แล้ว ทดสอบแล้วว่า 401/403 ยังได้ผลเดิม (TD-G12-2 admin ได้ 403) |
| `web/middleware.ts` (B03) | redirect ไป `/login` ใช้ host จาก header `Host`/`X-Forwarded-Host` แทน `req.nextUrl` (ซึ่งเป็น `localhost`) | B07 แจ้งว่าเปิดด้วย 127.0.0.1 แล้วถูกส่งไป localhost และคุกกี้หลุด · ใช้ Location แบบ path สัมพัทธ์ใน middleware ไม่ได้ เพราะ Next จะ throw `TypeError: Invalid URL` และตอบ 500 (เจอระหว่างทดสอบ) |
| `web/app/api/auth/login/route.ts`, `web/app/api/auth/logout/route.ts` (B03) | 303 ตอบ `Location` เป็น path สัมพัทธ์ (`/login`, `/login?error=1`, `<redirect>`) แทน `new URL(…, req.url)` | เหตุผลเดียวกับข้อก่อนหน้า (route handler ใช้ Location สัมพัทธ์ได้) |
| `nginx/nginx.conf.template` (B06) | เพิ่ม `client_body_buffer_size 1m;` | B10 แจ้งว่า body ที่เป็นภาพ base64 ทำให้ nginx เขียนไฟล์ชั่วคราวและมี warn 1 บรรทัดต่อทุกคำขอ · หลังแก้แล้ว `nginx_error.log` มีแค่บรรทัดจาก failover |
| `ai/serve/nginx_gpu.conf`, `nginx_c1.conf`, `nginx_c2.conf` (B09) | เพิ่ม `client_body_buffer_size 1m;` | เหตุผลเดียวกับ template ของโหมดจำลอง · ตรวจด้วย `nginx -t` แล้ว (ยังไม่ได้รันบน GPU) |

ไม่ได้เพิ่มแพ็กเกจใน `web/package.json`

## ข้อสังเกตที่ยังค้าง (ไม่กระทบเกณฑ์ข้างต้น)

- `build-stamp` แสดง sha `0000000` เพราะ build context `./web` ไม่มี `.git` (B07 ดู env `GIT_SHA`) · ถ้าต้องการ sha จริง ให้ส่ง build arg หรือเขียนไฟล์ `web/GIT_SHA` ก่อน build
- nginx resolve `mock-ai-1` เพียงครั้งเดียวตอนเริ่ม · ในการทดสอบ `docker compose start` ยังได้ IP เดิมจึงกลับมาใช้งานได้ · ถ้า Docker ให้ IP ใหม่ ต้องรัน `docker compose restart nginx` · ห้ามเริ่ม nginx ระหว่างที่ mock-ai-1 หยุดอยู่ เพราะ nginx จะเปิดไม่ได้เมื่อหาชื่อ upstream ไม่พบ
- รอบนี้ยังไม่ได้ทดสอบ dashboard (B11) เพราะต้องใช้ Python Playwright, Chromium และ ffmpeg ตาม `dashboard/README.md` · และยังไม่ได้ทดสอบส่วน GPU ของ train, vLLM และ eval
- ไฟล์ชั่วคราวใน `.tmp-B12/` ลบแล้ว · หยุด container ด้วย `docker compose down -v` · ลบ `.env` และ `logs/nginx_*.log` ที่เกิดจากการทดสอบแล้ว

## ภาคผนวก · ผลทุกข้อจากรอบสุดท้าย (`scripts/run_all.sh`)

### BUG_MODE=0 · scripts/smoke.py (default sections) · 95/95 PASS

| section | check | result |
|---|---|---|
| health | GET /api/health = 200 {status:ok} | PASS |
| health | health answered in < 5 s | PASS |
| login | login staff1 → 200 role=staff unit=U1 | PASS |
| login | staff1 session cookie works (/api/auth/me 200) | PASS |
| login | login staff2 → 200 role=staff unit=U2 | PASS |
| login | staff2 session cookie works (/api/auth/me 200) | PASS |
| login | login reviewer1 → 200 role=reviewer unit=None | PASS |
| login | reviewer1 session cookie works (/api/auth/me 200) | PASS |
| login | login admin1 → 200 role=admin unit=None | PASS |
| login | admin1 session cookie works (/api/auth/me 200) | PASS |
| login | TD-LOGIN-1 wrong password → 401 | PASS |
| login | not logged in /results → redirect /login (Location keeps host 127.0.0.1) | PASS |
| login | /login page has login-username/password/submit testids | PASS |
| login | build-stamp 'hw-41b-ra2vua · mock · <sha> · <UTC>' on /login | PASS |
| rules | TD-R1-1 n10000_v700_g10700_m0.jpg → OK | PASS |
| rules | TD-R1-2 n10000_v700_g10701_m0.jpg → OK | PASS |
| rules | TD-R1-3 n10000_v700_g10702_m0.jpg → ALERT | PASS |
| rules | TD-R1-4 n10000_v700_g10698_m0.jpg → ALERT | PASS |
| rules | TD-R1-5 n10000_v700_g10699_m0.jpg → OK | PASS |
| rules | TD-R2-1 n934579_v65420_g999999_m0.jpg → OK | PASS |
| rules | TD-R2-2 n934579_v65421_g1000000_m0.jpg → WARN | PASS |
| rules | TD-R2-3 n934579_v65422_g1000001_m0.jpg → WARN | PASS |
| rules | TD-R3-1 n10000_v700_g10700_m0.jpg → OK | PASS |
| rules | TD-R3-2 n10000_v700_g10700_m1.jpg → WARN | PASS |
| rules | TD-R3-3 n10000_v700_g10700_m2.jpg → ALERT | PASS |
| rules | TD-R3-4 n10000_v700_g10700_m3.jpg → ALERT | PASS |
| rules | TD-R3-5 n10000_v700_g10700_m4.jpg → ALERT | PASS |
| rules | TD-R4-1 n0_v0_g0_m0.jpg → INVALID | PASS |
| rules | TD-R4-2 n1_v0_g1_m0.jpg → OK | PASS |
| rules | TD-R4-3 n2_v0_g2_m0.jpg → OK | PASS |
| rules | TD-PRI-1 n934579_v65421_g1000000_m2.jpg → ALERT | PASS |
| rules | TD-PRI-2 n10000_v700_g0_m2.jpg → INVALID | PASS |
| rules | TD-PRI-3 n934579_v65421_g1000000_m1.jpg → WARN | PASS |
| rules | TD-PRI-4 n934579_v65421_g1000002_m0.jpg → ALERT | PASS |
| rules | TD-PRI-5 n10000_v700_g10702_m1.jpg → ALERT | PASS |
| rules | TD-MOCK-1 scan.jpg → OK | PASS |
| rules | TD-MOCK-2 n10000_v700_g10702_m0_a.jpg → ALERT | PASS |
| rules | TD-MOCK-3 n10000_v700_g10700_m1.png → WARN | PASS |
| rules | TD-ANS-1 conf_pct = 90 · gross_c 10700 · attempts 1 | PASS |
| rules | V1 seller/client = MOCK, upstream + request_id recorded | PASS |
| g1g2 | TD-G1-1 30 files → 201 · 30 OK within 60 s | PASS |
| g1g2 | TD-G1-2 31 files → 400 G1 · no rows | PASS |
| g1g2 | TD-G1-3 0 files → 400 · no rows | PASS |
| g1g2 | TD-G1-4 1 file → 201 | PASS |
| g1g2 | TD-G2 5242880 bytes → 201 | PASS |
| g1g2 | TD-G2 5242879 bytes → 201 | PASS |
| g1g2 | TD-G2-1/3 big files → OK | PASS |
| g1g2 | TD-G2-2 5,242,881 bytes in batch of 3 → 400 whole batch | PASS |
| g1g2 | TD-G2-4 real PDF + JPG → 400 | PASS |
| g1g2 | TD-G2-5 text renamed .jpg → 400 | PASS |
| g3 | TD-G3-1 urgent 4 → 201 | PASS |
| g3 | TD-G3-2 urgent 5 → 201 · data-urgent=true for all 5 | PASS |
| g3 | TD-G3-3 urgent 6 → 400 'ชุดด่วนส่งได้ไม่เกิน 5 ใบ' · no rows | PASS |
| g4 | TD-G4-1 (V9) seq 1–4 U · 5 N · 6–9 U · 10 N · 11–12 U · 13–20 N | PASS |
| g4 | TD-G4-2 urgent 5+5 → seq 1–10 urgent | PASS |
| g4 | TD-G4-3 normal 2 + urgent 3 → seq 1–3 U · 4–5 N | PASS |
| g5 | TD-G5-1 fail2 → ALERT attempts 3 | PASS |
| g5 | TD-G5-1 poison → ERROR attempts 3 | PASS |
| g5 | TD-G5-1 normal → OK attempts 1 | PASS |
| g6 | TD-G6 setup pending P = 199 | PASS |
| g6 | TD-G6-1 P=199 + 1 → 201 (P=200) | PASS |
| g6 | TD-G6-2 P=200 + 1 → 429 · Retry-After 60 · P stays 200 | PASS |
| g6 | TD-G6-2 message 'รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที' | PASS |
| g6 | TD-G6-4 P=200 → urgent 5 → 201 · telemetry-pending = 200 | PASS |
| g6 | TD-G6-5 P=190 + 30 → 429 · Retry-After 180 | PASS |
| g6 | TD-G6-3 P=180 + 19 → 201 (199) | PASS |
| g8 | TD-G8-1 reason 'blurry-09' → 400 | PASS |
| g8 | TD-G8-5 reason '  abcdefghi  ' → 400 | PASS |
| g8 | TD-G8-2 reason 'blurry-010' → 200 | PASS |
| g8 | TD-G8-3 reason 'blurry-0011' → 200 | PASS |
| g8 | TD-G8-4 reason 'ภาพเบลอมาก' → 200 | PASS |
| g8 | after override data-status=WARN · original=OK · gross unchanged | PASS |
| g8 | TD-G8-6 staff1 override API → 403 | PASS |
| g8 | TD-G8-6 staff1 /api/override → 403 | PASS |
| g8 | ERROR row cannot be overridden (409) | PASS |
| g8 | /results (reviewer) has result-row + override-open markup | PASS |
| report | TD-G9-1 U1 total 10 · 4/0/1/3/2 · ok_rate 80.0 · none | PASS |
| report | U2 row present with NA | PASS |
| report | TD-G11-1 CSV header + U1 + U2 rows | PASS |
| report | TD-G9-6 override OK→ALERT → 60.0 red | PASS |
| g12 | TD-G12-1 staff2 does not see U1 rows | PASS |
| g12 | TD-G12-2 admin1 /submit → redirect /login | PASS |
| g12 | TD-G12-2 admin1 POST /api/batches → 403 | PASS |
| g12 | TD-G12-3 admin1 /api/results → 403 | PASS |
| g12 | TD-G12-3 admin1 /api/report → 403 | PASS |
| g12 | TD-G12-3 admin1 /results → redirect | PASS |
| g12 | TD-G12-3 admin1 /report → redirect | PASS |
| g12 | TD-G12-4/5 staff1 /telemetry → redirect · /api/telemetry → 403 | PASS |
| g12 | TD-G12-4/5 staff1 /report → redirect · /api/report → 403 | PASS |
| g12 | TD-G12-6 reviewer sees all units | PASS |
| g12 | unauthenticated API → 401 | PASS |
| lb | TD-LB-1 30 rows OK | PASS |
| lb | TD-LB-1 two upstream rows with ok_count > 0 | PASS |
| lb | nginx_access.log has :8001 and :8002 and tag | PASS |
| lb | every data-request-id is found in nginx_access.log | PASS |

### failover · 6/6 PASS

| section | check | result |
|---|---|---|
| failover | docker compose stop mock-ai-1 | PASS |
| failover | TD-FO-1 20 rows final, none ERROR | PASS |
| failover | TD-FO-1 all 20 answered by :8001 | PASS |
| failover | TD-FO-1 :8002 is down on /telemetry | PASS |
| failover | docker compose start mock-ai-1 | PASS |
| failover | TD-FO-2 after start mock-ai-1 + 30 items → :8002 up again | PASS |

### BUG_MODE=1 · 28/28 PASS

| section | check | result |
|---|---|---|
| bugmode | TD-R1-1 n10000_v700_g10700_m0.jpg → OK · still right | PASS |
| bugmode | TD-R1-2 n10000_v700_g10701_m0.jpg → ALERT · BUG (wrong on purpose) | PASS |
| bugmode | TD-R1-3 n10000_v700_g10702_m0.jpg → ALERT · still right | PASS |
| bugmode | TD-R1-4 n10000_v700_g10698_m0.jpg → ALERT · still right | PASS |
| bugmode | TD-R1-5 n10000_v700_g10699_m0.jpg → ALERT · BUG (wrong on purpose) | PASS |
| bugmode | TD-R2-1 n934579_v65420_g999999_m0.jpg → OK · still right | PASS |
| bugmode | TD-R2-2 n934579_v65421_g1000000_m0.jpg → OK · BUG (wrong on purpose) | PASS |
| bugmode | TD-R2-3 n934579_v65422_g1000001_m0.jpg → WARN · still right | PASS |
| bugmode | TD-R3-1 n10000_v700_g10700_m0.jpg → OK · still right | PASS |
| bugmode | TD-R3-2 n10000_v700_g10700_m1.jpg → WARN · still right | PASS |
| bugmode | TD-R3-3 n10000_v700_g10700_m2.jpg → ALERT · still right | PASS |
| bugmode | TD-R3-4 n10000_v700_g10700_m3.jpg → ALERT · still right | PASS |
| bugmode | TD-R3-5 n10000_v700_g10700_m4.jpg → ALERT · still right | PASS |
| bugmode | TD-R4-1 n0_v0_g0_m0.jpg → INVALID · still right | PASS |
| bugmode | TD-R4-2 n1_v0_g1_m0.jpg → OK · still right | PASS |
| bugmode | TD-R4-3 n2_v0_g2_m0.jpg → OK · still right | PASS |
| bugmode | TD-PRI-1 n934579_v65421_g1000000_m2.jpg → ALERT · still right | PASS |
| bugmode | TD-PRI-2 n10000_v700_g0_m2.jpg → INVALID · still right | PASS |
| bugmode | TD-PRI-3 n934579_v65421_g1000000_m1.jpg → WARN · still right | PASS |
| bugmode | TD-PRI-4 n934579_v65421_g1000002_m0.jpg → ALERT · still right | PASS |
| bugmode | TD-PRI-5 n10000_v700_g10702_m1.jpg → ALERT · still right | PASS |
| bugmode | TD-MOCK-1 scan.jpg → OK · still right | PASS |
| bugmode | TD-MOCK-2 n10000_v700_g10702_m0_a.jpg → ALERT · still right | PASS |
| bugmode | TD-MOCK-3 n10000_v700_g10700_m1.png → WARN · still right | PASS |
| bugmode | TD-G6 setup pending P = 199 | PASS |
| bugmode | TD-G6-1 P=199 + 1 → 201 (P=200) | PASS |
| bugmode | BUG-3 P=200 + 1 → accepted (wrong on purpose) | PASS |
| bugmode | BUG_MODE=1 neighbour P=200 + 2 (202) → 429 still right | PASS |

### loadgen (TD-STREAM-1) · PASS

`{"rows": 376, "missing_t_first": 0, "completion_tokens_lt2": 0, "request_id_not_in_nginx_log": 0, "non_200": 0, "upstreams": ["172.18.0.3:8001", "172.18.0.4:8002"]}` · `c3 n=4 run=1 req=376 err=0.00% ttft_p95=217ms`

## แก้บนเครื่อง host หลัง B12 (ไม่ใช่ agent · 2026-12-18 · ระหว่างเครื่องเช่า 66541320)

| ไฟล์ | แก้อะไร | เหตุผล | ตรวจ |
|---|---|---|---|
| `ai/train/train.py` (`fast_patch_embed`) | หลังโหลดโมเดล เปลี่ยน forward ของ `Qwen3VLVisionPatchEmbed` จาก `Conv3d` (kernel = stride) เป็น `linear` บน patch ที่ flatten แล้ว (น้ำหนักเดิม · ลำดับข้อมูลเดิม) | บน RTX 3090 + torch 2.9.1+cu128 (cuDNN 9.10) `Conv3d` bf16 ของ patch embed ใช้ ~24 วินาทีต่อภาพ 1024 px → step ละ ~48 s · ตอบ validation ข้อละ ~50 s ซึ่งเทรน 1 epoch ไม่ทันใน 50 นาที · วัดแยกส่วน: `fast_pos_embed_interpolate` 0.003 s · `rot_pos_emb` 0.001 s · SDPA 0.0006 s · **patch_embed 24.0 s** · แบบ matmul 0.02 s (ต่างสูงสุด 0.0156 = ระดับความละเอียด bf16) | `train.py --smoke` บน GPU: step 48.6 s → 0.9–2.7 s · validation 4 ใบ 198 s → 9 s · acc_all 100 เท่าเดิม |
| `dashboard/capture.py` (`instance_image`) | หาแถว instance จากข้อความป้ายเครื่องตรงตัว แล้วใช้ ancestor ที่เป็น `tr` / `[role=row]` / `article` / `MuiCard-root` ที่ใกล้ที่สุด (ถ้าไม่พบจึงใช้ `--row`) | หน้า Instances ของ Vast.ai แสดงเป็นการ์ด ไม่ใช่ `tr`/`[role=row]` · ตัวเดิม `wait_for` หมดเวลาทุกรอบ (`Capture failed (TimeoutError)`) จึงไม่ได้ภาพ timelapse | `capture.py --once` ได้ `train_0001.jpg` (แผง Vast เห็นเฉพาะป้ายเครื่อง) แล้วรันต่อเนื่องตลอด `train`/`eval` |
| `ai/eval/eval.py` (`truth_from_gt`) | ใช้ `invoice_data.normalize_gt` + `truth_of` ของโค้ดเทรนแทน `answer.truth_from_gt` ตรง ๆ ตอนสร้าง truth ของ validation | `gt_parse` ของ Dataset มีหลายรูปแบบ (ซ้อน `header`/`summary` · แบนชั้นเดียว · ห่อใน key `"None"`) แต่ `truth_from_gt` อ่านได้แบบซ้อนเท่านั้น → `val_001` (แบน) และ `val_029` (ห่อ `"None"`) ได้ truth เป็น `null` ทุกช่อง ทั้ง 2 โมเดลจึงถูกนับผิด 2 ใบ (acc_all 96.0 ทั้งคู่) ทั้งที่คำตอบตรงกับ `ground_truth` ดิบ | `prepare-val` ใหม่: truth เปลี่ยน 2/50 แถวเท่านั้น (อีก 48 แถวเหมือนเดิม) · รัน `run --set val --force` ใหม่ → baseline 100.0 · trained 100.0 · ไฟล์รอบแรกเก็บไว้ที่ `/root/hw/run/val_predictions_run1_badtruth.jsonl` บนเครื่องเช่า |
| `cwn-tools/gpu/remote.sh nginx` (เครื่องมือนอก repo) | ถ้าไฟล์ NGINX เป็นส่วน `http` (ไม่มีบล็อก `http {`) ให้ห่อด้วย main config ขั้นต่ำ (`user root` · `worker_connections 8192`) แล้ว include | `nginx_gpu.conf` ของแทร็ก B เขียนเป็นส่วนสำหรับ include (`log_format` อยู่ชั้นบนสุด) · `nginx -t` ล้มเมื่อวางเป็น `/etc/nginx/nginx.conf` ตรง ๆ | `nginx -t` ผ่าน · ไม่มี key 401 · มี key 200 + `X-Upstream` |
| เครื่องเช่า (ไม่ใช่ไฟล์ใน repo) | `apt-get install gcc g++ libc6-dev` ก่อนเปิด vLLM | image `pytorch/pytorch:2.9.1-cuda12.8-cudnn9-runtime` ไม่มี C compiler · Triton ของ vLLM 0.15.1 ล้มตอน `determine_available_memory` (`Failed to find C compiler`) ทั้ง 2 replica | `wait_ready.sh` → `Ready on 8001/8002 (base + trained)` |
