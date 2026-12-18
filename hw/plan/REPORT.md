# REPORT · invoiceflow

**run:** `invoiceflow-20261218-035211` · `/root/ai-accounts/.agent-team/invoiceflow-20261218-035211` · โจทย์: สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · ป้ายเครื่อง hw-41b-ra2vua) ตาม ref/docs/DESIGN.md: เว็บ Next.js พอร์ต 3430 + PostgreSQL Outbox + Dispatcher + โหมดจำลอง (nginx least_conn + mock-ai-0/1 แบบ OpenAI-compatible) ที่ผ่าน V1–V17 · ชุด AI บนเครื่องเช่า 2 GPU: LoRA บน Qwen/Qwen3-VL-2B-Instruct ≤ 60 นาที · vLLM 1 replica ต่อ GPU (8001/8002) หลัง NGINX proxy_buffering off · eval/loadgen stream/failover · dashboard สดสำหรับ timelapse

## ตารางบล็อก (แผน vs จริง)

| บล็อก | สกิล | บัญชีแผน | บัญชีจริง | นาทีแผน | นาทีจริง | tokens (ไม่รวม cache read) | ครั้ง | สถานะ | ไฟล์ผล |
|---|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 2.13 | 25,266 | 1 | ok | ✅ docker-compose.yml |
| B02 | 🖼️ image | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 0.72 | 8,215 | 1 | ok | ✅ web/public/logo.png |
| **B03** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 7.22 | 125,212 | 1 | ok | ✅ web/lib/db.ts |
| B04 | 🔍 review | yolo1(ทำ), cyolo1(ตรวจ) | yolo1(ทำ), cyolo1(ตรวจ) | 18.12 | 19.40 | 512,500 | 4 | ok | ✅ web/lib/rules.ts |
| **B05** | 🔍 review | yolo1(ทำ), cyolo1(ตรวจ) | yolo1(ทำ), cyolo1(ตรวจ) | 36.25 | 6.52 | 856,230 | 8 | ok | ✅ web/lib/dispatcher.ts |
| B06 | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 18.75 | 3.82 | 35,447 | 1 | ok | ✅ mock-ai/main.py |
| **B07** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 25.00 | 13.87 | 223,002 | 1 | ok | ✅ web/app/results/page.tsx |
| B08 | 🔍 review | yolo1(ทำ), cyolo1(ตรวจ) | yolo1(ทำ), cyolo1(ตรวจ) | 36.25 | 14.73 | 1,970,263 | 9 | ok | ✅ ai/train/train.py |
| B09 | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 1.48 | 29,337 | 1 | ok | ✅ ai/serve/run_replica.sh |
| B10 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 25.43 | 324,564 | 1 | ok | ✅ ai/loadgen/loadgen.py |
| B11 | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 6.15 | 50,474 | 1 | ok | ✅ dashboard/capture.py |
| **B12** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 12.85 | 170,737 | 1 | ok | ✅ TEST.md |

- tokens รวมของบล็อก **4,331,247** = ผลรวมจาก ledger ของ run (30 การเรียก) **4,331,247** ✅ ตรงกัน
- การเรียกที่ไม่ใช่บล็อก (ตรวจความพร้อม ฯลฯ): 0 ครั้ง · 0 tokens (ไม่นับในตาราง)
- เวลารวม: แผน 99.4 นาที · จริง 393.0 นาที
- บล็อกเสร็จ 12/12

## ภาพ

![Gantt จริง](gantt-actual.png)

![แผน vs จริง](compare.png)

## ความต่างระหว่างแผนกับของจริง

- บัญชีจริงตรงกับแผนทุกบล็อก
- (export ส่งเป็นฝั่ง yolo/cyolo ไม่ผูกบัญชี เพื่อให้ failover ของ agent-team ทำงาน → agent-team เลือกบัญชีในฝั่งเองตามโหลด/โควตา ดู references/run.md)
- event worker_switch: B05#r1 cyolo1→ cyolo1 ล้มเพราะ limit
- event worker_switch: B08#r1 cyolo1→ cyolo1 ล้มเพราะ limit

## ตัวปรับเวลา k (calib.json)

`/root/ai-accounts/plans/calib.json`: {"cyolo": 0.3293, "image": 0.0956, "yolo": 0.9499, "review": 0.4485}

k = นาทีจริง ÷ นาทีแผน (ก่อนคูณ k) แยกตามสกิล · `plan` ครั้งถัดไปคูณเวลาแต่ละบล็อกด้วย k ของสกิลนั้น

## บล็อกที่เบี่ยงจากแผนมากที่สุด

