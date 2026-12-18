# PROMPTS

พรอมต์ทุกขั้นที่ใช้จริง (เรียงตามรหัสขั้น A1 → E3)

เครื่องมือ: Claude Code (Claude Opus 5.5) · ไฟล์อ้างอิงที่ให้ AI อ่าน: `05_Final_Homework/README.md` (โจทย์กลาง) · `05_Final_Homework/problems/03_invoiceflow.md` (ไฟล์โจทย์) · `05_Final_Homework/example/A_sitefleet/docs/` (รูปแบบเอกสาร) · เอกสารระยะ A ของแทร็ก A ใน `cwn-id41-track-a` (ใช้โครงเดียวกันในส่วนกติกากลาง)

## ระยะ A · Requirement และ Design (2026-12-18)

### A0 · พรอมต์เริ่มระยะ

```text
start phase a
```

(ต่อจากแผนที่ตกลงไว้: ทำ Phase A ของ BloodCount ก่อน แล้ว InvoiceFlow · ตรวจทุกค่าขอบกับไฟล์โจทย์ · เก็บพรอมต์ใน hw/PROMPTS.md)

### A1 · User Story

```text
อ่านบทสัมภาษณ์ลูกค้าหัวข้อ 1.1 ของ problems/03_invoiceflow.md แล้วเขียน hw/docs/USER-STORIES.md
- อย่างน้อย 15 เรื่อง (ตั้งเป้า 18+) ทุกเรื่องมี Must / Should / Could
- ผู้ใช้ในเรื่องต้องเป็น 1 ใน 3 บทบาทของโจทย์เท่านั้น: ผู้ส่งงาน · ผู้ตรวจทาน · ผู้ดูแลระบบ
- ทุกเรื่องอ้างบทพูดจริงพร้อมเลขบรรทัดของไฟล์โจทย์ และมีเกณฑ์ยอมรับที่เป็นตัวเลขตรงกับโจทย์
- ระบุสิ่งที่อยู่นอกขอบเขต (PDF · รายการสินค้าทีละบรรทัด)
```

### A2 · Requirement

```text
เขียน hw/docs/REQUIREMENTS.md
- FR ครอบคลุมเว็บ · Outbox · Dispatcher · การแปลงคำตอบเป็น answer (เซนต์ · M · D · conf_pct จาก logprob) · mock แบบ OpenAI-compatible · NGINX · สคริปต์เทรน/serve/eval/loadgen
- BR ครบ 16 ข้อ: G1–G12 และ R1–R4 · ค่าขอบ 3 จุดตรงกับตารางค่าขอบของโจทย์ (รวม D 2 ด้านขาด g10698)
- NFR ≥ 6 ข้อ: TTFT p95 ≤ 3000 ms · speed p5 ≥ 15.0 tok/s · error < 1% · acc_all ≥ 80.0 · ดีกว่า Baseline ≥ 5.0
- ตาราง User Story → Requirement ทุกเรื่อง Must มี Requirement
- คำนวณจำนวนรายการที่ได้ 79.9 · 80.0 · 80.1 และการแปลงเซนต์ด้วยสคริปต์
```

### A3 · Design

```text
เขียน hw/docs/DESIGN.md
- Mermaid 4 ภาพ (Architecture · ER · Sequence · State) ที่ GitHub แสดงผลได้ (render ทดสอบก่อน commit)
- API contract Dispatcher ↔ NGINX ↔ vLLM แบบ /v1/chat/completions: request (ภาพย่อด้วย image_size · temperature 0 · max_tokens 256 · logprobs) · response · error · วิธีหา token ของค่า gross เพื่อคิด conf_pct
- NGINX ของ hw-41b-ra2vua: least_conn · proxy_buffering off · failover · ไม่มี key จริง
- Outbox / Dispatcher ของ G3 · G4 · G5 · G6 (JSON เสียนับเป็นไม่สำเร็จตาม G5)
- ข้อกำหนดของเว็บเพื่อการตรวจครบ 5 ส่วน · mock ต้องทำ fail2 ได้แม้คำขอซ้ำไปตก mock คนละตัว
```

### A4 · Test Data และ BUG_MODE

```text
เขียน hw/docs/TEST-DATA.md: ค่าขอบทุกจุดของ R1–R4 · G7 · ค่าตั้งต้น · การแปลงยอดเงิน · กติกากลาง (รวมชุดรายงานที่ได้ 79.9 · 80.0 · 80.1) · ORDER 10 รายการแรกและ SEED
เขียน hw/docs/BUGS-SECRET.md: BUG_MODE=1 ผิด 3 กติกาที่ค่าขอบ (R1 เส้น D 1 · R2 เส้น 1,000,000 · G6 เส้น 200)
ตรวจด้วยสคริปต์ว่า BUG_MODE=0 ผ่านตารางค่าขอบ และ BUG_MODE=1 ผิดเฉพาะจุดที่ตั้งใจ
```

