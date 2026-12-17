# PLAN · invoiceflow

**โจทย์:** สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · ป้ายเครื่อง hw-41b-ra2vua) ตาม ref/docs/DESIGN.md: เว็บ Next.js พอร์ต 3430 + PostgreSQL Outbox + Dispatcher + โหมดจำลอง (nginx least_conn + mock-ai-0/1 แบบ OpenAI-compatible) ที่ผ่าน V1–V17 · ชุด AI บนเครื่องเช่า 2 GPU: LoRA บน Qwen/Qwen3-VL-2B-Instruct ≤ 60 นาที · vLLM 1 replica ต่อ GPU (8001/8002) หลัง NGINX proxy_buffering off · eval/loadgen stream/failover · dashboard สดสำหรับ timelapse

วางแผนเมื่อ 18/12/2026 01:03 · MAX_AGENTS 6 · บัญชี cyolo1, yolo1, yolo2 · ตัวปรับเวลา k (ยังไม่มี calib.json → k=1)

> แผนนี้ยังไม่ได้รันจริง — KC-QUEST เลือกบัญชีจากโควตา แล้วจำลองเวลาตาม dependency

## 1) โควตาของแต่ละบัญชี

| บัญชี | แพลน | ใช้ไป 5 ชม. | ใช้ไปสัปดาห์ | headroom | รีเซ็ต/หมดอายุ (ชม.) | U | slot | ที่มา |
|---|---|---|---|---|---|---|---|---|
| cyolo1 | default | 20% | 0% | **80%** | 168.0 | 0.125 | 3 | สมมติ (--accounts) |
| yolo1 | default | 20% | 0% | **80%** | 168.0 | 0.125 | 3 | สมมติ (--accounts) |
| yolo2 | default | 20% | 0% | **80%** | 168.0 | 0.125 | 3 | สมมติ (--accounts) |

- ⚠ ทุกบัญชีเป็นค่าสมมติ (--accounts มี % ครบ) → ไม่ได้เรียก team.py check/quota

## 2) DAG + สกิล + บัญชี

![DAG](dag.png)

**สายวิกฤต:** B01 → B03 → B05 → B07 → B12 · ยาว 9.6M tok

## 3) ตารางแจกงาน (เหตุผล KC-QUEST ทุกบล็อก)

