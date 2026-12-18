-- 001_init.sql · InvoiceFlow schema ตาม ref/docs/DESIGN.md §2 (ER Diagram)
-- รันโดย runMigrations() ใน web/lib/db.ts ภายใน transaction เดียว (ห้ามใส่ BEGIN/COMMIT ในไฟล์นี้)

-- users · ผู้ส่งงาน (staff) · ผู้ตรวจทาน (reviewer) · ผู้ดูแลระบบ (admin)
CREATE TABLE users (
  id            serial PRIMARY KEY,
  username      text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('staff', 'reviewer', 'admin')),
  unit          text CHECK (unit IN ('U1', 'U2')),
  -- G12: ผู้ส่งงานต้องมีแผนก · reviewer/admin ไม่ผูกแผนก (null)
  CHECK ((role = 'staff') = (unit IS NOT NULL))
);

-- batches · ชุดที่ส่งในครั้งเดียว (1–30 ใบ · G1)
CREATE TABLE batches (
  id          serial PRIMARY KEY,
  user_id     int NOT NULL REFERENCES users (id),
  unit        text NOT NULL CHECK (unit IN ('U1', 'U2')),
  urgent      boolean NOT NULL DEFAULT false,
  size        int NOT NULL CHECK (size BETWEEN 1 AND 30),
  received_at timestamptz NOT NULL DEFAULT now()
);

-- items · รายการ = Outbox
CREATE TABLE items (
  id              bigserial PRIMARY KEY,
  batch_id        int NOT NULL REFERENCES batches (id) ON DELETE CASCADE,
  unit            text NOT NULL CHECK (unit IN ('U1', 'U2')),
  urgent          boolean NOT NULL DEFAULT false,
  filename        text NOT NULL,                                -- data-item
  image           bytea,
  size_bytes      int NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  status          text NOT NULL DEFAULT 'QUEUED'
                  CHECK (status IN ('QUEUED', 'PROCESSING', 'OK', 'WARN', 'ALERT', 'INVALID', 'ERROR')),
  model_status    text                                          -- data-original-status
                  CHECK (model_status IN ('OK', 'WARN', 'ALERT', 'INVALID', 'ERROR')),
  seq             int,                                          -- data-seq · null จนหยิบครั้งแรก
  attempt_count   int NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 3), -- data-attempts
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  raw             jsonb,                                        -- text · logprobs · completion_tokens
  invoice_no      text,
  invoice_date    text,
  seller          text,
  client          text,
  net_c           bigint,
  vat_c           bigint,
  gross_c         bigint,
  conf_pct        int CHECK (conf_pct BETWEEN 0 AND 100),
  m_missing       int CHECK (m_missing BETWEEN 0 AND 4),
  d_cents         bigint,
  upstream        text,                                         -- data-upstream
  request_id      text,                                         -- data-request-id
  received_at     timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);

-- ดัชนีหยิบงาน (DESIGN §2) · ดัชนีรายงาน · ดัชนีประกอบ
CREATE INDEX items_pick ON items (urgent DESC, received_at, id) WHERE status = 'QUEUED';
CREATE INDEX items_unit_received ON items (unit, received_at);
CREATE INDEX items_received ON items (received_at DESC, id DESC);
CREATE INDEX items_batch ON items (batch_id);
CREATE INDEX items_active ON items (urgent) WHERE status IN ('QUEUED', 'PROCESSING');

-- attempts · ทุกครั้งที่ส่งไป upstream (G5 · ไม่เกิน 3)
CREATE TABLE attempts (
  id          bigserial PRIMARY KEY,
  item_id     bigint NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  n           int NOT NULL CHECK (n BETWEEN 1 AND 3),
  http_status int NOT NULL DEFAULT 0,                           -- 0 = timeout หรือต่อไม่ได้
  upstream    text,
  request_id  text,
  latency_ms  int,
  error       text CHECK (error IN ('http', 'timeout', 'bad_json')),
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attempts_item ON attempts (item_id);

-- overrides · ผู้ตรวจทานแก้ผล (G8) · สถานะเดิมยังอยู่ใน items.model_status
CREATE TABLE overrides (
  id          bigserial PRIMARY KEY,
  item_id     bigint NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  reviewer_id int NOT NULL REFERENCES users (id),
  old_status  text NOT NULL,
  new_status  text NOT NULL CHECK (new_status IN ('OK', 'WARN', 'ALERT', 'INVALID')),
  -- ≥ 10 code point หลังตัดช่องว่าง (API ตรวจด้วย [...reason.trim()].length >= 10 ก่อน)
  reason      text NOT NULL CHECK (char_length(btrim(reason)) >= 10),
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX overrides_item ON overrides (item_id, at);

-- dispatcher_state · แถวเดียว id = 1 เสมอ
CREATE TABLE dispatcher_state (
  id            int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  paused        boolean NOT NULL DEFAULT false,
  seq_counter   int NOT NULL DEFAULT 0,
  urgent_streak int NOT NULL DEFAULT 0
);
INSERT INTO dispatcher_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- กันลบแถว id = 1 (reset ใช้ UPDATE เท่านั้น)
CREATE FUNCTION dispatcher_state_keep() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'dispatcher_state row id=1 must always exist (use UPDATE to reset)';
END;
$$;
CREATE TRIGGER dispatcher_state_no_delete BEFORE DELETE ON dispatcher_state
  FOR EACH ROW EXECUTE FUNCTION dispatcher_state_keep();
CREATE TRIGGER dispatcher_state_no_truncate BEFORE TRUNCATE ON dispatcher_state
  FOR EACH STATEMENT EXECUTE FUNCTION dispatcher_state_keep();

-- upstream_stats · แถวต่อ upstream สำหรับ upstream-row บน /telemetry
CREATE TABLE upstream_stats (
  upstream     text PRIMARY KEY,                                -- data-upstream
  ok_count     int NOT NULL DEFAULT 0,                          -- data-count
  last_result  text CHECK (last_result IN ('ok', 'fail')),
  last_ok_at   timestamptz,
  last_seen_at timestamptz
);
