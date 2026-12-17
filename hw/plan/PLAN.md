# PLAN · invoiceflow

**โจทย์:** สร้างระบบ InvoiceFlow (โจทย์ 3 · แทร็ก B · ป้ายเครื่อง hw-41b-ra2vua) ตาม ref/docs/DESIGN.md: เว็บ Next.js พอร์ต 3430 + PostgreSQL Outbox + Dispatcher + โหมดจำลอง (nginx least_conn + mock-ai-0/1 แบบ OpenAI-compatible) ที่ผ่าน V1–V17 · ชุด AI บนเครื่องเช่า 2 GPU: LoRA บน Qwen/Qwen3-VL-2B-Instruct ≤ 60 นาที · vLLM 1 replica ต่อ GPU (8001/8002) หลัง NGINX proxy_buffering off · eval/loadgen stream/failover · dashboard สดสำหรับ timelapse

วางแผนเมื่อ 18/12/2026 01:44 · MAX_AGENTS 6 · บัญชี cyolo1, yolo1 · ตัวปรับเวลา k (ยังไม่มี calib.json → k=1)

> แผนนี้ยังไม่ได้รันจริง — KC-QUEST เลือกบัญชีจากโควตา แล้วจำลองเวลาตาม dependency

## 1) โควตาของแต่ละบัญชี

| บัญชี | แพลน | ใช้ไป 5 ชม. | ใช้ไปสัปดาห์ | headroom | รีเซ็ต/หมดอายุ (ชม.) | U | slot | ที่มา |
|---|---|---|---|---|---|---|---|---|
| cyolo1 | plus | 28% | 42% | **58%** | 143.5 | 0.143 | 3 | team.py quota |
| yolo1 | default | 0% | 36% | **64%** | 143.3 | 0.143 | 3 | team.py quota |


## 2) DAG + สกิล + บัญชี

![DAG](dag.png)

**สายวิกฤต:** B01 → B03 → B05 → B07 → B12 · ยาว 9.6M tok

## 3) ตารางแจกงาน (เหตุผล KC-QUEST ทุกบล็อก)