| อันดับ | บล็อก | แผน | จริง | ต่าง | สาเหตุ |
|---|---|---|---|---|---|
| 1 (นาฬิกาจริง · token) | **B08** LoRA train.py (review) | 36.3 นาที · 1 รอบตรวจ | ทำ 5 ครั้ง ตรวจ 5 ครั้ง (รวม 2 ครั้งที่ติดโควตา) · นาฬิกาจริง ~140 นาที (04:14–05:07 · 08:16–09:30 · 09:51–10:06) · **1,970,263 tokens (45% ของทั้ง run)** | ×3.9 เวลา · บล็อกเดียวที่ได้ `bad_output` | ครั้งแรก agent รัน Qwen3-VL-2B ขนาดจริงบน CPU เพื่อพิสูจน์ จึงเกิน `timeout` 2,400 s → แก้ prompt ด้วย `--set` (ห้ามรันโมเดลจริงบน CPU · ใช้ mock · ≤ 35 นาที · timeout 3,600) · รอบถัดมาผู้ตรวจ Codex ส่งกลับ 2 รอบเรื่องเวลา 50 นาทีที่ยังเกินได้เมื่อ prefill ช้า และการแพ็ก checkpoint ที่ validation ไม่ครบ → `max_rounds=2` หมด → resume พร้อมแนบข้อค้นพบของผู้ตรวจและ `max_rounds=3` → `APPROVED` (เริ่มแพ็กที่ 2,724 s · validation ไม่ครบ = exit 3 ไม่แพ็ก) |
| 2 (เวลา agent) | **B10** eval/loadgen/summary/failover | 12.5 นาที | **25.4 นาที** | **+103%** | เหมือนแทร็ก A: agent สร้าง mock + nginx จริงแล้วยิง loadgen/failover ครบขั้น เวลาเป็นเวลารอโหลดตามนิยามการวัด ไม่ใช่เวลาคิด แผนคิดจาก token จึงประเมินต่ำ |

**สิ่งที่ปรับให้แผนครั้งถัดไป:** k ใหม่ใน `calib.json` (yolo 0.95 · review 0.45 · cyolo 0.33) · บล็อก ML ที่ต้องพิสูจน์บน GPU ต้องเขียนใน prompt ตั้งแต่แรกว่าห้ามรันโมเดลจริงบน CPU และให้ทดสอบด้วยนาฬิกาจำลอง · บล็อก `review` ที่โค้ดซับซ้อนตั้ง `max_rounds=3`

## ประวัติการรันจริง (1 run · resume 3 ครั้ง)

| ช่วง (Asia/Bangkok) | สิ่งที่เกิด | ผล |
|---|---|---|
| 03:52–05:07 | `dagplan.py run invoiceflow` → run `invoiceflow-20261218-035211` | B01–B04 · B06 · B09 · B10 ok · B08 worker ครั้งแรก timeout 2,400 s และ B05 ไม่ผ่านผู้ตรวจ 2 รอบ → 04:56 รันใหม่ด้วย `--set` (B08 prompt/timeout 3,600 · B05 `max_rounds=3`) · 05:07 ผู้ตรวจ B05/B08 (cyolo1) ติด `usage limit` → B05 B08 failed · B07 B11 B12 blocked |
| 08:16–09:30 | resume ครั้งที่ 1 (`--resume … --recheck`) หลังโควตา Codex รีเซ็ต | B05 `APPROVED` · B07 ok · B08 ไม่ผ่านผู้ตรวจ 2 รอบ → `bad_output` · B11 B12 blocked |
| 09:51–10:26 | resume ครั้งที่ 2: `--set B08.prompt=<เดิม + ข้อค้นพบ r2 ของ Codex>` · `--set B08.max_rounds=3` | B08 `APPROVED` รอบ 1 · B11 ok · B12 ok → **12/12** |

ตลอด run มีบัญชี Codex บัญชีเดียว (cyolo1) จึงเกิด What-if 3 ของ PLAN.md §8 จริง: เมื่อ cyolo1 ติดโควตา บล็อก `review` ทุกบล็อกต้องรอ (05:07–08:16 · ~3 ชั่วโมง) ไม่ย้ายผู้ตรวจไปฝั่ง Claude เพราะผู้ตรวจต้องต่างค่ายจากผู้ทำ · เวลารอนี้**ไม่อยู่**ในคอลัมน์ "นาทีจริง" (นับเฉพาะเวลาที่ agent ทำงาน)

## ตรวจซ้ำบนเครื่อง host (ไม่ใช่ agent)

2026-12-18 ~10:35 คัดลอก `app/` มาที่ `hw/app/` แล้วรันบน Docker Desktop ของเครื่องเรา: `cp .env.example .env && docker compose up -d --build` → `/api/health` = 200 · `python scripts/smoke.py` → **95/95 passed** · `python scripts/smoke.py --only failover` → **6/6 passed** (หยุด mock-ai-1 แล้วทุกงานไป :8001 · start แล้ว :8002 กลับมา up) · build-stamp เป็นเวลา UTC ปัจจุบันของเซิร์ฟเวอร์อยู่แล้ว (เรียก 2 ครั้งห่าง 2 วินาทีได้เวลาต่างกัน) จึงไม่ต้องแก้แบบแทร็ก A · ใส่ commit จริงด้วย `GIT_SHA=$(git rev-parse HEAD) docker compose up -d --build` · จบแล้ว `down -v` และลบ `.env`