| บล็อก | สกิล | ชื่อ | ขนาด · c | รอ | rank | บัญชี (บทบาท) | เริ่ม–จบ (นาที) | เหตุผล KC-QUEST |
|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | โครงโปรเจกต์: docker compose · .env.example · Next.js scaffold · prompt.json | S · 0.6 | – | 9.6 | cyolo1 (ทำ) | 0.0–7.5 | ทำ: cyolo1 27.3 (U=0.125 F=0.002 S=0.784 S=0.7 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| B02 | 🖼️ image | โลโก้ InvoiceFlow (PNG) | S · 0.6 | – | 5.1 | cyolo1 (ทำ) | 0.0–7.5 | ทำ: cyolo1 18.8 (U=0.125 F=0.002 S=0.769 S=0.372 L=0.333) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| **B03** | 🧠 yolo | ฐานข้อมูล: schema · migration · seed 4 บัญชี · auth/session · ตรวจสิทธิ์ G12 | M · 1.5 | B01 | 9 | yolo1 (ทำ) | 7.5–20.0 | ทำ: yolo1 30.6 (U=0.125 F=0.005 S=0.761 S=0.938 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 30.6 |
| B04 | 🔍 review | แปลงคำตอบ (JSON · เซนต์ · M · D · logprob ของ gross · conf_pct) + rules R1–R4 + G7 + รายงาน + BUG_MODE | M · 1.5 | B01 | 9 | yolo2 (ทำ), cyolo1 (ตรวจ) | 7.5–25.6 | ทำ: yolo2 30.6 (U=0.125 F=0.005 S=0.761 S=0.938 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo1 26.7 <br> ตรวจ: cyolo1 18.7 (U=0.125 F=0.001 S=0.702 S=0.657 L=0.667) · 0.45M ≈ 5ชม. 1.17% / สัปดาห์ 0.15% |
| B09 | ⚙️ cyolo | GPU serving: vLLM 2 replica + nginx_gpu c1/c2/c3 | S · 0.6 | B01 | 3.6 | cyolo1 (ทำ) | 7.5–15.0 | ทำ: cyolo1 20.3 (U=0.125 F=0.002 S=0.753 S=0.262 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| B06 | ⚙️ cyolo | mock-ai OpenAI-compatible (stream + ไม่ stream) + nginx โหมดจำลอง | M · 1.5 | B01 | 3 | cyolo1 (ทำ) | 7.5–26.2 | ทำ: cyolo1 15.7 (U=0.125 F=0.005 S=0.714 S=0.218 L=0.333) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| **B05** | 🔍 review | ส่งชุด + Outbox + Dispatcher (G1–G6 · SKIP LOCKED · data-seq · ย่อภาพ · ลองซ้ำ · upstream_stats · test API) | L · 3 | B03, B04 | 7.5 | yolo1 (ทำ), cyolo1 (ตรวจ) | 25.6–61.9 | ทำ: yolo1 27.2 (U=0.125 F=0.01 S=0.683 S=0.781 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo2 27.2 <br> ตรวจ: cyolo1 20.1 (U=0.125 F=0.003 S=0.679 S=0.547 L=0.333) · 0.90M ≈ 5ชม. 2.34% / สัปดาห์ 0.29% |
| B08 | 🔍 review | สคริปต์เทรน LoRA Qwen3-VL-2B (seed · split.json · train-log ทุก step · val-log · หยุด 50 นาที · adapter.tar.gz) | L · 3 | B04 | 5.1 | yolo2 (ทำ), cyolo1 (ตรวจ) | 25.6–61.9 | ทำ: yolo2 23.4 (U=0.125 F=0.01 S=0.683 S=0.531 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo1 18.9 <br> ตรวจ: cyolo1 13.8 (U=0.125 F=0.003 S=0.656 S=0.372 L=0.667) · 0.90M ≈ 5ชม. 2.34% / สัปดาห์ 0.29% |
| B10 | 🧠 yolo | eval + loadgen stream + summary + failover (ตามนิยามของ hw_checker) | M · 1.5 | B04, B09 | 3 | yolo1 (ทำ) | 25.6–38.1 | ทำ: yolo1 16.1 (U=0.125 F=0.005 S=0.644 S=0.312 L=0.333) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 16.1 |
| **B07** | 🧠 yolo | หน้าเว็บ: login · submit · results + override · report + CSV · telemetry · build-stamp | L · 3 | B02, B05 | 4.5 | yolo2 (ทำ) | 61.9–86.9 | ทำ: yolo2 21.3 (U=0.125 F=0.01 S=0.605 S=0.469 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% · อันดับ 2 yolo1 20.7 |
| B11 | ⚙️ cyolo | dashboard สด + จับภาพทุก 20 วินาที + สร้าง MP4 | S · 0.6 | B08 | 2.1 | cyolo1 (ทำ) | 61.9–69.4 | ทำ: cyolo1 16.9 (U=0.125 F=0.002 S=0.64 S=0.153 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| **B12** | 🧠 yolo | รวมระบบ + ทดสอบโหมดจำลองตาม V1–V17 | M · 1.5 | B06, B07, B10, B11 | 1.5 | yolo1 (ทำ) | 86.9–99.4 | ทำ: yolo1 16.5 (U=0.125 F=0.005 S=0.605 S=0.156 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% · อันดับ 2 yolo2 15.9 |

## 4) Gantt แผน

![Gantt](gantt-plan.png)

## 5) รอบแจกงาน

| นาทีที่ | บล็อกที่เริ่ม |
|---|---|
| 0 | B01→cyolo1, B02→cyolo1 |
| 7.5 | B09→cyolo1, B06→cyolo1, B03→yolo1, B04→yolo2+cyolo1 |
| 25.6 | B05→yolo1+cyolo1, B08→yolo2+cyolo1, B10→yolo1 |
| 61.9 | B11→cyolo1, B07→yolo2 |
| 86.9 | B12→yolo1 |

## 6) สรุป

- บล็อก 12 · แจกได้ 12 · agent พร้อมกันสูงสุด 6/6
- เวลาประมาณ 99.4 นาที (แท่ง Gantt) · ไฟล์ผลของทีม: `/root/ai-accounts/plans/invoiceflow/app/`

ต่อไป: `dagplan.py export invoiceflow` → `dagplan.py run invoiceflow` → `dagplan.py report invoiceflow`

> **หมายเหตุสภาพแวดล้อม:** bind mount `/workspace` ของ container `multi-account` ชี้ไปโฟลเดอร์บน host ที่ถูกสร้างใหม่หลัง container เริ่ม จึงอ่านไม่ได้ · แผนนี้รันด้วย `DAGPLAN_DIR=/root/ai-accounts/plans` และ `MA_TEAM_DIR=/root/ai-accounts/.agent-team` โดยไม่หยุดหรือสร้าง container ใหม่ · ตอนวางแผนยังไม่มีบัญชีที่ล็อกอิน จึงใช้โควตาสมมติ `yolo1:80,yolo2:80,cyolo1:80` (Claude 2 · Codex 1)

---

## 7) บล็อกที่เสี่ยงที่สุด

### อันดับ 1: **B08 · สคริปต์เทรน LoRA Qwen3-VL-2B** (`review` · L 3.0M · **d5** · นาที 25.6–61.9)

1. **ทดสอบจริงได้ที่เดียวคือบนเครื่องเช่า:** เครื่องเราไม่มี GPU · ผิดตอนเทรนเท่ากับเสียทั้งเงิน (งบรวม $5) และเวลา 60 นาทีของช่วง `train` (K5) ซึ่งเริ่มใหม่ไม่ได้โดยไม่เสียหลักฐาน
2. **มีเงื่อนไขที่ผิดแล้วได้ 0 หลายข้อ:** ห้ามแตะ split `test` (K6) · `train-log.csv` ต้องมีทุก optimizer step และ `ts_utc` อยู่ในช่วง `train` · seed ตามสูตร (K2) · adapter ต้องโหลดใน vLLM `--lora-modules` ได้ ไม่เช่นนั้นระยะ C ทั้งหมดใช้ไม่ได้
3. **ความเข้ากันได้ของไลบรารี:** Qwen3-VL ต้องใช้ transformers/peft/vLLM รุ่นใหม่ที่เข้ากัน · ขนาดภาพ prompt และ `max_tokens` ต้องตรงกับตอน serving (NFR-12) ไม่เช่นนั้น `acc_all` ตก
4. **กระทบคะแนนมาก:** M1–M4 (14) และ C2b/C2c (3) ขึ้นกับบล็อกนี้

**มาตรการ:** `review` (Claude ทำ · Codex ตรวจ) · difficulty 5 · ต้องมีโหมด `--smoke` (4 ตัวอย่าง) ให้ซ้อมบนเครื่องเช่าในช่วง `setup` ก่อนเปลี่ยนเป็น `train` · หยุดเองที่ 50 นาที · ใช้ `ai/common/answer.py` ตัวเดียวกับ eval คิด `acc_all` บน validation

### อันดับ 2: **B05 · Outbox + Dispatcher** — ยาวที่สุดบนสายวิกฤต `B01 → B03 → B05 → B07 → B12` · รวม G4 G5 G6 การย่อภาพ และการถือว่า JSON เสียเป็นความล้มเหลวของ G5 · กระทบ V8–V11 V15 V16

---

## 8) What-if: บัญชีหนึ่งโควตาหมด

รัน `dagplan.py plan invoiceflow --accounts …` จริงบน `blocks.json` ชุดเดียวกัน:

| กรณี | `--accounts` | แจกได้ | agent พร้อมกัน | เวลาตามแผน | ผล |
|---|---|---|---|---|---|
| แผนหลัก | `yolo1:80,yolo2:80,cyolo1:80` | 12/12 | 6/6 | **99.4 นาที** | — |
| **What-if 1: `yolo2` หมด** | `yolo1:80,yolo2:0,cyolo1:80` | 12/12 | 6/6 | **99.4 นาที** | งาน Claude ทั้งหมด (B03 B04 B05 B07 B08 B10 B12) ไปที่ `yolo1` · เวลาเท่าเดิมเพราะงานฝั่ง Claude ที่ขนานกันได้ไม่เกิน 3 slot ของ `yolo1` · แต่ `yolo1` ใช้โควตา 5 ชม. ราวเท่าตัว และ B08 (d5 · opus/max) กินโควตามากที่สุด |
| What-if 2: `cyolo1` หมด | `yolo1:80,yolo2:80,cyolo1:0` | **0/12** | 0 | — | **จุดล้มจุดเดียว:** Codex มีบัญชีเดียว และ B01 (รากของ DAG) เป็น `cyolo` · ผู้ตรวจของ B04 B05 B08 ก็เป็น Codex |

**แผนรับมือ**
- กรณี 1: export ส่งเป็นฝั่ง `yolo` ให้ agent-team ย้ายบัญชีเอง · เฝ้า `team.py quota` · ถ้า `yolo1` ใกล้ 80% ให้รัน B08 ก่อนบล็อกอื่นของ Claude
- กรณี 2: ตรวจ `team.py check` ก่อนรัน · ถ้า `cyolo1` ไม่พร้อม: ล็อกอิน `cyolo2` เพิ่ม หรือแก้ B01 B06 B09 B11 เป็น `yolo` · B02 ใช้โลโก้ทำมือ · ผู้ตรวจ `review` เป็น `gyolo` แล้ว `plan` ใหม่
- บล็อกที่ทีมทำไม่เสร็จ (`failed`/`blocked`) ทำต่อด้วย Claude Code บน host และบันทึกใน `REPORT.md`
