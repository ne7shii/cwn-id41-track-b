# C1 · E2E ผ่านเว็บบนเครื่องเรา → tunnel → NGINX บน Vast.ai (ระบบเต็ม 2 replica)

- เวลา: 2026-12-18 ~05:13Z (phase `serve`) · instance `66541320` · tag `hw-41b-ra2vua`
- เว็บ: `docker compose -p gpub` บนเครื่องเรา `AI_MODE=gpu` · `AI_BASE_URL=http://host.docker.internal:18080` (ssh tunnel 18080 → NGINX :8080 บนเครื่องเช่า) · `build-stamp` = `hw-41b-ra2vua · gpu · bc10208 · 2026-12-18T05:13:55Z · vast:66541320`
- ขั้นตอน: staff1 อัปโหลด 10 รายการแรกของ `ORDER` (nonce `ra2vua2co2v6`) ที่ `/submit` ในครั้งเดียว → รอ `POST /api/batches` 201 → `/results` ครบ 10 สถานะ → admin1 เปิด `/telemetry` · วิดีโอ `evidence/gif/gpu-e2e.gif`
- NGINX: `nginx_gpu.conf` = vLLM 2 replica (`127.0.0.1:8001` GPU0 · `127.0.0.1:8002` GPU1 · `--max-num-seqs 256`) · `least_conn` · ทุก request ต้องมี API key (ไม่มี key → 401)

| # | id (ORDER) | สถานะ | x_upstream | request_id | ครั้งที่ส่ง | พบใน nginx_access.log (status · upstream · uri) |
|---|---|---|---|---|---|---|
| 1 | `475cb0f3` | OK | `127.0.0.1:8001` | `38e4b84def0ecb47b2dcbb4e447d3cc5` | 1 | ✅ 200 · 127.0.0.1:8001 · /v1/chat/completions |
| 2 | `7d661205` | OK | `127.0.0.1:8002` | `8b70d70af71f1e0bdb96b8de871e71f3` | 1 | ✅ 200 · 127.0.0.1:8002 · /v1/chat/completions |
| 3 | `013d38d0` | ALERT | `127.0.0.1:8002` | `cc7f0694cf2fe640236dabf9f7b30a2b` | 1 | ✅ 200 · 127.0.0.1:8002 · /v1/chat/completions |
| 4 | `95601ece` | WARN | `127.0.0.1:8001` | `c0e07b75903ee8e466501765e3cac4f9` | 1 | ✅ 200 · 127.0.0.1:8001 · /v1/chat/completions |
| 5 | `ecdd8ca8` | OK | `127.0.0.1:8001` | `a741c47e2bfb07762da25b7f92f1851e` | 1 | ✅ 200 · 127.0.0.1:8001 · /v1/chat/completions |
| 6 | `c6ea8b16` | OK | `127.0.0.1:8002` | `2412b80aa70d1463eec704e4579ceeae` | 1 | ✅ 200 · 127.0.0.1:8002 · /v1/chat/completions |
| 7 | `5d649833` | OK | `127.0.0.1:8001` | `c362e6d96c3691cb6858dbfc83dee7c1` | 1 | ✅ 200 · 127.0.0.1:8001 · /v1/chat/completions |
| 8 | `17256e05` | WARN | `127.0.0.1:8002` | `3ef0e0da7ead91b0f469bccd401f0653` | 1 | ✅ 200 · 127.0.0.1:8002 · /v1/chat/completions |
| 9 | `a06ce4ec` | OK | `127.0.0.1:8001` | `347270191e808b7bc9bf70a651d9a149` | 1 | ✅ 200 · 127.0.0.1:8001 · /v1/chat/completions |
| 10 | `387a50fe` | OK | `127.0.0.1:8002` | `d51f4f22a1d60bbfcd15ecb7d99995b5` | 1 | ✅ 200 · 127.0.0.1:8002 · /v1/chat/completions |

สรุป: พบ `request_id` ใน `results/serving/nginx_access.log` **10/10** · upstream ครอบคลุมทั้ง 2 replica (`127.0.0.1:8001`, `127.0.0.1:8002`) · ไม่มีการลองซ้ำ (ครั้งที่ส่ง = 1 ทุกรายการ) · สถานะ OK 7 · WARN 2 · ALERT 1

หมายเหตุ: ครั้งแรกที่อัด `scene.mjs e2e` สคริปต์เปิด `/results` ทันทีหลังกดส่ง ทำให้คำขออัปโหลดถูกยกเลิก (DB ว่าง · ไม่มี POST ใน NGINX) → แก้สคริปต์ฝั่งเครื่องเราให้รอคำตอบ `POST /api/batches` 201 ก่อนเปลี่ยนหน้า แล้วอัดใหม่ · ก่อนหน้านั้นมีการลองส่ง 2 ใบด้วยสคริปต์ probe (ไม่ใช่ 10 รายการของ ORDER) จึงมีแถวเพิ่มใน log อีก 2 คำขอ

ตรวจซ้ำ: `grep -c '^<request_id>|' results/serving/nginx_access.log` ต่อรายการ (รูปแบบ log `hw`: request_id|เวลา|upstream|upstream_time|request_time|status|method|uri|tag)
