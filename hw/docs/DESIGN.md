# Design · InvoiceFlow (โจทย์ 3 · แทร็ก B)

**ป้ายเครื่อง:** `hw-41b-ra2vua` · **อ้างอิง:** [REQUIREMENTS.md](REQUIREMENTS.md) · [USER-STORIES.md](USER-STORIES.md)

หลักการออกแบบ
- **2 ฝั่ง คุยกันด้วย HTTP ตรง ไม่มีโบรกเกอร์:** เครื่องเรา (เว็บ · PostgreSQL · Dispatcher) เรียกเครื่องที่เช่า (NGINX · vLLM) ทางเดียว
- **PostgreSQL เป็นทั้งที่เก็บข้อมูลและคิว (Outbox):** ใบที่รับแล้วอยู่ในตาราง `items` ทันทีใน transaction เดียวกับการตรวจ
- **กติกาคิดที่เว็บที่เดียว:** vLLM ส่งกลับข้อความและ logprob · เว็บแปลงเป็น `answer` คิด `conf_pct` และสถานะด้วยโค้ดชุดเดียวทั้งโหมดจำลองและโหมด GPU
- **ค่าที่ต้องเหมือนกันทุกที่อยู่ในไฟล์เดียว:** `image_size` · system prompt · `temperature` · `max_tokens` อยู่ใน `hw/app/ai/common/prompt.json` ซึ่งทั้งสคริปต์เทรน วัดผล loadgen และเว็บอ่านค่าเดียวกัน (และคัดลอกเป็น `results/train/prompt.md`)
- **สลับโหมดด้วย `.env` อย่างเดียว:** `AI_MODE` · `AI_BASE_URL` · `AI_API_KEY`

---

## 1. Architecture (Mermaid 1/4)

```mermaid
flowchart LR
    subgraph PC["เครื่องเรา · docker compose"]
        B["เบราว์เซอร์<br/>staff · reviewer · admin"]
        W["web · Next.js :3430<br/>หน้าเว็บ + API + rules engine"]
        D["Dispatcher<br/>loop ใน process ของ web<br/>ย่อภาพด้วย image_size"]
        DB[("db · PostgreSQL 16<br/>users · items = Outbox · overrides")]
        MN["nginx :8080<br/>โหมดจำลอง"]
        M0["mock-ai-0 :8001<br/>OpenAI-compatible"]
        M1["mock-ai-1 :8002<br/>OpenAI-compatible"]
    end
    subgraph VAST["เครื่องที่เช่า Vast.ai · 1 โหนด × 2 GPU"]
        GN["NGINX :8080<br/>API key · least_conn · proxy_buffering off<br/>X-Request-Id · X-Upstream"]
        V0["vLLM replica :8001<br/>GPU 0 · base + LoRA trained"]
        V1["vLLM replica :8002<br/>GPU 1 · base + LoRA trained"]
        REC["recorder.py<br/>heartbeat → evidence-live"]
    end
    B -->|HTTP| W
    W <-->|SQL| DB
    D <-->|"SKIP LOCKED"| DB
    D -->|"AI_MODE=mock"| MN
    MN --> M0
    MN --> M1
    D -->|"AI_MODE=gpu · Bearer AI_API_KEY"| GN
    GN --> V0
    GN --> V1
```

| ส่วน | เทคโนโลยี | หน้าที่ |
|---|---|---|
| `web` | Next.js 15 · Node 22 · `sharp` (ย่อภาพ) | หน้าเว็บ · API · ตรวจ G1–G3 · G6 · แปลง `answer` · rules engine R1–R4 + G7 · รายงาน · เริ่ม Dispatcher ใน `instrumentation.ts` |
| Dispatcher | TypeScript ใน process ของ `web` · worker pool `DISPATCH_CONCURRENCY` (ค่าเริ่ม 8) | หยิบตาม G4 · ย่อภาพ · เรียก NGINX · ลองซ้ำ G5 · บันทึกผล |
| `db` | PostgreSQL 16 | ข้อมูลทั้งหมดและ Outbox |
| `nginx` (โหมดจำลอง) | nginx 1.27 | config เดียวกับโหมด GPU ยกเว้นรายการ upstream · ล็อกที่ `hw/app/logs/nginx_access.log` |
| `mock-ai-0` · `mock-ai-1` | Python FastAPI | contract เดียวกับ vLLM `/v1/chat/completions` (stream และไม่ stream) · ผลจากชื่อไฟล์ |
| NGINX (GPU) | `apt install nginx` (≥ 1.18) | พอร์ตเดียวที่เปิดออกอินเทอร์เน็ต |
| vLLM | `vllm serve Qwen/Qwen3-VL-2B-Instruct --served-model-name base --enable-lora --lora-modules trained=/root/hw/adapter --max-num-seqs 256 --gpu-memory-utilization 0.90 --max-model-len 4096` | 1 replica ต่อ GPU · Continuous Batching |

