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