## ระยะ B · Planning และ Build

### B1 · blocks.json

```text
แตกงานสร้างระบบตาม hw/docs/DESIGN.md เป็น 12 บล็อกใน hw/plan/blocks.json ตามรูปแบบของสกิล dag-planner
- ใช้ ≥ 4 สกิล (cyolo · image · yolo · review) · มีบล็อก review ≥ 1 (งานเสี่ยง: rules · dispatcher · train script ให้ค่ายหนึ่งทำ อีกค่ายตรวจ)
- depends_on เฉพาะที่ต้องรอไฟล์จริง · บล็อกสุดท้าย exclusive รวมระบบและทดสอบ V1–V17
- done ของทุกบล็อกต้องตรวจได้ (อ้างหัวข้อใน DESIGN / TEST-DATA / BUGS-SECRET)
- ระบุไฟล์ทั้งหมดที่แต่ละบล็อกเป็นเจ้าของ ไม่ทับกัน ครอบคลุมโครงโค้ดใน DESIGN §8
```

### B2 · PLAN · DAG · Gantt · What-if

```text
รัน dagplan.py dag invoiceflow แล้ว plan invoiceflow --accounts ด้วยบัญชีที่พร้อมจริงจาก team.py check
บอกบล็อกที่เสี่ยงที่สุดพร้อมเหตุผลอ้างสายวิกฤตและผลต่อคะแนน
What-if: รัน plan ซ้ำโดยตั้งโควตาของบัญชีหนึ่งเป็น 0 / 15% แล้วเทียบจำนวนบล็อกที่แจกได้และเวลา · เขียนแผนรับมือ
```

### B3 · รันทีมจริง และรายงาน

```text
dagplan.py export invoiceflow → patchgraph.py invoiceflow (แก้บรรทัด "เขียนเฉพาะ <output>" ให้ชี้รายการไฟล์ของบล็อก) → dagplan.py run invoiceflow --detach
เฝ้า team.py status · บล็อกที่ล้มเพราะโควตาให้ team.py run graph.json --resume <run_id> หลังโควตารีเซ็ต
จบแล้ว dagplan.py report invoiceflow · คัดลอก app/ · โฟลเดอร์ run ของ agent-team · REPORT.md · gantt-actual.png
ตรวจซ้ำบนเครื่อง host: cp .env.example .env && docker compose up -d --build แล้ว scripts/smoke.py
เขียนใน REPORT.md: บล็อกที่เบี่ยงจากแผนมากที่สุดและสาเหตุ · ประวัติทุก run ที่รันจริง
```

พรอมต์เสริมที่ใช้ระหว่าง run (ผ่าน `team.py run graph.json --resume invoiceflow-20261218-035211 --set …`):

```text
B08.prompt += ห้ามรัน Qwen ขนาดจริงบน CPU (ใช้โมเดลจิ๋ว/mock) · ทำให้เสร็จใน ≤ 35 นาที · B08.timeout=3600 · B05.max_rounds=3
B08.prompt += [รอบแก้จากผลตรวจ Codex r2] แก้เฉพาะ 2 ข้อที่ผู้ตรวจค้าง: (1) best() เลือกเฉพาะ checkpoint ที่ validation ครบ 50 ใบ ·
  ไม่มีเลย = exit ≠ 0 ไม่แพ็ก (2) ประมาณเวลา prefill+decode ก่อนเรียก generate() ทุกครั้ง · เคสจำลอง micro_s=12.5 loss_s=14 prefill_s=100
  ต้องเริ่มแพ็กก่อนวินาที 2910 · เพิ่ม unit test นาฬิกาจำลอง · B08.max_rounds=3
```

## ระยะ M · Model Training (บนเครื่องเช่า Vast.ai 66541320 · 2 × RTX 3090 · California)

### M1 · setup

```text
เช่า 2 GPU ราคาต่ำกว่า $1/ชม. (เครือข่ายแรง · ประเทศเดียวกัน) · bootstrap: ตรวจ sha256 ของ recorder.py แล้วเปิด recorder ก่อนเริ่มงาน (token ผ่าน stdin เท่านั้น)
pip install ai/train/requirements.txt (vllm 0.15.1 · torch 2.9.1 cu128 · transformers 4.57.6 · peft 0.22.0) · train.py --prepare-only → split.json · DATA-CARD.md (K6 ซ้ำ 0)
คลาย hidden_eval ตรวจ sha256 กับ manifest · เปิด dashboard บนเครื่องเช่า + capture.py บนเครื่องเราจับ timelapse ทุก 20 วินาที
ซ้อม train.py --smoke ก่อน · ถ้าช้าผิดปกติให้วัดเวลาทีละส่วนหาต้นเหตุก่อนเทรนจริง
```