---

## 2. ER Diagram (Mermaid 2/4)

```mermaid
erDiagram
    users ||--o{ batches : submits
    batches ||--|{ items : contains
    items ||--o{ attempts : "sent as"
    items ||--o{ overrides : "corrected by"
    users ||--o{ overrides : makes
    users {
        int id PK
        text username UK
        text password_hash
        text role "staff, reviewer, admin"
        text unit "U1, U2 or null"
    }
    batches {
        int id PK
        int user_id FK
        text unit
        bool urgent
        int size
        timestamptz received_at
    }
    items {
        bigint id PK
        int batch_id FK
        text unit
        bool urgent
        text filename "data-item"
        bytea image
        int size_bytes
        text status "QUEUED PROCESSING OK WARN ALERT INVALID ERROR"
        text model_status "data-original-status"
        int seq "data-seq, null until first pick"
        int attempt_count "data-attempts 0-3"
        timestamptz next_attempt_at
        jsonb raw "text, logprobs, completion_tokens"
        text invoice_no
        text invoice_date
        text seller
        text client
        bigint net_c
        bigint vat_c
        bigint gross_c
        int conf_pct
        int m_missing
        bigint d_cents
        text upstream "data-upstream"
        text request_id "data-request-id"
        timestamptz received_at
        timestamptz finished_at
    }
    attempts {
        bigint id PK
        bigint item_id FK
        int n "1-3"
        int http_status "0 = timeout or connect error"
        text upstream
        text request_id
        int latency_ms
        text error "http, timeout or bad_json"
        timestamptz at
    }
    overrides {
        bigint id PK
        bigint item_id FK
        int reviewer_id FK
        text old_status
        text new_status
        text reason "at least 10 code points"
        timestamptz at
    }
    dispatcher_state {
        int id PK "always 1"
        bool paused
        int seq_counter
        int urgent_streak
    }
    upstream_stats {
        text upstream PK
        int ok_count "data-count"
        text last_result "ok or fail"
        timestamptz last_ok_at
        timestamptz last_seen_at
    }
```

ดัชนีที่ใช้หยิบงาน: `CREATE INDEX items_pick ON items (urgent DESC, received_at, id) WHERE status = 'QUEUED';` · ดัชนีรายงาน: `items (unit, received_at)` · `dispatcher_state` และ `upstream_stats` เป็นแถวสถานะของระบบ ไม่มีความสัมพันธ์กับตารางอื่น

---

## 3. Sequence (Mermaid 3/4)

```mermaid
sequenceDiagram
    autonumber
    actor S as ผู้ส่งงาน staff1
    participant W as web /api/batches
    participant DB as PostgreSQL
    participant D as Dispatcher
    participant N as NGINX :8080
    participant V as vLLM GPU0/GPU1
    actor R as ผู้ตรวจทาน reviewer1
    S->>W: POST multipart files[] + urgent
    W->>W: ตรวจ G1 · G2 · G3
    W->>DB: BEGIN · pg_advisory_xact_lock · นับ P (G6)
    alt ผิด G1-G3
        W-->>S: 400 + ข้อความใน submit-error
    else ชุดปกติ และ P + n เกิน 200
        W-->>S: 429 + Retry-After
    else ผ่าน
        W->>DB: INSERT batch + items (QUEUED) · COMMIT
        W-->>S: 201 รับแล้ว n ใบ
    end
    loop ทุก 100 ms หรือเมื่อมีงานใหม่
        D->>DB: SELECT ... FOR UPDATE SKIP LOCKED ตาม G4 · ตั้ง PROCESSING · seq
        D->>D: ย่อภาพด้านยาว = image_size
        D->>N: POST /v1/chat/completions model trained + Bearer key
        N->>V: least_conn (ต่อไม่ได้ → อีก replica)
        V-->>N: 200 text + logprobs
        N-->>D: 200 + X-Request-Id + X-Upstream
        alt 200 และ text เป็น JSON ตาม schema
            D->>D: แปลง answer · conf_pct · M · D แล้วคิด R1-R4 + G7
            D->>DB: บันทึก raw · answer · status · attempts
        else ไม่ใช่ 200 · timeout · JSON เสีย
            D->>DB: attempt_count + 1 แล้ว QUEUED หรือ ERROR เมื่อครบ 3
        end
    end
    R->>W: GET /results · POST override (reason ≥ 10)
    W->>DB: INSERT overrides · UPDATE items.status
```

