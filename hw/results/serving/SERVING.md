# SERVING · แทร็ก B (`hw-41b-ra2vua`) · instance `66541320` (2 × RTX 3090)

โมเดล: vLLM 0.15.1 เสิร์ฟ `Qwen/Qwen3-VL-2B-Instruct` + LoRA (`trained`) · โหลดทดสอบด้วย `ai/loadgen/loadgen.py` (closed-loop streaming · warm-up 10 s · วัด 60 s ต่อระดับ · ภาพจากชุดวัดผลลับ 26 ใบ · `model=trained`) · SLO ของข้อนี้: `ttft_p95` ≤ 3,000 ms · `speed_p5` ≥ 15.0 token/s · error ≤ 1 % · ความจุ = จำนวนผู้ใช้พร้อมกันสูงสุดที่ผ่าน SLO

## 1. ความจุ 3 แบบ (จาก `summary.json`)

| แบบ | ค่าที่ตั้งจริง | ความจุ (ผู้ใช้พร้อมกัน) | ระดับแรกที่ไม่ผ่าน |
|---|---|---|---|
| c1 | vLLM 1 process บน GPU0 · `--max-num-seqs 1` · NGINX `nginx_c1.conf` (upstream 8001 ตัวเดียว) | **4** | n = 8: `ttft_p95` 6,745 ms |
| c2 | vLLM 1 process บน GPU0 · `--max-num-seqs 256` · NGINX `nginx_c2.conf` | **256** | n = 512: `ttft_p95` 7,935 ms |
| c3 | vLLM 2 process (GPU0 :8001 · GPU1 :8002) · `--max-num-seqs 256` ต่อ process · NGINX `nginx.conf` (`least_conn`) | **512** (ผ่านทุกระดับที่วัด) | — (n = 512: `ttft_p95` 2,033 ms · `speed_p5` 16.00) |

- **c2 ÷ c1 = 256 ÷ 4 = 64.0 เท่า**
- **c3 ÷ c2 = 512 ÷ 256 = 2.0 เท่า**

ค่าที่ตั้งร่วมทุกแบบ: 1 process ต่อ GPU (ไม่ใช้หลาย process ต่อ GPU แบบแทร็ก A เพราะ vLLM ทำ continuous batching ภายใน process เดียว) · ไม่มี `MAX_BATCH` แยก (batch ขนาดสูงสุด = `--max-num-seqs`) · `--gpu-memory-utilization 0.90` · NGINX `max_fails=1 fail_timeout=30s` · `proxy_next_upstream error timeout non_idempotent` · `proxy_next_upstream_tries 2` · `proxy_read_timeout 65s` · ทุกคำขอต้องมี API key (`include hw_key.conf` · ไม่มี key → 401)

## 2. ตัวเลขรายระดับที่ใช้วิเคราะห์ (`summary.json`)

| แบบ · n | rps | token/s รวม | `ttft_p95` (ms) | `speed_p5` (token/s) | ผ่าน |
|---|---|---|---|---|---|
| c1 · 1 | 0.78 | 98 | 239 | 137.0 | ✓ |
| c1 · 4 | 1.08 | 135 | 2,926 | 135.9 | ✓ |
| c1 · 8 | 1.05 | 134 | 6,745 | 135.8 | ✗ |
| c2 · 64 | 26.25 | 3,291 | 149 | 52.1 | ✓ |
| c2 · 128 | 31.23 | 3,916 | 225 | 31.7 | ✓ |
| c2 · 256 | 31.63 | 3,965 | 545 | 16.58 | ✓ |
| c2 · 512 | 33.68 | 4,223 | 7,935 | 16.45 | ✗ |
| c3 · 256 | 60.77 | 7,618 | 264 | 30.45 | ✓ |
| c3 · 512 | 62.48 | 7,835 | 2,033 | 16.00 | ✓ |

GPU จาก heartbeat (`evidence-live:evidence/live/heartbeat.jsonl` · ทุก ~5 s): c1 GPU0 util เฉลี่ย 75 % · c2 GPU0 92 % (GPU1 0 %) · c3 GPU0 89 % · GPU1 94 % · หน่วยความจำ 22,772 MB ต่อ GPU (จอง 0.90 ของ 24 GB เต็มตั้งแต่เริ่ม)

## 3. คอขวด

