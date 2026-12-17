# Requirements · InvoiceFlow (โจทย์ 3 · แทร็ก B)

**ป้ายเครื่อง:** `hw-41b-ra2vua` · **ที่มา:** [USER-STORIES.md](USER-STORIES.md) · ไฟล์โจทย์ `problems/03_invoiceflow.md` · กติกากลางใน `README.md` ของการบ้าน

กติกาการเทียบตัวเลขที่ใช้ทั้งเอกสาร:
- ยอดเงินเทียบเป็นจำนวนเต็มหน่วยเซนต์ · อัตราปกติเก็บเป็น "ทศนิยม 1 ตำแหน่ง × 10" (79.9 → 799)
- จำนวนตัวอักษรนับเป็น Unicode code point หลังตัดช่องว่างหัวท้าย
- M = จำนวนช่องที่เป็น `null` ใน `invoice_no` · `invoice_date` · `seller` · `client` · D = |`net_c` + `vat_c` − `gross_c`| (คิดเมื่อทั้ง 3 ค่าไม่เป็น `null`)

---

## 1. Functional Requirements (FR)

| รหัส | Requirement | หน้า / ส่วน |
|---|---|---|
| FR-01 | เข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่าน ได้เซสชันที่ผูกบทบาทและแผนก · รหัสผิดแสดง `login-error` · ออกจากระบบได้ | `/login` |
| FR-02 | ผู้ส่งงานเลือกหลายรูป (`submit-files` multiple) ติ๊ก `submit-urgent` แล้ว `submit-send` เป็น 1 ชุด · 1 รูป = 1 ใบ = 1 รายการ | `/submit` · `POST /api/batches` |
| FR-03 | API ส่งชุดตรวจ G1 · G2 · G3 · G6 ก่อนบันทึก · ผิดข้อใดคืนทั้งชุด ไม่บันทึกรายการใด และแสดงสาเหตุใน `submit-error` · G6 ตอบ 429 + `Retry-After` | `POST /api/batches` |
| FR-04 | ชุดที่ผ่านบันทึกลง Outbox ใน transaction เดียว สถานะ `QUEUED` พร้อมแผนก เวลาที่รับ และ `urgent` | PostgreSQL |
| FR-05 | Dispatcher หยิบรายการตาม G4 ด้วย `FOR UPDATE SKIP LOCKED` ให้ `seq` เมื่อหยิบครั้งแรก ย่อภาพให้ด้านยาว = `image_size` แล้วเรียก `POST /v1/chat/completions` ผ่าน NGINX พร้อม `Authorization: Bearer <AI_API_KEY>` · `temperature 0` · `max_tokens 256` · `logprobs true` · `top_logprobs 1` | Dispatcher |
| FR-06 | Dispatcher บันทึก `raw` (`text` · `logprobs` ของค่า `gross` · `completion_tokens`) · `X-Request-Id` · `X-Upstream` · จำนวนครั้ง · ลองซ้ำตาม G5 เมื่อ HTTP ≠ 200 · เกิน 60 วินาที · หรือ `raw.text` ไม่ใช่ JSON ตาม schema · ครบ 3 ครั้ง → `ERROR` | Dispatcher |
| FR-07 | เว็บแปลง `raw.text` เป็น `answer`: ตัดช่องว่างหัวท้าย ข้อความว่างเป็น `null` · ยอดเงินแปลงเป็นเซนต์ด้วยวิธีของโจทย์ (ตัด `$` และช่องว่าง → `,` เป็น `.` → × 100 ปัดเป็นจำนวนเต็ม · แปลงไม่ได้ = `null`) · `conf_pct` = ⌊exp(Σ logprob ของ token ในค่า `gross`) × 100⌋ | `lib/answer` |
| FR-08 | เว็บคิดสถานะด้วย R1–R4 และ G7 ใน rules engine ชุดเดียวทั้งโหมดจำลองและโหมด GPU | `lib/rules` |
| FR-09 | `/results` แสดงทุกรายการที่มีสิทธิ์เห็นในหน้าเดียว ไม่แบ่งหน้า (≥ 300 แถว) ใหม่อยู่บน · `result-row` มีแอตทริบิวต์ครบตาม DESIGN §7.4 · แสดง 4 ช่องหัวใบ · 3 ยอดเป็นดอลลาร์ · `conf_pct` · M · D | `/results` |
| FR-10 | ผู้ตรวจทานแก้สถานะ (`override-status` · `override-reason` · `override-submit`) · เก็บสถานะเดิม ผู้แก้ เวลา เหตุผล · ค่าที่ระบบอ่านไว้และ `data-original-status` ไม่เปลี่ยน | `/results` · `POST /api/items/:id/override` |
| FR-11 | `/report` (`report-date` ค่าเริ่มวันนี้ Asia/Bangkok) แสดง `report-row` ต่อแผนก พร้อม total · จำนวนแต่ละสถานะ · อัตราปกติ · สีแดงตาม G10 | `/report` |
| FR-12 | `report-export-csv` ดาวน์โหลด CSV ตาม G11 | `GET /api/report.csv` |
| FR-13 | `/telemetry` แสดง `telemetry-pending` และ `upstream-row` ต่อ upstream (`data-state` · `data-count`) โดยไม่แสดงข้อมูลใบแจ้งหนี้ | `/telemetry` |
| FR-14 | ทุกหน้ามี `build-stamp`: `STUDENT_TAG` · `AI_MODE` · commit แบบสั้น · เวลา UTC · โหมด GPU เพิ่ม instance id ของ Vast.ai | layout |
| FR-15 | `GET /api/health` → 200 `{"status":"ok"}` | API |
| FR-16 | API ทดสอบ `POST /api/test/reset` · `POST /api/test/dispatcher` เมื่อ `ENABLE_TEST_API=1` และ `X-Test-Key` ถูก · ไม่เช่นนั้น 404 | API |
| FR-17 | โหมดจำลอง: `mock-ai-0` · `mock-ai-1` ใช้ contract เดียวกับ vLLM (ทั้งแบบ stream และไม่ stream) · ผลจากชื่อไฟล์ `n<net_c>_v<vat_c>_g<gross_c>_m<M>` (`g0` = `null` · M ช่องแรกเป็น `null` ที่เหลือเป็น `MOCK` · `conf_pct` 90 · ชื่ออื่น = `n10000_v700_g10700_m0`) · `poison` → 500 ทุกครั้ง · `fail2` → 500 ครั้งที่ 1–2 · หน่วง `MOCK_DELAY_MS` | `mock-ai/` |
| FR-18 | NGINX (ทั้ง 2 โหมด) ตรวจ API key · `least_conn` · `proxy_buffering off` · Passive Failover · แนบ `X-Request-Id` · `X-Upstream` · ล็อกรูปแบบ `hw` | `nginx/` |
| FR-19 | `BUG_MODE=1` เปิดบั๊กที่ค่าขอบ 3 กติกาตาม `BUGS-SECRET.md` | `lib/rules` · `api/batches` |
| FR-20 | สคริปต์เทรน LoRA บน `Qwen/Qwen3-VL-2B-Instruct` ด้วย split `train` 425 ใบ ใช้ `SEED` · prompt เดียวกับ `results/train/prompt.md` · ย่อภาพด้วย `image_size` · บันทึก `train-log.csv` ทุก step · `val-log.csv` ทุก epoch · หยุดก่อน 60 นาที | `ai/train/` |
| FR-21 | vLLM 1 replica ต่อ GPU (พอร์ต `8001` GPU 0 · `8002` GPU 1) `--enable-lora --lora-modules trained=<adapter>` · `--served-model-name base` · model `trained` = โมเดลที่เทรน · `base` = Baseline | `ai/serve/` |
| FR-22 | สคริปต์วัดผลยิงผ่าน NGINX ตาม `ORDER` เขียน `val_predictions.jsonl` · `baseline_predictions.jsonl` · `predictions.jsonl` ตาม schema กลาง (raw: `text` · `logprobs` · `completion_tokens`) | `ai/eval/` |
| FR-23 | `loadgen` closed-loop `stream: true` · `include_usage` · ขั้น N 1–512 · แบบ c1 · c2 · c3 และ Failover · เขียน `loadgen_raw.jsonl` (`t_first` = chunk แรกที่มีข้อความ · `stream_broken`) และ `summary.json` ด้วยนิยามของ `hw_checker` | `ai/loadgen/` |