---

## 4. State ของรายการ (Mermaid 4/4)

```mermaid
stateDiagram-v2
    [*] --> QUEUED: ชุดผ่าน G1 G2 G3 G6
    QUEUED --> PROCESSING: Dispatcher หยิบตาม G4
    PROCESSING --> OK: JSON ถูกและไม่เข้า R1-R4
    PROCESSING --> WARN: สถานะสูงสุดเป็น WARN
    PROCESSING --> ALERT: สถานะสูงสุดเป็น ALERT
    PROCESSING --> INVALID: gross เป็น null หรือไม่เกิน 0
    PROCESSING --> QUEUED: ไม่สำเร็จ และส่งไม่ถึง 3 ครั้ง
    PROCESSING --> ERROR: ไม่สำเร็จครบ 3 ครั้ง
    OK --> WARN: reviewer แก้ผล
    WARN --> OK: reviewer แก้ผล
    ALERT --> OK: reviewer แก้ผล
    INVALID --> ALERT: reviewer แก้ผล
    OK --> [*]
    WARN --> [*]
    ALERT --> [*]
    INVALID --> [*]
    ERROR --> [*]: ผู้ส่งงานส่งใบใหม่เป็นชุดใหม่
```

- "ไม่สำเร็จ" = HTTP ≠ 200 · ไม่ได้คำตอบใน 60 วินาที · `raw.text` แปลงเป็น JSON object ที่มีครบ 7 ช่องไม่ได้ (ไฟล์โจทย์ §4: JSON แปลงไม่ได้ → `answer` เป็น `null` และรายการเป็น `ERROR` ตาม G5)
- ผู้ตรวจทานแก้ได้ระหว่างสถานะสุดท้าย `OK` · `WARN` · `ALERT` · `INVALID` ทุกคู่ (ภาพแสดงบางคู่) · `ERROR` แก้ไม่ได้
- `model_status` (= `data-original-status`) และค่าที่อ่านได้ตั้งครั้งเดียวตอนได้ผล ไม่เปลี่ยนเมื่อแก้ผล
- รายการที่ค้าง `PROCESSING` เกิน 90 วินาทีตอน Dispatcher เริ่มใหม่ ถูกคืนเป็น `QUEUED` และนับเป็นไม่สำเร็จ 1 ครั้ง

---

## 5. API Contract · Dispatcher ↔ NGINX ↔ vLLM

### 5.1 Endpoint (OpenAI-compatible ของ vLLM)

| Method · Path | ผู้เรียก | หน้าที่ |
|---|---|---|
| `POST /v1/chat/completions` | Dispatcher (ไม่ stream) · `ai/eval` (ไม่ stream) · `ai/loadgen` (stream) | อ่านใบแจ้งหนี้ 1 ใบ |
| `GET /v1/models` | runbook | ตรวจว่ามี `base` และ `trained` |
| `GET /health` | runbook | replica พร้อมหรือไม่ |

### 5.2 Request

```http
POST /v1/chat/completions HTTP/1.1
Host: <AI_BASE_URL>
Authorization: Bearer <AI_API_KEY>
Content-Type: application/json
X-Item-Filename: n10000_v700_g10702_m0.jpg
X-Attempt: 1
```

```json
{"model": "trained",
 "messages": [
   {"role": "system", "content": "<system prompt จาก prompt.json>"},
   {"role": "user", "content": [
     {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,<ภาพที่ย่อแล้ว>"}},
     {"type": "text", "text": "<user prompt จาก prompt.json>"}]}],
 "temperature": 0, "max_tokens": 256,
 "logprobs": true, "top_logprobs": 1,
 "stream": false}
```

| ส่วน | ค่า |
|---|---|
| `model` | `trained` (LoRA adapter) · `base` (Baseline ไม่ใส่ adapter) · เว็บใช้ `trained` เสมอ |
| ภาพ | ย่อให้ด้านยาว = `image_size` (ค่าเริ่ม 1024 px รักษาสัดส่วน Lanczos) แล้วเข้ารหัส JPEG quality 90 · ใบ 2481 × 3508 → 724 × 1024 (~150 KB) · ทั้งเว็บ (`sharp`) สคริปต์เทรน วัดผล และ loadgen (Pillow) ใช้กติกาเดียวกัน |
| `X-Item-Filename` · `X-Attempt` | ใช้เฉพาะ mock (คิดผลจากชื่อไฟล์ และทำ `fail2` แบบไม่ต้องเก็บสถานะ ไม่ว่าคำขอจะไปตก mock ตัวใด) · vLLM ไม่สนใจ header นี้ |
| loadgen | เหมือนกันแต่ `"stream": true, "stream_options": {"include_usage": true}` |