1. **c1 คอขวดที่คิว (ทำทีละคำขอ)**: `--max-num-seqs 1` ทำให้ throughput คงที่ ~1.08 rps / ~135 token/s ตั้งแต่ n = 2 ขึ้นไป (n = 4 → 8 → 16 rps 1.08 → 1.05 → 1.07) ขณะที่ `speed_p5` ยังสูง 135.7–137.0 token/s ทุกระดับ แปลว่าแต่ละคำขอสร้าง token เร็วเท่าเดิม แต่ต้องรอคิว → `ttft_p95` โตตามจำนวนผู้ใช้ (239 → 2,926 → 6,745 → 14,166 ms) จึงตกที่ TTFT
2. **c2 คอขวดที่ compute ของ GPU ใบเดียว**: continuous batching เพิ่ม throughput เป็น 31.6 rps (29 เท่าของ c1) แต่เกิน n = 128 แล้ว rps แทบไม่เพิ่ม (31.23 → 31.63 → 33.68) ขณะที่ `speed_p5` ลดเป็น 16.58 (ใกล้เส้น 15.0) และ GPU0 util เฉลี่ย 92 % · ที่ n = 512 เกิน `--max-num-seqs 256` คำขอส่วนเกินต้องรอในคิวของ vLLM → `ttft_p95` กระโดดเป็น 7,935 ms
3. **c3 ขยายได้เกือบเป็นเส้นตรง**: 2 GPU ให้ 60.77 rps ที่ n = 256 (1.92 เท่าของ c2 ที่ระดับเดียวกัน) · ที่ n = 512 แต่ละ process รับ ~256 = พอดีเพดาน `--max-num-seqs` → `ttft_p95` 2,033 ms ยังผ่าน แต่ `speed_p5` 16.00 เหลือห่างเส้น 15.0 เพียง 1.0 → คอขวดถัดไปคือความเร็วต่อคำขอ (compute) ของทั้งสอง GPU (util 89 % / 94 %) ไม่ใช่ NGINX หรือเครือข่าย (error 0 ทุกระดับ)

## 4. Failover (c3 · `failover_timeline.json`)

| เรื่อง | ค่า |
|---|---|
| ผู้ใช้พร้อมกัน N_f | 256 (= ⌊512 × 0.5⌋) · 90 s · ไม่มี warm-up |
| หยุด | วินาที 30 (05:52:25.269Z) · `killpg 14161 SIGKILL` = ทั้ง process group ของ replica GPU1 (:8002 รวม `VLLM::EngineCore`) · หน่วยความจำ GPU1 22,772 → 1 MB ภายใน 1.1 s |
| error [0, 30) | 0 จาก 1,549 คำขอ |
| error [30, 40) | 128 จาก 676 (ทั้งหมดเป็น stream ที่กำลังส่งอยู่บน :8002 ตอนถูก kill · NGINX log แรก `upstream prematurely closed connection` 05:52:25) |
| error [40, 90) | **0** จาก 1,567 คำขอ → **ผ่าน** |
| เริ่มใหม่ | หลังวินาที 90 (05:53:30.474Z) · `run_replica.sh 1 8002 256` |

คำขอใหม่ไม่ล้มเพราะ `max_fails=1` ทำให้ NGINX ตัด :8002 ออกทันทีที่ต่อไม่ได้ และ `proxy_next_upstream error timeout` ส่งต่อไป :8001 · ส่วน 128 คำขอที่ล้มคือ stream ที่ส่งข้อมูลไปแล้วบางส่วน NGINX จึงลองซ้ำไม่ได้ · ระหว่าง failover GPU0 util เฉลี่ย 98 % (รับงานทั้งหมดคนเดียว) · ภาพเคลื่อนไหว `evidence/gif/gpu-failover.gif` (หน้า `/telemetry` แสดง :8002 เปลี่ยนเป็น `down` ที่ 05:52:34)

## 5. ไฟล์

`loadgen_raw.jsonl` (ทุกคำขอ) · `summary.json` · `failover_timeline.json` · `nginx.conf` · `nginx_c1.conf` · `nginx_c2.conf` (key แทนด้วย `include hw_key.conf`) · `nginx_access.log` · `nginx_error.log` · `vllm_8001.log` · `vllm_8002.log` · GIF `evidence/gif/gpu-load.gif` (ระหว่าง c3 มีงานจากเว็บผ่าน feeder · ตัวนับของทั้ง 2 upstream เพิ่มขึ้น)