---

## 2. Business Rules (BR) — G1–G12 และ R1–R4 (16 ข้อ)

ทุกกติกาที่มีตัวเลขมีค่าขอบ 3 จุด (ต่ำกว่า · เท่ากับ · สูงกว่าเส้น) · ข้อมูลทดสอบจริงอยู่ใน [TEST-DATA.md](TEST-DATA.md)

### 2.1 กติกากลาง

| รหัส | กติกา | ค่าขอบ 3 จุด |
|---|---|---|
| **BR-G1** ขนาดชุด | ชุดละ 1–30 รายการ · นอกช่วงคืนทั้งชุด | เส้นบน: 29 → รับ · **30 → รับ** · **31 → ปฏิเสธ** · เส้นล่าง: **0 → ปฏิเสธ** · 1 → รับ · 2 → รับ |
| **BR-G2** ขนาดรายการ | รูป JPG หรือ PNG (ตรวจ magic bytes และนามสกุล) ไม่เกิน 5 × 1024 × 1024 ไบต์ · มีรายการใดผิด คืนทั้งชุด · (ข้อความ 1–500 ตัวอักษร ใช้กับโจทย์ที่ส่งข้อความ เว็บนี้รับเฉพาะรูป) | 5,242,879 → รับ · **5,242,880 → รับ** · **5,242,881 → ปฏิเสธ** · ข้อความ (อ้างอิง): 0 → ปฏิเสธ · 500 → รับ · 501 → ปฏิเสธ · PDF → ปฏิเสธ |
| **BR-G3** งานด่วน | ติ๊ก "ด่วน" ได้ทั้งชุด · ชุดด่วนไม่เกิน 5 รายการ | 4 → รับ · **5 → รับ** · **6 → ปฏิเสธทั้งชุด** |
| **BR-G4** ลำดับ 4 : 1 | หยิบด่วนก่อนปกติ · ขณะมีปกติรอ หยิบด่วนติดกันได้ไม่เกิน 4 แล้วต้องหยิบปกติ · กลุ่มเดียวกันเรียงตามเวลาที่รับ · วัดจาก `data-seq` | ด่วนติดกัน **3 → ถัดไปเป็นด่วนได้** · **4 → ถัดไปต้องเป็นปกติ** · ไม่มีปกติรอ → ด่วนติดกัน 5 ขึ้นไปได้ |
| **BR-G5** ลองซ้ำ 3 ครั้ง | ไม่สำเร็จ (HTTP ≠ 200 · เกิน 60 วินาที · คำตอบแปลงเป็น JSON ไม่ได้) ส่งรวมไม่เกิน 3 ครั้ง · ครบ 3 → `ERROR` · ผู้ส่งงานส่งใหม่ได้ | **ล้ม 2 ครั้ง ครั้งที่ 3 สำเร็จ → ผลปกติ** · **ล้ม 3 ครั้ง → `ERROR`** · ไม่มีครั้งที่ 4 (`data-attempts` ≤ 3) · เวลา: 59 วินาที → ยังรอ · 60 วินาที → ไม่สำเร็จ |
| **BR-G6** เพดาน 429 | P = จำนวนรายการปกติ `QUEUED` + `PROCESSING` ทั้งระบบ · รับชุดปกติขนาด n เมื่อ P + n ≤ 200 · เกิน → 429 + `Retry-After` = max(60, ⌈(P + n − 200) ÷ 8⌉ × 60) · ชุดด่วนไม่นับและไม่ถูกปฏิเสธ | **199 → รับ** · **200 → รับ** · **201 → 429 `Retry-After: 60`** · ตัวอย่างสูตร: 208 → 60 · 209 → 120 · 230 → 240 |
| **BR-G7** ลำดับสถานะ | หลายเงื่อนไขใช้สถานะสูงสุด `INVALID` > `ALERT` > `WARN` > `OK` | `n934579_v65421_g1000000_m2` → `ALERT` · `n10000_v700_g0_m2` → `INVALID` · `n934579_v65421_g1000000_m1` → `WARN` |
| **BR-G8** การแก้ผล | ผู้ตรวจทานเท่านั้น · เหตุผล ≥ 10 ตัวอักษร · เก็บสถานะเดิม ผู้แก้ เวลา | **9 → ปฏิเสธ** · **10 → รับ** · **11 → รับ** |
| **BR-G9** อัตราปกติรายวัน | `OK ÷ (OK + WARN + ALERT) × 100` ปัดครึ่งขึ้นทศนิยม 1 ตำแหน่ง · ใช้สถานะหลังแก้ · ไม่นับ `INVALID` `ERROR` · ตัวหาร 0 → `NA` · วันตาม Asia/Bangkok ของเวลาส่ง | การปัด: 6.25 → 6.3 (1/16) · 43.75 → 43.8 (7/16) · 80.769… → 80.8 (21/26) · ตัวหาร 0 → `NA` · วัน: ส่ง 16:59:59 UTC → วันเดียวกัน · 17:00:00 UTC → วันถัดไป |
| **BR-G10** สีแดง | อัตราปกติ **ต่ำกว่า 80.0** → แดง | **79.9 → แดง** (107/134) · **80.0 → ไม่แดง** (4/5) · **80.1 → ไม่แดง** (109/136) · `NA` → ไม่แดง |
| **BR-G11** CSV | คอลัมน์ตามลำดับ `date,unit,total,ok,warn,alert,invalid,error,ok_rate` · 1 แถวต่อแผนก | — |
| **BR-G12** สิทธิ์ | ผู้ส่งงาน: ส่งและดูผลของแผนกตัวเอง · ผู้ตรวจทาน: ดูทุกแผนก แก้ผล ดูรายงาน · ผู้ดูแลระบบ: `/telemetry` อย่างเดียว · ไม่มีสิทธิ์ → `/login` หรือ 403 | — |