user prompt (ร่าง · ฉบับจริงตรึงใน `results/train/prompt.md` หลังลองบน validation เท่านั้น):

```text
Read this invoice and return one JSON object with exactly these keys in this order:
{"invoice_no": ..., "invoice_date": ..., "seller": ..., "client": ..., "net": ..., "vat": ..., "gross": ...}
Use the text exactly as printed. Amounts: copy the summary totals as printed (e.g. "$ 8 825,67").
Use null for any field you cannot read. Output only the JSON.
```

### 5.3 Response `200` (ไม่ stream)

```json
{"id": "chatcmpl-…", "model": "trained",
 "choices": [{"index": 0, "finish_reason": "stop",
   "message": {"role": "assistant", "content": "{\"invoice_no\": \"40378170\", \"invoice_date\": \"10/15/2012\", \"seller\": \"Patel, Thompson and Montgomery\", \"client\": \"Jackson, Odonnell and Jackson\", \"net\": \"$ 8 250,00\", \"vat\": \"$ 575,67\", \"gross\": \"$ 8 825,67\"}"},
   "logprobs": {"content": [{"token": "{\"", "logprob": -0.0001, "bytes": [123, 34], "top_logprobs": [ … ]}, … ]}}],
 "usage": {"prompt_tokens": 1012, "completion_tokens": 88, "total_tokens": 1100}}
```

header ที่ NGINX แนบ: `X-Request-Id: <32 hex>` · `X-Upstream: 127.0.0.1:8002` (เมื่อลองซ้ำ: `127.0.0.1:8002, 127.0.0.1:8001`)

### 5.4 การแปลงคำตอบ (ใช้โค้ดเดียวกันทั้งเว็บ วัดผล และ `hw_checker`-compatible)

1. `text` = `choices[0].message.content` · ตัด code fence ถ้ามี · `JSON.parse` · ต้องเป็น object ที่มีครบ 7 ช่อง ไม่เช่นนั้น **ไม่สำเร็จ** (G5)
2. ช่องข้อความ 4 ช่อง: `String(v).trim()` · ว่างหรือ `null` → `null` · M = จำนวน `null`
3. ยอดเงิน 3 ช่อง → เซนต์: ตัด `$` และช่องว่างทุกตัว → `,` เป็น `.` → ต้องตรง `^-?\d+(\.\d+)?$` → คูณ 100 และปัด (คิดด้วยสตริง ไม่ใช้ float: ส่วนจำนวนเต็ม × 100 + ทศนิยม 2 หลักแรก ปัดครึ่งขึ้นจากหลักที่ 3) · ไม่ตรง → `null` · ตัวอย่าง `"$ 192,81"` → 19281 · `"$ 8 825,67"` → 882567 · `"$ 10 000,00"` → 1000000
4. D = |`net_c` + `vat_c` − `gross_c`| เมื่อทั้ง 3 ค่าไม่เป็น `null`
5. `raw.logprobs` = token ที่ประกอบเป็น **ค่าของช่อง `gross`**: ต่อ `bytes` ของทุก token เพื่อหาตำแหน่งไบต์ · หาช่วงของค่า `gross` ในข้อความ (ข้อความภายในเครื่องหมายคำพูดหลัง `"gross":` หรือคำว่า `null`) · เลือก token ที่ช่วงไบต์ทับช่วงนั้น · เก็บเป็น `[{"token", "logprob"}]` ตามลำดับ
6. `conf_pct` = ⌊exp(Σ `logprob`) × 100⌋ (0–100) · ไม่มี token ของ `gross` → 0
7. `raw` ที่บันทึก = `{"text", "logprobs", "completion_tokens"}` ตาม schema กลางของแทร็ก B

### 5.5 Error

| HTTP | ผู้ตอบ | เมื่อ | Dispatcher ทำ |
|---|---|---|---|
| 401 | NGINX | ไม่มีหรือผิด `Authorization` | ไม่สำเร็จ (G5) |
| 400 | vLLM | request ผิดรูปแบบ (เช่นภาพเสีย) | ไม่สำเร็จ (G5) |
| 500 | vLLM / mock | ข้อผิดพลาดภายใน · mock `poison` / `fail2` | ไม่สำเร็จ (G5) |
| 502 · 504 | NGINX | ต่อ replica ไม่ได้ทั้ง 2 · ช้าเกิน `proxy_read_timeout` | ไม่สำเร็จ (G5) |
| 200 แต่ JSON เสีย | — | โมเดลตอบไม่ตรง schema | ไม่สำเร็จ (G5) `error = bad_json` |
| (timeout) | Dispatcher | ไม่ได้คำตอบใน 60 วินาที | ไม่สำเร็จ (G5) `http_status = 0` |

