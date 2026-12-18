# InvoiceFlow

เว็บ Next.js 15 บน Node.js 22 ใช้ PostgreSQL 16 เก็บข้อมูลและคิว Outbox โดย Dispatcher ทำงานใน process ของเว็บ

## เปิดโหมดจำลอง

ใช้ Docker Compose ที่รองรับ additional_contexts และ BuildKit จากโฟลเดอร์นี้ให้คัดลอกไฟล์ตัวอย่างครั้งแรกแล้วเริ่มระบบ

```sh
cp .env.example .env
docker compose up -d --build
docker compose ps
curl -fsS http://127.0.0.1:3430/api/health
```

เว็บรอฐานข้อมูลพร้อมแล้วเรียก `web/db/migrate.ts` เพื่อสร้างตารางและบัญชีทดสอบก่อนเปิดรับคำขอ เมื่อพร้อม health จะตอบ `{"status":"ok"}` เข้าเว็บที่ http://127.0.0.1:3430 ใช้บัญชี `staff1`, `staff2`, `reviewer1` หรือ `admin1` กับรหัสทดสอบ `Hw-test-pass`

NGINX รับคำขอที่ http://127.0.0.1:8080 กระจายไปยัง mock สองตัวที่พอร์ต 8001 และ 8002 และเขียนบันทึกที่ `logs/nginx_access.log` ดูสถานะด้วย `docker compose logs -f web nginx` หยุดด้วย `docker compose down` โดยข้อมูลใน volume `pgdata` จะยังอยู่

## การตั้งค่า

ค่าเริ่มต้นใช้ในสภาพแวดล้อมจำลองเท่านั้น ก่อนเปิดให้ผู้ใช้อื่นเข้าถึงให้ปิด API ทดสอบด้วย `ENABLE_TEST_API=0` เปลี่ยนรหัสทดสอบและกำหนด `SESSION_SECRET` ที่สุ่มใหม่ เก็บคีย์ทั้งหมดไว้ภายนอก Git

หากใช้ GPU ให้กำหนด `AI_MODE=gpu`, `AI_BASE_URL` เป็น URL ของ NGINX บนเครื่องเช่าโดยไม่เติม `/v1`, `AI_API_KEY` และ `VAST_INSTANCE_ID` ใน `.env` แล้วรัน `docker compose up -d` อีกครั้ง

เว็บใช้ `ai/common/prompt.json` ร่วมกับสคริปต์ AI ผ่านคีย์ `system`, `user`, `image_size`, `max_tokens` และ `temperature` เมื่อแก้ไฟล์ให้ build เว็บใหม่ด้วย `docker compose up -d --build web`