### 2.2 กติกาเฉพาะโจทย์ (R1–R4)

| รหัส | กติกา | ค่าขอบ 3 จุด (ชื่อไฟล์จำลอง → สถานะ) |
|---|---|---|
| **BR-R1** ยอดไม่ลงตัว | `net_c` · `vat_c` · `gross_c` ไม่เป็น `null` และ D > 1 → `ALERT` | เส้น D = 1: `n10000_v700_g10700_m0` (D 0) → `OK` · `n10000_v700_g10701_m0` (D 1) → `OK` · `n10000_v700_g10702_m0` (D 2) → `ALERT` · ด้านขาด: `n10000_v700_g10699_m0` (D 1) → `OK` · `n10000_v700_g10698_m0` (D 2) → `ALERT` |
| **BR-R2** ยอดสูง | `gross_c` ≥ 1,000,000 → อย่างน้อย `WARN` | `n934579_v65420_g999999_m0` → `OK` · `n934579_v65421_g1000000_m0` → `WARN` · `n934579_v65422_g1000001_m0` → `WARN` |
| **BR-R3** หัวใบไม่ครบ | M = 1 → อย่างน้อย `WARN` · M ≥ 2 → `ALERT` | `n10000_v700_g10700_m0` → `OK` · `n10000_v700_g10700_m1` → `WARN` · `n10000_v700_g10700_m2` → `ALERT` · (เพิ่ม `…_m3` · `…_m4` → `ALERT`) |
| **BR-R4** อ่านยอดรวมไม่ได้ | `gross_c` เป็น `null` หรือ ≤ 0 → `INVALID` | `n0_v0_g0_m0` (`null`) → `INVALID` · `n1_v0_g1_m0` → `OK` · `n2_v0_g2_m0` → `OK` · ยอดติดลบ (`"$ -5,00"` → −500) → `INVALID` (ทดสอบระดับ unit เพราะชื่อไฟล์จำลองแทนค่าติดลบไม่ได้) |