### 5.6 NGINX config (โครงเดียวกันทั้ง 2 โหมด)

```nginx
log_format hw '$request_id|$msec|$upstream_addr|$upstream_response_time|$request_time|$status|$request_method|$uri|hw-41b-ra2vua';

upstream vllm {
    least_conn;
    server 127.0.0.1:8001 max_fails=1 fail_timeout=30s;
    server 127.0.0.1:8002 max_fails=1 fail_timeout=30s;
}

include /etc/nginx/hw_key.conf;   # ไม่ commit: map $http_authorization $hw_auth_ok { "Bearer <AI_API_KEY>" 1; default 0; }

server {
    listen 8080;
    access_log /root/hw/results/serving/nginx_access.log hw;
    error_log  /root/hw/results/serving/nginx_error.log warn;
    add_header X-Request-Id $request_id always;
    add_header X-Upstream   $upstream_addr always;
    client_max_body_size 32m;

    location / {
        if ($hw_auth_ok = 0) { return 401; }
        proxy_pass http://vllm;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_cache off;
        proxy_next_upstream error timeout non_idempotent;
        proxy_next_upstream_tries 2;
        proxy_connect_timeout 2s;
        proxy_read_timeout 65s;
        proxy_set_header X-Request-Id $request_id;
    }
}
```

- โหมดจำลอง: upstream เป็น `mock-ai-0:8001` และ `mock-ai-1:8002` · log ที่ `/var/log/hw/` ซึ่ง mount เป็น `hw/app/logs/` · `hw_key.conf` สร้างตอน container เริ่มจาก `AI_API_KEY` ใน `.env` (ค่าจำลอง)
- `proxy_buffering off` ให้ chunk ของ stream ส่งถึง loadgen ทันที (TTFT ถูกต้อง)
- ไม่ลองซ้ำคำตอบ 500 ที่ NGINX (ไม่มี `http_500`) · ลองอีก replica เมื่อเชื่อมต่อไม่ได้ (Failover)
- `nginx_c1.conf`: เฉพาะ `127.0.0.1:8001` (replica เปิดด้วย `--max-num-seqs 1`) · `nginx_c2.conf`: เฉพาะ `127.0.0.1:8001` (`--max-num-seqs 256`) · replica ของ GPU 1 เปิดค้างไว้ระหว่าง c1/c2 เพื่อให้ GPU 1 มีหน่วยความจำ ≥ 500 MB ในช่วง `load` (K4)
- Failover หยุด replica GPU 1 ด้วยการ kill ทั้ง process group (รวม `VLLM::EngineCore`) แล้วตรวจว่าหน่วยความจำ GPU 1 ลดลง
- ไฟล์ที่ commit ใน `results/serving/` แทนค่า key เป็น `<AI_API_KEY>`

---

## 6. Outbox และ Dispatcher (G3 · G4 · G5 · G6)

### 6.1 G3 · ชุดด่วน (ตรวจที่ `POST /api/batches`)

1. ตรวจ G1 (1 ≤ n ≤ 30) และ G2 (ขึ้นต้นด้วย `FF D8 FF` หรือ `89 50 4E 47 0D 0A 1A 0A` นามสกุล `.jpg` `.jpeg` `.png` ขนาด ≤ 5,242,880 ไบต์) ก่อน
2. ถ้า `urgent = true` และ n > `URGENT_MAX` (5) → 400 `"ชุดด่วนส่งได้ไม่เกิน 5 ใบ"` ไม่บันทึกอะไร
3. ชุดด่วนที่ผ่าน → ทุกรายการ `urgent = true` → `data-urgent="true"`

### 6.2 G6 · เพดาน 200 และ 429

```sql
BEGIN;
SELECT pg_advisory_xact_lock(4103);
SELECT count(*) AS p FROM items
 WHERE urgent = false AND status IN ('QUEUED','PROCESSING');
-- ถ้า urgent = false และ p + n > QUEUE_CAP (200):
--   ROLLBACK; ตอบ 429, Retry-After = max(60, ceil((p + n - 200) / 8) * 60)
INSERT INTO batches ...; INSERT INTO items ... status = 'QUEUED';
COMMIT;
```

- advisory lock ทำให้สองชุดที่ส่งพร้อมกันไม่ผ่านการตรวจพร้อมกันจนเกินเพดาน
- ชุดด่วนข้ามการตรวจนี้ทั้งหมด
- `Retry-After` = `Math.max(60, Math.ceil((p + n - 200) / 8) * 60)` · `submit-error` แสดง `"รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที"`

### 6.3 G4 · ลำดับ 4 : 1 และ `data-seq`