| บล็อก | สกิล | ชื่อ | ขนาด · c | รอ | rank | บัญชี (บทบาท) | เริ่ม–จบ (นาที) | เหตุผล KC-QUEST |
|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | โครงโปรเจกต์: docker compose · .env.example · Next.js scaffold · prompt.json | S · 0.6 | – | 9.6 | cyolo1 (ทำ) | 0.0–7.5 | ทำ: cyolo1 26.8 (U=0.143 F=0.003 S=0.704 S=0.7 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| B02 | 🖼️ image | โลโก้ InvoiceFlow (PNG) | S · 0.6 | – | 5.1 | cyolo1 (ทำ) | 0.0–7.5 | ทำ: cyolo1 18.4 (U=0.143 F=0.003 S=0.689 S=0.372 L=0.333) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| **B03** | 🧠 yolo | ฐานข้อมูล: schema · migration · seed 4 บัญชี · auth/session · ตรวจสิทธิ์ G12 | M · 1.5 | B01 | 9 | yolo1 (ทำ) | 7.5–20.0 | ทำ: yolo1 34.4 (U=0.143 F=0.008 S=0.961 S=0.938 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| B04 | 🔍 review | แปลงคำตอบ (JSON · เซนต์ · M · D · logprob ของ gross · conf_pct) + rules R1–R4 + G7 + รายงาน + BUG_MODE | M · 1.5 | B01 | 9 | yolo1 (ทำ), cyolo1 (ตรวจ) | 7.5–25.6 | ทำ: yolo1 30.4 (U=0.143 F=0.008 S=0.922 S=0.938 L=0.333) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% <br> ตรวจ: cyolo1 25.8 (U=0.143 F=0.003 S=0.677 S=0.657 L=0.0) · 0.45M ≈ 5ชม. 1.17% / สัปดาห์ 0.15% |
| B09 | ⚙️ cyolo | GPU serving: vLLM 2 replica + nginx_gpu c1/c2/c3 | S · 0.6 | B01 | 3.6 | cyolo1 (ทำ) | 7.5–15.0 | ทำ: cyolo1 16.3 (U=0.143 F=0.003 S=0.661 S=0.262 L=0.333) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| B06 | ⚙️ cyolo | mock-ai OpenAI-compatible (stream + ไม่ stream) + nginx โหมดจำลอง | M · 1.5 | B01 | 3 | cyolo1 (ทำ) | 7.5–26.2 | ทำ: cyolo1 11.8 (U=0.143 F=0.009 S=0.622 S=0.218 L=0.667) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| **B05** | 🔍 review | ส่งชุด + Outbox + Dispatcher (G1–G6 · SKIP LOCKED · data-seq · ย่อภาพ · ลองซ้ำ · upstream_stats · test API) | L · 3 | B03, B04 | 7.5 | yolo1 (ทำ), cyolo1 (ตรวจ) | 25.6–61.9 | ทำ: yolo1 30.4 (U=0.143 F=0.015 S=0.844 S=0.781 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% <br> ตรวจ: cyolo1 19.7 (U=0.143 F=0.005 S=0.599 S=0.547 L=0.333) · 0.90M ≈ 5ชม. 2.34% / สัปดาห์ 0.29% |
| B08 | 🔍 review | สคริปต์เทรน LoRA Qwen3-VL-2B (seed · split.json · train-log ทุก step · val-log · หยุด 50 นาที · adapter.tar.gz) | L · 3 | B04 | 5.1 | yolo1 (ทำ), cyolo1 (ตรวจ) | 25.6–61.9 | ทำ: yolo1 22.2 (U=0.143 F=0.016 S=0.766 S=0.531 L=0.333) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% <br> ตรวจ: cyolo1 13.4 (U=0.143 F=0.005 S=0.576 S=0.372 L=0.667) · 0.90M ≈ 5ชม. 2.34% / สัปดาห์ 0.29% |
| B10 | 🧠 yolo | eval + loadgen stream + summary + failover (ตามนิยามของ hw_checker) | M · 1.5 | B04, B09 | 3 | yolo1 (ทำ) | 25.6–38.1 | ทำ: yolo1 14.8 (U=0.143 F=0.008 S=0.727 S=0.312 L=0.667) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |
| **B07** | 🧠 yolo | หน้าเว็บ: login · submit · results + override · report + CSV · telemetry · build-stamp | L · 3 | B02, B05 | 4.5 | yolo1 (ทำ) | 61.9–86.9 | ทำ: yolo1 22.8 (U=0.143 F=0.016 S=0.649 S=0.469 L=0.0) · 3.00M ≈ 5ชม. 7.8% / สัปดาห์ 0.98% |
| B11 | ⚙️ cyolo | dashboard สด + จับภาพทุก 20 วินาที + สร้าง MP4 | S · 0.6 | B08 | 2.1 | cyolo1 (ทำ) | 61.9–69.4 | ทำ: cyolo1 16.5 (U=0.143 F=0.003 S=0.56 S=0.153 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| **B12** | 🧠 yolo | รวมระบบ + ทดสอบโหมดจำลองตาม V1–V17 | M · 1.5 | B06, B07, B10, B11 | 1.5 | yolo1 (ทำ) | 86.9–99.4 | ทำ: yolo1 17.4 (U=0.143 F=0.008 S=0.61 S=0.156 L=0.0) · 1.50M ≈ 5ชม. 3.9% / สัปดาห์ 0.49% |

## 4) Gantt แผน

![Gantt](gantt-plan.png)

## 5) รอบแจกงาน

| นาทีที่ | บล็อกที่เริ่ม |
|---|---|
| 0 | B01→cyolo1, B02→cyolo1 |
| 7.5 | B03→yolo1, B04→yolo1+cyolo1, B09→cyolo1, B06→cyolo1 |
| 25.6 | B05→yolo1+cyolo1, B08→yolo1+cyolo1, B10→yolo1 |
| 61.9 | B07→yolo1, B11→cyolo1 |
| 86.9 | B12→yolo1 |

## 6) สรุป

- บล็อก 12 · แจกได้ 12 · agent พร้อมกันสูงสุด 6/6
- เวลาประมาณ 99.4 นาที (แท่ง Gantt) · ไฟล์ผลของทีม: `/root/ai-accounts/plans/invoiceflow/app/`

ต่อไป: `dagplan.py export invoiceflow` → `dagplan.py run invoiceflow` → `dagplan.py report invoiceflow`

> **หมายเหตุสภาพแวดล้อม:** bind mount `/workspace` ของ container `multi-account` ชี้ไปโฟลเดอร์บน host ที่ถูกสร้างใหม่หลัง container เริ่ม จึงอ่านไม่ได้ · แผนนี้รันด้วย `DAGPLAN_DIR=/root/ai-accounts/plans` และ `MA_TEAM_DIR=/root/ai-accounts/.agent-team` (อยู่ใน volume ของบัญชี) โดยไม่หยุดหรือสร้าง container ใหม่ · ไฟล์แผนคัดลอกกลับมาที่ `hw/plan/`
>
> **บัญชีจริง (team.py check 2026-12-18 01:42):** `yolo1` (Claude · ใช้ไปสัปดาห์ 36%) · `cyolo1` (Codex) พร้อม · `yolo2` ล็อกอินด้วยบัญชี Claude เดียวกับ `yolo1` จึง**ไม่ใส่ในแผน** (โควตาเป็นของบัญชี ใส่ซ้ำจะทำให้ KC-QUEST คิดว่ามีโควตาสองเท่า) · ครั้งแรกที่รัน `team.py check` ล้มที่ cyolo1 เพราะยังไม่มี `models_cache.json` จึงรัน `cyolo1 exec` 1 ครั้งให้สร้างไฟล์ก่อน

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

---

## 8) What-if: บัญชีหนึ่งโควตาหมด

รัน `dagplan.py plan invoiceflow --accounts …` จริงบน `blocks.json` ชุดเดียวกัน:

| กรณี | `--accounts` | แจกได้ | agent พร้อมกัน | เวลาตามแผน | ผล |
|---|---|---|---|---|---|
| แผนหลัก (โควตาจริง) | `yolo1,cyolo1` | 12/12 | 6/6 | **99.4 นาที** | — |
| **What-if 1: `yolo1` เหลือโควตา 15%** | `yolo1:15,cyolo1:80` | **6/12** | 3/6 | 38.1 นาที | KC-QUEST จองโควตาของ `yolo1` ให้บล็อกที่ rank สูงก่อน แล้วโควตาไม่พอสำหรับ B07 · B11 · B12 → บล็อกเหล่านี้ถูก block |
| What-if 2: `yolo1` หมด | `yolo1:0,cyolo1:80` | 4/12 | 2/6 | 26.2 นาที | ทำได้เฉพาะ B01 B02 และบล็อก cyolo ที่ไม่ต้องรอฝั่ง Claude · บล็อก yolo/review ทั้งหมดถูก block |
| What-if 3: `cyolo1` หมด | `yolo1:80,cyolo1:0` | **0/12** | 0 | — | **จุดล้มจุดเดียว:** B01 (รากของ DAG) เป็น `cyolo` และผู้ตรวจของบล็อก `review` ต้องเป็น Codex |
| (เทียบ) แผนเดิมที่สมมติ Claude 2 บัญชี | `yolo1:80,yolo2:80,cyolo1:80` | 12/12 | 6/6 | 99.4 นาที | บัญชี Claude ที่ 2 แทบไม่ย่นเวลา เพราะงานฝั่ง Claude ที่ขนานกันได้ไม่เกิน 3 slot ของบัญชีเดียว · ได้ประโยชน์แค่โควตาสำรอง |

**แผนรับมือ**
- ก่อนรัน: `team.py check` และ `team.py quota` · ระหว่างรันเฝ้า session % ของ `yolo1` · ถ้าเกิน 70% ให้หยุดรับบล็อกใหม่แล้วรอรีเซ็ต 5 ชม. หรือทำบล็อกที่เหลือด้วย Claude Code บน host
- `yolo1` หมด (What-if 1–2): บล็อกที่ถูก block ทำต่อด้วย Claude Code บน host จาก `blocks.json` เดียวกัน และบันทึกใน `REPORT.md` ว่าบล็อกใดไม่ได้มาจากทีม
- `cyolo1` หมด (What-if 3): ล็อกอิน `cyolo2` ด้วยบัญชี Codex อื่น หรือแก้ B01 B06 B09 B11 เป็น `yolo` · B02 ใช้โลโก้ทำมือ · agent-team รองรับเฉพาะ Claude (`yoloN`) และ Codex (`cyoloN`) จึงไม่มีผู้ตรวจค่ายที่ 3: บล็อก `review` ต้องรอโควตา Codex รีเซ็ต แล้ว `plan` ใหม่