ไม่เข้ากติกาใด → `OK` · ชื่อไฟล์ไม่ตรงรูปแบบ (เช่น `scan.jpg`) → ค่าตั้งต้น `n10000_v700_g10700_m0` → `OK`

---

## 3. Non-Functional Requirements (NFR · 13 ข้อ)

| รหัส | หมวด | Requirement | ค่าที่วัด | วิธีวัด |
|---|---|---|---|---|
| NFR-01 | Performance (SLO) | p95 ของ `ttft_ms` | **≤ 3,000 ms** | `loadgen` stream ผ่าน NGINX · nearest-rank บนคำขอที่สำเร็จในช่วงวัด |
| NFR-02 | Performance (SLO) | p5 ของ `speed_tps` = (`completion_tokens` − 1) ÷ max(`t_end` − `t_first`, 0.001) | **≥ 15.0 token/วินาที** | เหมือนข้างบน |
| NFR-03 | Reliability (SLO) | error rate ต่อขั้น (HTTP ≠ 200 · timeout 60 วินาที · สตรีมขาดก่อน `[DONE]` · `completion_tokens` < 2) | **< 1%** | `loadgen_raw.jsonl` |
| NFR-04 | Quality | `acc_all` ของโมเดลที่เทรนบนชุดวัดผลลับ 26 ใบ | **≥ 80.0** (≥ 21 ใบ) | `predictions.jsonl` |
| NFR-05 | Quality | `acc_all` ของโมเดลที่เทรน − ของ Baseline (ไม่ใส่ adapter) | **≥ 5.0** จุด | `predictions.jsonl` เทียบ `baseline_predictions.jsonl` |
| NFR-06 | Availability | Failover: หยุด replica GPU 1 (พอร์ต 8002) ที่วินาทีที่ 30 ของการยิง N_f = max(1, ⌊ความจุ c3 × 0.5⌋) ผู้ใช้ 90 วินาที | error ช่วง [40, 90) = **0** | `failover_timeline.json` · `nginx_error.log` |
| NFR-07 | Throughput (โหมดจำลอง) | ชุด 30 รายการได้สถานะสุดท้ายครบ | **≤ 60 วินาที** | Playwright · `MOCK_DELAY_MS=200` |
| NFR-08 | Deployability | `cp .env.example .env && docker compose up -d --build` แล้ว `/api/health` ตอบ 200 | **≤ 600 วินาที** ไม่แก้ไฟล์ | fresh clone |
| NFR-09 | Security | เครื่องที่เช่ารับเฉพาะ `Authorization: Bearer <AI_API_KEY>` · เปิดออกอินเทอร์เน็ตเฉพาะพอร์ต 8080 · upstream เป็น `127.0.0.1` · ไม่มี key / token / `.env` / storage state ในทุก branch · ภาพหลักฐานเบลอ key อีเมล ยอดเครดิต | 0 ความลับใน `git log --all -p` | สแกนก่อนส่ง · curl ไม่มี key → 401 |
| NFR-10 | Data governance | ภาพชุดวัดผลลับไม่ออกนอกเครื่องที่เช่า · ไม่ใช้ split `test` 26 ใบในการเทรน เลือก checkpoint หรือปรับ prompt | 0 รายการซ้ำใน `split.json` (K6) | sha256 ของภาพ |
| NFR-11 | Training budget | ช่วง `train` บนเครื่องที่เช่า (หยุดเทรนเองที่ 50 นาทีเพื่อเผื่อเวลา) | **≤ 60 นาที** | `train-log.csv` · heartbeat (K5) |
| NFR-12 | Consistency | `image_size` · system prompt · `temperature 0` · `max_tokens 256` ชุดเดียวกันทั้งเทรน วัดผล Baseline โมเดลที่เทรน และ Serving | ค่าเดียวใน `train-config.json` และ `prompt.md` | ตรวจด้วยตา + สคริปต์อ่านค่าจากไฟล์เดียว |
| NFR-13 | Cost | ค่าเช่า GPU รวมทั้ง 2 ข้อ | ≤ 5.00 USD | `vast_billing.csv` · `cost.md` |