หยิบทีละรายการใน transaction ที่ล็อกแถว `dispatcher_state` (การหยิบเรียงกัน การเรียก HTTP ขนานกัน)

```sql
BEGIN;
SELECT paused, seq_counter, urgent_streak FROM dispatcher_state WHERE id = 1 FOR UPDATE;
-- paused → COMMIT แล้วรอ
-- has_normal = EXISTS(QUEUED, urgent = false, next_attempt_at <= now())
-- want_urgent = NOT has_normal OR urgent_streak < 4
SELECT * FROM items
 WHERE status = 'QUEUED' AND next_attempt_at <= now()
   AND urgent = :want_urgent            -- ถ้าไม่มีแถวในกลุ่มที่ต้องการ ใช้อีกกลุ่ม
 ORDER BY received_at, id
 LIMIT 1 FOR UPDATE SKIP LOCKED;
UPDATE items SET status = 'PROCESSING', seq = COALESCE(seq, :seq_counter + 1) WHERE id = :id;
UPDATE dispatcher_state SET
       seq_counter = seq_counter + (CASE WHEN :first_pick THEN 1 ELSE 0 END),
       urgent_streak = CASE WHEN :picked_urgent THEN urgent_streak + 1 ELSE 0 END;
COMMIT;
```

- ตัวอย่าง V9 (หยุด → ปกติ 10 + ด่วน 5 + 5 → เปิด): seq 1–4 ด่วน · 5 ปกติ · 6–9 ด่วน · 10 ปกติ · 11–12 ด่วน · 13–20 ปกติ → ด่วนทุกรายการถูกหยิบก่อนปกติรายการที่ 3 (seq 13)
- `POST /api/test/reset` ลบ `items` · `batches` · `attempts` · `overrides` · `upstream_stats` · ตั้ง `seq_counter = 0` · `urgent_streak = 0` · `paused = false`
- `POST /api/test/dispatcher {"paused": true}` หยุดหยิบรายการใหม่ (คำขอที่ส่งไปแล้วทำต่อจนจบ)

### 6.4 G5 · ลองซ้ำไม่เกิน 3 ครั้ง

| เหตุการณ์ | การบันทึก |
|---|---|
| ทุกครั้งที่ส่ง | `attempt_count += 1` · INSERT `attempts` |
| 200 และ JSON ถูก | แปลง `answer` · `conf_pct` · M · D · สถานะ → `status = model_status` · บันทึก `upstream` และ `request_id` ของครั้งนั้น |
| ไม่สำเร็จ และ `attempt_count < 3` | `status = 'QUEUED'` · `next_attempt_at = now() + 0.5 s × attempt_count` · `seq` คงเดิม |
| ไม่สำเร็จ และ `attempt_count = 3` | `status = 'ERROR'` · ไม่ส่งอีก |

- `AbortController` 60 วินาทีต่อคำขอ · รายการที่ลองซ้ำกลับเข้ากลุ่มเดิมตาม `received_at` เดิม
- `fail2`: 500 ครั้งที่ 1–2 → ครั้งที่ 3 ได้ผล `data-attempts="3"` · `poison`: 500 ทั้ง 3 ครั้ง → `ERROR` `data-attempts="3"`

### 6.5 `upstream-row` บนหน้า `/telemetry`

- แยก `X-Upstream` ด้วยจุลภาค: ที่อยู่สุดท้ายคือตัวที่ตอบ · ที่อยู่ก่อนหน้าคือตัวที่ NGINX ต่อไม่ได้ → `last_result = 'fail'`
- ตัวที่ตอบ: 200 → `ok_count += 1` · `last_result = 'ok'` · `last_ok_at = now()` · 502/504 → `fail` · 500 ของแอปไม่ถือว่าล่ม
- `data-state = "down"` เมื่อ `last_result = 'fail'` หรือ (`last_ok_at` เก่ากว่า 30 วินาที และมี upstream อื่นที่ตอบใน 30 วินาทีล่าสุด) · นอกนั้น `up`
- `data-count = ok_count` · `telemetry-pending` = ค่า P ของ G6

---

## 7. ข้อกำหนดของเว็บเพื่อการตรวจ (5 ส่วน)

### 7.1 การเปิดระบบ

```bash
cd hw/app
cp .env.example .env
docker compose up -d --build
```

- `GET http://127.0.0.1:3430/api/health` → 200 `{"status":"ok"}` ภายใน 600 วินาที โดยไม่แก้ไฟล์ใด (web รอ db ด้วย healthcheck · migration และ seed อัตโนมัติ)
- `.env.example`:

```dotenv
AI_MODE=mock
ENABLE_TEST_API=1
TEST_KEY=hw-test-key
BUG_MODE=0
MOCK_DELAY_MS=200
STUDENT_TAG=hw-41b-ra2vua
AI_BASE_URL=http://nginx:8080
AI_API_KEY=mock-key-not-secret
VAST_INSTANCE_ID=
```

- service: `web` · `db` · `nginx` · `mock-ai-0` · `mock-ai-1` เท่านั้น (Dispatcher อยู่ใน `web`)
- NGINX โหมดจำลองใช้ `least_conn` + Failover และรูปแบบล็อก `hw` · ล็อกที่ `hw/app/logs/nginx_access.log`
- ชุด 30 รายการได้สถานะสุดท้ายครบภายใน 60 วินาที: 30 × 200 ms ÷ 8 worker ≈ 1 วินาที (+ เวลาย่อภาพ)

### 7.2 บัญชีทดสอบ

รหัสผ่านทุกบัญชี `Hw-test-pass`

| ชื่อผู้ใช้ | บทบาท | หน่วยงาน |
|---|---|---|
| `staff1` | ผู้ส่งงาน | `U1` (จัดซื้อ) |
| `staff2` | ผู้ส่งงาน | `U2` (คลังสินค้า) |
| `reviewer1` | ผู้ตรวจทาน | ทุกหน่วยงาน |
| `admin1` | ผู้ดูแลระบบ | — |

รหัสผ่านเก็บเป็น bcrypt · เซสชันเป็นคุกกี้ HttpOnly ลงนามด้วย `SESSION_SECRET`

### 7.3 ตัวประมวลผลจำลองและ API สำหรับทดสอบ

- `mock-ai-0` (8001) · `mock-ai-1` (8002) ใช้ contract ใน §5 ทั้งแบบ stream (SSE `data: {...}` แล้ว `data: [DONE]` · chunk สุดท้ายมี `usage`) และไม่ stream · หน่วง `MOCK_DELAY_MS`
- ผลจากชื่อไฟล์ใน header `X-Item-Filename`: regex `^n(\d+)_v(\d+)_g(\d+)_m(\d)` บนชื่อไฟล์ไม่รวมนามสกุล · มีข้อความต่อท้ายได้ · ไม่ตรง → `n10000_v700_g10700_m0`
- ข้อความที่ mock ตอบ: JSON 7 ช่อง · M ช่องแรกตามลำดับ `invoice_no` → `invoice_date` → `seller` → `client` เป็น `null` ที่เหลือ `"MOCK"` · ยอดเงินเขียนแบบเดียวกับ Dataset (`10700` → `"$ 107,00"` · `1000000` → `"$ 10 000,00"`) · `g0` → `"gross": null`
- `logprobs`: token ของค่า `gross` มี logprob รวม = ln(0.905) จึงได้ `conf_pct` = 90 · token อื่น logprob −0.01
- `X-Attempt`: ชื่อไฟล์มี `poison` → 500 ทุกครั้ง · มี `fail2` → 500 เมื่อ `X-Attempt` ≤ 2
- API ทดสอบ (เมื่อ `ENABLE_TEST_API=1` และ `X-Test-Key: hw-test-key` · ไม่เช่นนั้น 404)

| API | ผล |
|---|---|
| `POST /api/test/reset` | ล้างรายการ ผล ประวัติแก้ผล สถิติ upstream · คงบัญชี · Dispatcher ทำงาน · `data-seq` กลับเป็น 0 |
| `POST /api/test/dispatcher` `{"paused": true\|false}` | หยุดหรือเปิด Dispatcher |

### 7.4 หน้าเว็บและ `data-testid`

| หน้า | เส้นทาง | สิทธิ์ | `data-testid` |
|---|---|---|---|
| เข้าสู่ระบบ | `/login` | ทุกคน | `login-username` · `login-password` · `login-submit` · `login-error` |
| ส่งงาน | `/submit` | staff | `submit-files` (input type=file multiple accept=".jpg,.jpeg,.png") · `submit-urgent` · `submit-send` · `submit-error` |
| ผล | `/results` | staff (แผนกตัวเอง) · reviewer (ทุกแผนก) | `result-row` · `override-open` (เฉพาะ reviewer และแถวที่มีสถานะสุดท้ายที่ไม่ใช่ `ERROR`) |
| แก้ผล | กล่องโต้ตอบ | reviewer | `override-status` (OK · WARN · ALERT · INVALID) · `override-reason` · `override-submit` · `override-error` |
| รายงานรายวัน | `/report` | reviewer | `report-date` · `report-row` · `report-export-csv` |
| สถานะระบบ | `/telemetry` | admin | `telemetry-pending` · `upstream-row` |
| ทุกหน้า | — | — | `build-stamp`: `hw-41b-ra2vua · mock · <git sha 7 ตัว> · <UTC>` (โหมด GPU ต่อท้าย `· vast:<instance id>`) |