โฮสต์ (จากการซ้อม): step ละ 48 s เพราะ Conv3d ของ patch-embed ฝั่ง vision ใช้ 24 s/ภาพบน cuDNN 9.10 → เพิ่ม `fast_patch_embed()` แปลงเป็น matmul (kernel = stride · ผลเท่าเดิม) → step 1–3.5 s · บันทึกใน `app/TEST.md`

### M2 · train

```text
PHASE=train · python3 ai/train/train.py (5 epoch · LoRA r16 · หยุดเองที่ 50 นาที ต่ำกว่า 60) · ทุก step ลง train-log.csv · ทุก epoch ลง val-log.csv + generate คำตอบ validation 50 ใบ
เลือก checkpoint ด้วย acc_all บน validation เท่านั้น → adapter.tar.gz · model-card.json · curves.png
```

### M3 · eval บน validation

```text
PHASE=eval · เปิด vLLM 2 replica (GPU0 :8001 · GPU1 :8002 · --max-num-seqs 256 · base + LoRA "trained") หลัง NGINX
eval.py prepare-val → eval.py run --set val --model both ผ่าน NGINX → val_predictions.jsonl (ทุกบรรทัดมี truth) · eval.py score
ถ้า truth เป็น null: แก้ truth_from_gt ให้ใช้ normalize_gt เดียวกับตอนเทรน แล้วรันซ้ำด้วย --force เก็บไฟล์รอบเดิมไว้
```

### M4 · COMPARE.md

```text
เขียน COMPARE.md: ตาราง acc_invoice_no · acc_invoice_date · acc_gross · acc_all ของ Baseline และโมเดลที่เทรน (คำนวณซ้ำจาก val_predictions.jsonl ได้)
เปิดภาพชุดลับทั้ง 26 ใบดูด้วยตา เขียนคำตอบของโมเดลทับบนภาพ แล้วระบุ id ที่โมเดลตอบผิด ≤ 10 พร้อมสาเหตุและความมั่นใจ (ห้ามเดา id ที่เห็นว่าถูก)
บอกว่า overfit หรือไม่ โดยอ้างตัวเลขจาก train-log.csv และ val-log.csv
```

## ระยะ C · Deploy และวัดผลบน GPU จริง

### C1 · E2E

```text
PHASE=serve · ssh tunnel 18080 → NGINX :8080 · เว็บบนเครื่องเรา AI_MODE=gpu VAST_INSTANCE_ID=66541320 GIT_SHA=<commit> · scene.mjs e2e: staff1 ส่ง 10 รายการแรกของ ORDER ทาง /submit
→ รอ POST /api/batches 201 → /results ครบ → admin1 เปิด /telemetry → gpu-e2e.gif · ตรวจทุก request_id ใน nginx_access.log แล้วเขียน results/deploy/E2E.md
```

โฮสต์: build-stamp แสดง `0000000` เพราะ compose ไม่ส่ง `GIT_SHA` → เพิ่มใน `docker-compose.yml` · `scene.mjs` รอบแรกเปลี่ยนหน้าทันทีหลังกดส่งจนการอัปโหลดถูกยกเลิก → แก้ให้รอคำตอบ 201 ก่อน

### C2 · คุณภาพบนชุดวัดผลลับ

```text
PHASE=eval · eval.py run --set hidden --model both ผ่าน NGINX → results/quality/baseline_predictions.jsonl · predictions.jsonl · คัดลอก manifest.csv (ไม่ commit ภาพ)
```

### C3 · ความจุ 3 แบบ

```text
PHASE=load · c1 = replica GPU0 --max-num-seqs 1 + nginx_c1.conf · c2 = replica GPU0 --max-num-seqs 256 + nginx_c2.conf · c3 = 2 replica + nginx_gpu.conf
loadgen.py --config cX ทีละแบบ · ระหว่าง c3 ให้ feeder.mjs ส่งงานผ่านเว็บ และ scene.mjs telemetry อัด gpu-load.gif
```

### C4 · Failover

```text
PHASE=failover · failover.py --restart (N_f = floor(ความจุ c3 × 0.5) · kill PGID ของ replica GPU1 ที่วินาที 30 · เริ่มใหม่หลัง 90) · feeder + telemetry ช่วงวินาที ~20–42 → gpu-failover.gif · summary.py
```

### C5 · SERVING.md

```text
เขียน SERVING.md: ความจุ 3 แบบ · c2÷c1 · c3÷c2 · ค่าที่ตั้งจริง · คอขวดอ้างตัวเลขจาก summary.json และ GPU util จาก heartbeat · ผล failover
```

## ระยะ D · Verification (โหมดจำลอง · agent-team run `20261218-103639-uxkb`)