---

## 4. ตาราง User Story → Requirement

| User Story | ลำดับ | Requirement |
|---|---|---|
| US-01 เข้าสู่ระบบ | Must | FR-01 · BR-G12 |
| US-02 ส่งหลายใบ | Must | FR-02 · FR-03 · FR-04 · BR-G1 |
| US-03 คืนไฟล์ผิด | Must | FR-03 · BR-G2 |
| US-04 ชุดด่วน | Must | FR-02 · FR-03 · BR-G3 |
| US-05 ด่วนก่อนแต่ปกติไม่ค้าง | Must | FR-05 · BR-G4 |
| US-06 รับไม่ไหว | Must | FR-03 · BR-G6 · FR-13 |
| US-07 ใบไม่หาย | Must | FR-04 · FR-06 · BR-G5 · FR-17 |
| US-08 ข้อมูลกับสถานะ | Must | FR-07 · FR-09 |
| US-09 ยอดไม่ลงตัว | Must | FR-07 · FR-08 · BR-R1 |
| US-10 ยอดสูง | Must | FR-08 · BR-R2 · BR-G7 |
| US-11 หัวใบไม่ครบ | Must | FR-07 · FR-08 · BR-R3 |
| US-12 อ่านยอดรวมไม่ได้ | Must | FR-08 · BR-R4 · BR-G7 |
| US-13 เฉพาะแผนกตัวเอง | Must | FR-09 · BR-G12 |
| US-14 แก้ผล | Must | FR-10 · BR-G8 |
| US-15 รายงานรายวัน | Must | FR-11 · BR-G9 |
| US-16 สีแดง | Should | FR-11 · BR-G10 |
| US-17 CSV | Should | FR-12 · BR-G11 |
| US-18 telemetry | Must | FR-13 · FR-14 · BR-G12 |
| US-19 ตอบเร็ว | Should | FR-21 · FR-23 · NFR-01 · NFR-02 · NFR-03 |
| US-20 ความแม่น | Should | FR-20 · FR-22 · NFR-04 · NFR-05 · NFR-10 · NFR-11 · NFR-12 |
| US-21 API key และความลับ | Must | FR-18 · NFR-09 · NFR-10 |
| US-22 2 GPU และ Failover | Should | FR-18 · FR-21 · NFR-06 · NFR-13 |
| US-23 ความมั่นใจ | Could | FR-07 · FR-09 |

ทุกเรื่องที่เป็น Must มี Requirement อย่างน้อย 1 ข้อ · FR-14 · FR-15 · FR-16 · FR-19 รองรับการตรวจของผู้สอน (หมวด V)