| องค์ประกอบ | แอตทริบิวต์ |
|---|---|
| `result-row` | `data-item` (ชื่อไฟล์) · `data-unit` · `data-urgent` · `data-status` · `data-original-status` · `data-seq` · `data-attempts` · `data-upstream` · `data-request-id` |
| `report-row` | `data-unit` · `data-ok-rate` · `data-alert` (`red`/`none`) · `data-total` · `data-n-ok` · `data-n-warn` · `data-n-alert` · `data-n-invalid` · `data-n-error` |
| `upstream-row` | `data-upstream` · `data-state` (`up`/`down`) · `data-count` |

- `/results` ไม่แบ่งหน้า (≥ 300 แถว) ใหม่อยู่บน · รีเฟรชทุก 1 วินาที · แสดงยอดเงินเป็นดอลลาร์ (`gross_c / 100`) และ `conf_pct`
- `/report` เปิดมาเป็นวันนี้ตาม Asia/Bangkok · `total` = OK + WARN + ALERT + INVALID + ERROR
- อัตราปกติ: `d = ok + warn + alert` · `d = 0 → "NA"` · `r10 = floor((2000 × ok + d) / (2 × d))` · แสดง `(r10 / 10).toFixed(1)` · `red` เมื่อ `r10 < 800`
- คำขอที่ถูกปฏิเสธแสดงข้อความใน `submit-error` หรือ `override-error` และไม่บันทึกรายการใด · G6 ตอบ 429 + `Retry-After`
- ไม่มีสิทธิ์: หน้าเว็บ redirect `/login` · API 403 (ไม่ได้เข้าสู่ระบบ 401)

### 7.5 การรองรับชุดทดสอบของผู้สอน (V1–V17)

| รหัส | ส่วนที่รองรับ |
|---|---|
| V1 | §7.1 · §7.2 · ค่าตั้งต้น `n10000_v700_g10700_m0` → `OK` |
| V2–V5 | `lib/rules.ts` · ค่าขอบตาม TEST-DATA §2 |
| V6 | `maxStatus()` ตาม G7 |
| V7 | §6.1 G1 · G2 |
| V8 | §6.1 G3 |
| V9 | §6.3 G4 |
| V10 | §6.4 G5 · mock `X-Attempt` |
| V11 | §6.2 G6 |
| V12 | override: `role = reviewer` · `[...reason.trim()].length >= 10` |
| V13 | §7.4 สูตรอัตราปกติ · CSV จาก query เดียวกับ `report-row` |
| V14 | middleware ตรวจบทบาท · query ผลกรองด้วย `unit` |
| V15 | `least_conn` บน 2 mock · `upstream_stats` |
| V16 | `proxy_next_upstream error timeout` + `max_fails=1` |
| V17 | `BUG_MODE=1` ตาม `BUGS-SECRET.md` |

---

## 8. โครงโค้ดเป้าหมายใต้ `hw/app/`

```text
hw/app/
├── docker-compose.yml · .env.example
├── web/            Next.js · app/(login|submit|results|report|telemetry) · app/api/*
│   ├── lib/rules.ts         R1–R4 · G7 · BUG_MODE (อ่าน BUG_MODE ที่นี่และ URGENT_MAX/QUEUE_CAP)
│   ├── lib/answer.ts        parse JSON · เซนต์ · M · D · logprob ของ gross · conf_pct
│   ├── lib/image.ts         ย่อภาพด้วย image_size (sharp)
│   ├── lib/dispatcher.ts    G4 · G5 · upstream_stats
│   ├── lib/report.ts        G9 · G10 · G11
│   └── db/migrations/       schema ตาม §2 · seed 4 บัญชี
├── nginx/          nginx.conf.template · entrypoint สร้าง hw_key.conf
├── mock-ai/        main.py (FastAPI · stream/ไม่ stream) · Dockerfile
├── dashboard/      dashboard สดสำหรับ timelapse (loss · util · ค่าเช่าสะสม)
├── logs/           nginx_access.log (mount)
└── ai/
    ├── common/     prompt.json (system/user prompt · image_size · max_tokens 256 · temperature 0) · answer.py · image.py
    ├── train/      train.py (LoRA · seed · หยุดที่ 50 นาที · logs)
    ├── serve/      run_replica.sh · nginx_gpu.conf
    ├── eval/       eval.py (val + hidden · base + trained · ผ่าน NGINX)
    └── loadgen/    loadgen.py (stream) · summary.py · failover.py
```
