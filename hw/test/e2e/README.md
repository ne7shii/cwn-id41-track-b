# test/e2e · Playwright ทุก Test Case ของ `test/TEST-PLAN.md` (D4)

ทดสอบแบบ black-box จากเอกสารใน `ref/` เท่านั้น · ไม่อ่านซอร์สใน `web/` `mock-ai/` `nginx/` · ชื่อ test ขึ้นต้นด้วยรหัส TC (73 ข้อ)

## รันซ้ำ

```bash
cd hw/app                                   # โฟลเดอร์ app
cp .env.example .env                        # BUG_MODE=0 · ENABLE_TEST_API=1 · MOCK_DELAY_MS=200
docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml up -d --build
curl -fsS http://127.0.0.1:3432/api/health  # {"status":"ok"}

cd test/e2e
npm install                                 # @playwright/test · ใช้ Chrome ของเครื่อง (channel 'chrome')
BASE_URL=http://127.0.0.1:3432 RUN_LABEL=run1 npx playwright test     # รอบหลัก → test/evidence/run/results-run1.json
node scripts/make-gifs.mjs run1                                         # วิดีโอ → evidence/gif/TC-<รหัส>.gif
BASE_URL=http://127.0.0.1:3432 RUN_LABEL=run2 npx playwright test     # รอบตรวจความนิ่ง (EC-8)
node scripts/make-report.mjs run1 run2                                  # ตาราง + Exit Criteria ใน test/TEST-REPORT.md

cd ../.. && docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml down -v
```

รันข้อเดียว: `BASE_URL=http://127.0.0.1:3432 RUN_LABEL=dbg npx playwright test -g "TC-G6-2 "`

## ตัวแปรสภาพแวดล้อม

| ตัวแปร | ค่าตั้งต้น | ใช้ทำอะไร |
|---|---|---|
| `BASE_URL` | `http://host.docker.internal:3432` | URL ของเว็บ (เครื่องที่ต่อ host.docker.internal ไม่ได้ ให้ใช้ `http://127.0.0.1:3432`) |
| `NGINX_URL` | `http://127.0.0.1:8080` | NGINX จำลอง (TC-NGX-1 · TC-MOCK-3 · TC-STREAM-1) |
| `AI_API_KEY` · `TEST_KEY` | อ่านจาก `.env` | key ของ NGINX · `X-Test-Key` (ถูกปิดบังเป็น `***` ในภาพและไฟล์ผล) |
| `COMPOSE` | `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml` | คำสั่ง stop/start `mock-ai-1` (TC-FO-1/2 เท่านั้น) |
| `NGINX_LOG` | `logs/nginx_access.log` | ล็อก NGINX ที่ mount ออกมา |
| `RESULTS_DIR` | `../results` (เทียบกับโฟลเดอร์ app) | ไฟล์ผลจากเครื่อง GPU · ไม่มีไฟล์ = ไม่ผ่าน สถานะ `รอตรวจ-GPU` (TC-CFG-1) |
| `RUN_LABEL` · `RUN_DIR` | `run1` · `test/evidence/run` | ชื่อรอบ · ที่เก็บผลรันดิบ (JSON reporter · `checks-<รอบ>/` · `fail-<รอบ>/`) |
| `EXPECT_BUGS` | `0` | TC-BUG-1: `0` = คาด 0/8 กติกาผิด · `1` = รอบ `BUG_MODE=1` คาด ≥ 3/8 (V17) |

รอบล่าบั๊ก (D5): เปิดเว็บด้วย `BUG_MODE=1` แล้ว `EXPECT_BUGS=1 RUN_LABEL=bug1 RUN_DIR=test/evidence/bughunt BASE_URL=http://127.0.0.1:3432 npx playwright test`

## โครง

| ไฟล์ | หน้าที่ |
|---|---|
| `playwright.config.ts` | `workers: 1` · `video: on` · channel `chrome` · `chromiumSandbox: false` · JSON reporter → `test/evidence/run/results-<รอบ>.json` |
| `global-setup.ts` | Entry criteria: สร้าง fixtures ใน `.tmp-D05/fixtures` (ภาพ 64×90 · 5,242,879/880/881 ไบต์ · PDF · fake.jpg) + ตรวจ health |
| `lib/tc.ts` | `runTc`: เก็บข้อตรวจทุกข้อ (ไม่หยุดที่ข้อแรก) · P8 `finally` = ภาพผลจริง → เปิด Dispatcher → start mock-ai → ตาราง ✓/✗ บนหน้า (P7) |
| `lib/api.ts` · `lib/ui.ts` · `lib/flows.ts` | ขั้นตอนร่วม P0–P6 ของแผน |
| `lib/log.ts` · `lib/nginx.ts` | อ่านเฉพาะบรรทัดใหม่ของ `nginx_access.log` · เรียก NGINX ตาม DESIGN §5.2 · คำนวณ `conf_pct` ตาม §5.4 |
| `specs/01…07-*.spec.ts` | 73 TC เรียงตามกลุ่มใน TEST-PLAN §9 |
| `scripts/make-gifs.mjs` | GIF 10 fps · กว้าง 960 · ≤ 20 s (ช่วงท้ายของวิดีโอเสมอ) · ≤ 3 MB (ลดสี → ความยาว → fps ไม่ข้ามไฟล์) · รวม ≤ 60 MB |
| `scripts/make-report.mjs` | ตารางผลรายข้อ + Exit Criteria ลง `test/TEST-REPORT.md` |