ทุกบล็อกทำแบบ black-box: อ่านเฉพาะ `ref/` (README-hw · problem · docs **ไม่มี** `BUGS-SECRET.md`) ห้ามเปิดซอร์ส `web/` `mock-ai/` `nginx/` · ระบบทดสอบรันด้วย `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml` (พอร์ต 3432) · ล็อกของทีมอยู่ที่ [`agent-team/phase-d/`](agent-team/phase-d/) · pool `yolo1,cyolo1` (บล็อกทำย้ายจาก cyolo ไป yolo1 ได้ · บล็อกตรวจ D03 คงไว้ที่ Codex)

### D1 · Charter และสำรวจ (D01 · yolo1 · Claude)

```text
เขียน test/CHARTERS.md ≥ 4 ใบ (เป้าหมาย · ขอบเขต · ความเสี่ยง · เวลา) แล้วสำรวจเว็บจริงด้วย playwright-cli ทีละ Charter
บันทึก test/EXPLORATION.md: ทุกสิ่งที่พบเขียน "ผลที่คาด" ก่อน "ผลที่พบ" · หลักฐานภาพ/ล็อกใน test/evidence/exploration/
```

### D2 · Test Plan (D02 · yolo1 · Claude)

```text
เขียน test/TEST-PLAN.md ≥ 30 TC (รหัส TC-…) · TC ขั้นต่ำ 16 ข้อของ problem.md หัวข้อ 9 ครบ · ค่าขอบ 3 จุดของทุกกติกาที่มีตัวเลข
ตาราง Traceability FR/BR → TC ครบทุกข้อ · Entry / Suspension / Exit Criteria เป็นตัวเลข · TC ที่อ่านไฟล์ผลของ GPU ต้องตรงรูปแบบใน README-hw
```

### D3 · ตรวจไขว้ต่างค่าย (D03 · cyolo1 · Codex)

```text
อ่าน TEST-PLAN.md เทียบ ref/ · ห้ามแก้แผนเอง · เขียน test/PLAN-REVIEW.md: หัวไฟล์ระบุผู้เขียน = yolo1 (Claude Code CLI) ผู้ตรวจ = cyolo1 (Codex CLI)
ตารางข้อค้นพบ PR-1.. ความรุนแรง สูง/กลาง/ต่ำ · ข้อเสนอแก้ · คอลัมน์ 'ผลการแก้' เว้นให้ D04
```

### D3b · แก้ตามผลตรวจ (D04 · yolo1 · Claude)

```text
แก้ TEST-PLAN.md ทุกข้อรุนแรงสูง (และกลางที่ทำได้) แล้วกรอก 'ผลการแก้' ใน PLAN-REVIEW.md ทุกแถว
```

### D4 · Playwright ทุก TC + GIF (D05 · yolo1 · Claude)

```text
เขียน test/e2e/ (Playwright) ให้ชื่อ test ขึ้นต้นด้วยรหัส TC ครบทุกข้อในแผน · ห้าม test.skip · บันทึกวิดีโอแล้วแปลงเป็น evidence/gif/TC-*.gif (10 fps · 960 px · ≤ 20 s · ≤ 3 MB)
รัน 2 รอบ BUG_MODE=0 · เขียน test/TEST-REPORT.md ผลรายข้อ + จัดสาเหตุข้อที่ไม่ผ่าน เว็บผิด/แผนผิด/สคริปต์ผิด · ไม่มีไฟล์ผล GPU = ไม่ผ่าน สถานะ "รอตรวจ-GPU" (ไม่ skip)
```

โฮสต์ (หลังทีมจบ): วาง `results/` จริงจากระยะ M/C เป็น `RESULTS_DIR` แล้วรัน `npx playwright test -g "TC-CFG-1 "` → ผ่าน (รวม 73/73) · บันทึกใน TEST-REPORT §8

### D5 · ล่าบั๊ก BUG_MODE=1 (D06 · yolo1 · Claude)

```text
เปิด BUG_MODE=1 แล้วรันชุดทดสอบเดิมทั้งหมดโดยไม่แก้สคริปต์ · ห้ามเปิดหรือค้น BUGS-SECRET.md · ห้ามอ่านซอร์ส
เทียบผลกับรอบ BUG_MODE=0 → TC ที่ผ่านใน 0 แต่ไม่ผ่านใน 1 · สรุปใน test/BUG-HUNT.md ว่าจับได้กี่ข้อจาก 3 พร้อมรหัส TC · ผลดิบใน test/evidence/bughunt/ · คืน .env เป็น BUG_MODE=0
```

ผล: จับได้ **3/3** (R1 · R2 · G6) · ผู้เขียนบั๊ก (ระยะ A) ตรวจเทียบกับ `docs/BUGS-SECRET.md` หลังทีมจบแล้วเท่านั้น ตรงทั้ง 3 ข้อ
