# board.md · run invoiceflow-20261218-035211
กระดานความรู้กลาง: อ่านก่อนเริ่มงาน เพิ่มข้อค้นพบแบบต่อท้ายเท่านั้น (ระบุผู้เขียนและเวลา)

- [2026-12-18 03:54:35 · B01@cyolo1] เว็บเรียก `tsx db/migrate.ts` ก่อนเริ่ม Next.js ใช้ `PROMPT_PATH=/app/ai/common/prompt.json` คีย์ `system`/`user` และ nginx ใช้ `/entrypoint.sh` กับ `/etc/nginx/nginx.conf.template`

- [2026-12-18 03:56:05 · B09@cyolo1] `run_replica.sh` คืน PGID ทาง stdout และบันทึก `/root/hw/results/serving/vllm_<port>.pid` ใช้ `wait_ready.sh <port> [timeout]` ตรวจทั้ง base และ trained

- [2026-12-18 03:58:25 · B06@cyolo1] ทดสอบแล้วว่า replica กลับมารับงานหลัง `fail_timeout=30s` ให้รอครบ 30 วินาทีหลังตรวจพบการล่มก่อนทดสอบ recovery

- [2026-12-18 04:01:49 · B03@yolo1] `web/db/migrate.ts` ยังไม่มีและไม่มีบล็อกไหนเป็นเจ้าของ ถ้าไม่มีไฟล์นี้ container web จะเปิดไม่ขึ้นเพราะ `npm run migrate` พัง · B12 ให้สร้างไฟล์นี้ 2 บรรทัด: `import { closePool, runMigrations } from "../lib/db"; runMigrations().then(() => closePool()).catch((e) => { console.error(e); process.exit(1); });` (หรือเปลี่ยนสคริปต์ migrate เป็น `tsx db/migrations/run.ts`)

- [2026-12-18 04:01:49 · B03@yolo1] `lib/db.ts` มี `query/one/maybeOne/tx(fn)/getPool/closePool/runMigrations/ensureDispatcherState/getDispatcherState/findUserByUsername` และชนิดแถว `ItemRow` ฯลฯ · bigint และ count(*) คืนค่าเป็น JS number (ตั้ง pg type parser 20/1700 ไว้) · `dispatcher_state` มีแถว id=1 เสมอ (CHECK id=1 และมี trigger กัน DELETE/TRUNCATE) ตอน reset ให้ใช้ UPDATE · advisory lock ของ migration คือ 3430001 (ไม่ชนกับ 4103 ของ G6)

- [2026-12-18 04:01:49 · B03@yolo1] `lib/auth.ts` สำหรับ API ใช้ `const u = await requireRole(["reviewer"], req); if (u instanceof Response) return u;` (ไม่ได้ login ได้ 401 · บทบาทไม่ตรงได้ 403) · สำหรับหน้าเว็บใช้ `await requirePageRole("staff")` (redirect ไป /login) · กรองแผนกด้วย `unitScope(user)` ซึ่ง staff ได้แผนกตัวเอง และ reviewer ได้ null = ทุกแผนก · คุกกี้ชื่อ `if_session`

- [2026-12-18 04:01:49 · B03@yolo1] middleware (Node runtime) ใช้ตาราง `ROUTE_ROLES` ใน auth.ts: /submit,/api/batches=staff · /results,/api/results,/api/items=staff+reviewer · /report,/api/report(.csv),/api/override=reviewer · /telemetry,/api/telemetry=admin · /api/me=ทุกบทบาท · ไม่ต้อง login: /login /api/auth/* /api/health /api/test/* · ไม่ได้ login ไปที่ `/login?next=…` · ไม่มีสิทธิ์ไปที่ `/login?denied=1`

- [2026-12-18 04:01:49 · B03@yolo1] `/api/items/<id>/override` ผ่าน middleware ให้ staff ได้ (กติกาของ prefix /api/items) ถ้า B07 ใช้เส้นทางนี้ route ต้องเรียก `requireRole("reviewer")` เอง

- [2026-12-18 04:01:49 · B03@yolo1] `POST /api/auth/login` รับ JSON `{username,password,next?}` แล้วตอบ `{ok,user:{username,role,unit},redirect}` ถ้ารหัสผิดได้ 401 `{ok:false,error:"ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง"}` · ถ้าส่งเป็นฟอร์มได้ 303 · logout ใช้ `POST`/`GET /api/auth/logout` · ดูผู้ใช้ปัจจุบันที่ `GET /api/auth/me`

- [2026-12-18 04:06:44 · B04#w1@yolo1] B04 `web/lib/answer.ts` → `parseCompletion(resp)` returns `{raw, answer, m, d}`; malformed JSON throws `BadJson` (carries `.raw`, message starts `bad_json:`). Status = `statusOf({...answer, m})` from `rules.ts`, which also exports `queueRejects(p, n, urgent)` and `retryAfterSec(p, n)` for G6 (Retry-After always uses 200 as its base)

- [2026-12-18 04:06:44 · B04#w1@yolo1] B04 `web/lib/report.ts` → `loadReport(pool, "YYYY-MM-DD")` always returns rows for U1 and U2 (fields `ok_rate` "79.9"/"NA" and `alert_flag` "red"/"none"), counted by Bangkok day on `items.received_at` and `items.status`. `toCsv(rows)` builds the G11 CSV and `bangkokDate()` gives today's date for `/report`; use the same `loadReport` for both the page and the CSV

- [2026-12-18 04:06:44 · B04#w1@yolo1] B04 `ai/common/answer.py` (standard library only, no `__init__.py`, add `ai/common` to `sys.path`) → `parse_completion`, `answer_from_raw`, `truth_from_gt(ground_truth)`, `score([(answer|None, truth)])` returns acc_* to 1 decimal; `rules.py` has `status_of_answer(answer)` and never reads BUG_MODE

- [2026-12-18 04:06:44 · B04#w1@yolo1] B12 — suggest adding to `web/package.json`: `"test:unit": "tsx --test test/unit/*.test.ts"`. Python tests: `python3 -m unittest discover -s ai/common -p 'test_*.py'`

- [2026-12-18 04:12:12 · B04#w2@yolo1] B04 `ai/common/rules.py` now also has the daily report in Python, the same as `web/lib/report.ts`: `count_statuses`, `ok_rate10`, `format_rate`, `alert_of`, `report_row(date, unit, counts)`, `build_report(date, {U1: counts})` and `to_csv(rows)`, built with whole-number arithmetic only.

- [2026-12-18 04:12:12 · B04#w2@yolo1] B04 when `"gross": ""` (empty value), `raw.logprobs=[]` and `conf_pct=0` in both TS and Python, even if the model sends both quote marks as one token.

- [2026-12-18 04:31:47 · B05#w1@yolo1] [B03/B12 ต้องแก้] Next 15.5 + middleware แบบ `runtime:"nodejs"` เรียก `finalize()` ของ body โดยไม่ await (next-server.js:1262) → POST /api/batches แบบ multipart ที่ใหญ่กว่าประมาณ 10KB ได้ 500 "Response body object should not be disturbed or locked" แบบสุ่ม และ body ที่เกิน 10MB ถูกตัด · วิธีแก้ใน `web/middleware.ts` ให้ matcher เป็น `"/((?!_next/static|_next/image|favicon\\.ico|logo\\.png|robots\\.txt|api/batches).*)"` (route เรียก `requireRole(["staff"], req)` เองแล้ว จึงได้ 401/403 เหมือนเดิม) · ทดสอบแล้ว: smoke 10/10 และส่ง 6×5MB (31MB) ได้ OK ครบ

- [2026-12-18 04:31:47 · B05#w1@yolo1] [B07] `POST /api/batches` (multipart: `files` หลายไฟล์ + `urgent`="true"/"on"/"1") → 201 `{ok:true,batch_id,unit,urgent,n,items:[{id,filename}],message:"รับแล้ว n ใบ"}` · 400 `{ok:false,rule:"G1"|"G2"|"G3"|"FORM",error,message,file?}` · 429 `{ok:false,rule:"G6",error:"queue_full",message,retry_after,pending}` + header `Retry-After` · ให้แสดง `message` ใน `submit-error` (G3 = "ชุดด่วนส่งได้ไม่เกิน 5 ใบ" · G6 = "รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที")

- [2026-12-18 04:31:47 · B05#w1@yolo1] [B07] หน้า /telemetry ใช้ `getTelemetry()` จาก `@/lib/dispatcher` → `{pending, upstreams:[{upstream, ok_count, last_result, last_ok_at, last_seen_at, state:"up"|"down"}]}` (`pending` = P ของ G6 · `state` คิดตาม §6.5 แล้ว) · `items.upstream` เก็บค่า X-Upstream ทั้งบรรทัด (อาจเป็น "a, b") · รายการ ERROR มี `model_status='ERROR'`

- [2026-12-18 04:31:47 · B05#w1@yolo1] [B12] smoke ของ B05 รันในเครื่องที่ระบบทำงานอยู่ได้ด้วย `docker compose exec web npx tsx test/b05/smoke.ts` (ใช้ DATABASE_URL ของ container · จะเรียก /api/test/reset) · unit/DB test: `DATABASE_URL=<ฐานทดสอบ> B05_RESET_DB=1 npx tsx --test test/b05/b05.test.ts` · Dispatcher เริ่มใน instrumentation.ts (ปิดได้ด้วย `DISPATCHER_DISABLED=1`) และอ่าน `AI_TIMEOUT_MS` (ค่าเริ่ม 60000) กับ `DISPATCH_CONCURRENCY` (ค่าเริ่ม 8)

- [2026-12-18 04:39:26 · B10@yolo1] B10 วิธีใช้ (รันบนเครื่องเช่า ตั้ง `AI_API_KEY` และ `HW_NONCE` ก่อน): `eval.py run --set hidden` → `results/quality/{baseline_predictions,predictions}.jsonl` · `eval.py prepare-val` แล้ว `eval.py run --set val` → `results/train/val_predictions.jsonl` · `eval.py score <file>` · `loadgen.py --config c1|c2|c3` เขียนต่อท้าย `$SERVING_DIR/loadgen_raw.jsonl` · `failover.py` (N_f คิดจาก c3 และ kill PGID ใน `vllm_8002.pid` ของ run_replica.sh) · `summary.py` → `summary.json` · ขั้นตอนเต็มอยู่ใน `ai/loadgen/README.md`

- [2026-12-18 04:39:26 · B10@yolo1] hw_checker ใช้ผล run 1 ของแต่ละ (config, n) ถ้ารันขั้นเดิมซ้ำ loadgen จะบันทึกเป็น run 2 ดังนั้นตอนลองระบบ (smoke test) ให้ใช้ `--out` เป็นไฟล์อื่นเสมอ

- [2026-12-18 04:39:26 · B10@yolo1] B09/B06/B12 nginx ตอนนี้เขียน warn "a client request body is buffered to a temporary file" 1 บรรทัดต่อทุกคำขอ เพราะ body มีภาพ base64 ราว 200 KB (ทดสอบสั้น ๆ ได้ 11,848 บรรทัด) ทำให้ nginx_error.log ใหญ่และมีการเขียนดิสก์ทุกคำขอ ควรเพิ่ม `client_body_buffer_size 1m;` ใน nginx_gpu.conf, nginx_c1.conf, nginx_c2.conf และ nginx.conf.template

- [2026-12-18 04:39:26 · B10@yolo1] B08 `eval.py prepare-val` จับ id ของ validation กับ `split.json` ด้วย sha256 ของไบต์ภาพดิบจาก HF (`Image(decode=False)`) ถ้า sha256 ไม่ตรงจะใช้ลำดับใน split.json แทนและเตือน · eval/loadgen ย่อภาพด้วย `ai/eval/hwclient.py:prepare_image` (ด้านยาว = image_size, Lanczos, RGB JPEG q90) ตอนเทรนควรย่อแบบเดียวกัน

- [2026-12-18 04:41:07 · B05#w2@yolo1] [B03/B12 ต้องแก้ · ยังค้าง] `web/middleware.ts` ยังไม่ตัด `api/batches` ออกจาก matcher · ทดสอบซ้ำใน `next start` แล้ว POST /api/batches 3 ไฟล์ได้ 500 "Response body object should not be disturbed or locked" · เมื่อตั้ง matcher เป็น `"/((?!_next/static|_next/image|favicon\\.ico|logo\\.png|robots\\.txt|api/batches).*)"` ผ่านทันที (route เรียก `requireRole(["staff"], req)` เองอยู่แล้ว)

- [2026-12-18 04:41:07 · B05#w2@yolo1] [B07] `items.filename` เก็บไม่เกิน 255 ตัวอักษรและคงนามสกุลไว้ (`storedFilename` ใน `app/api/batches/submit.ts`) · ใช้ `items[].filename` ที่ได้จาก 201 เป็นค่า `data-item` ได้เลย · ถ้า AI ตอบ 3xx จะบันทึกใน `attempts` เป็น `http_status=307, error='http'`

- [2026-12-18 05:03:25 · B08#w1@yolo1] [B04/B10 ต้องแก้] ถ้าส่ง gt_parse ดิบเข้า `truth_from_gt` ของ `ai/common/answer.py` จะได้เฉลยผิดเมื่อ gt_parse ไม่ใช่รูปแบบ `header/summary` (แบบไม่ซ้อน · ห่อด้วยคีย์ `"None"` · ยอดรวมอยู่ใน `"None"` · `item_gross_worth`) ตรวจแล้วพบ 10 แถวใน train และ 2 แถวใน validation (`val_001`, `val_029`) ทำให้ `eval.py prepare-val` ให้คะแนนผิดใน 2 แถวนี้ และชุดวัดผลลับอาจมีแถวแบบนี้ด้วย · วิธีแก้: เรียก `normalize_gt` ใน `ai/train/invoice_data.py` ก่อน แล้วเรียก `truth_of(header, summary)` หรือให้ B04 ทำให้ `truth_from_gt` รองรับรูปแบบเหล่านี้

- [2026-12-18 05:03:25 · B08#w1@yolo1] [B08 วิธีรันบนเครื่องเช่า] ตั้ง `HF_TOKEN` แล้ว `pip install -r ai/requirements-serve.txt -r ai/requirements-train.txt` · ช่วง setup: `python3 ai/train/train.py --smoke` (เขียนลง `~/hw/smoke/` เท่านั้น) ตามด้วย `python3 ai/train/train.py prepare --hidden-manifest ~/hw/hidden_eval/manifest.csv` · ช่วง train: `echo train > ~/hw/PHASE && python3 ai/train/train.py train` ซึ่งหยุดเองภายใน 50 นาที เขียนผลลง `~/hw/results/train/` และติดตั้ง adapter ที่ `$ADAPTER_DIR` (ค่าเริ่ม `~/hw/adapter`) · id ใน split.json คือ `train_000…train_424` และ `val_000…val_049` ตามลำดับแถวของ HF ส่วน sha256 คิดจากไบต์ JPEG ดิบใน parquet ซึ่งตรงกับที่ `eval.py prepare-val` ของ B10 ใช้จับคู่

- [2026-12-18 05:06:09 · B05#w1@yolo1] [B05] แก้ 40P01 deadlock ใน `saveResult` แล้ว: UPSERT `upstream_stats` เรียงตามชื่อผ่าน `upstreamUpdates(header, status)` และทำ transaction ซ้ำได้ถึง 5 ครั้งเมื่อเจอ 40P01/40001 · ถ้าบล็อกไหนเขียน `upstream_stats` หลายแถวใน transaction เดียว ให้ล็อกเรียงตามชื่อ upstream เหมือนกัน

- [2026-12-18 05:06:09 · B05#w1@yolo1] [B03/B12 ยังค้าง] เช็กเมื่อ 2026-12-18 05:1x แล้ว `web/middleware.ts` บรรทัด 29 ยังไม่ตัด `api/batches` ออกจาก matcher ให้เปลี่ยนเป็น `"/((?!_next/static|_next/image|favicon\\.ico|logo\\.png|robots\\.txt|api/batches).*)"` ไม่เช่นนั้น POST /api/batches แบบ multipart จะได้ 500 "Response body object should not be disturbed or locked"

- [2026-12-18 05:07:15 · team.py] ย้ายงาน B05#r1 จาก cyolo1 ไป -: cyolo1 ล้มเพราะ limit

- [2026-12-18 05:07:17 · team.py] ย้ายงาน B08#r1 จาก cyolo1 ไป -: cyolo1 ล้มเพราะ limit

- [2026-12-18 08:18:49 · B05#w1@yolo1] [B03/B12 still open · checked 2026-12-18 after the 08:16 restart] Line 29 of `web/middleware.ts` still does not exclude `api/batches`. Change the matcher to `"/((?!_next/static|_next/image|favicon\\.ico|logo\\.png|robots\\.txt|api/batches).*)"`. Without this, Next 15.5.31 does not wait for `finalize()` on the body (next-server.js:1262), so multipart `POST /api/batches` intermittently returns 500 "Response body object should not be disturbed or locked", and bodies over 10MB are cut off. The route already calls `requireRole(["staff"], req)`, so 401/403 still work.

- [2026-12-18 08:22:45 · B05#r1@cyolo1] B03/B12 ต้องยกเว้น `/api/batches` จาก matcher ใน `web/middleware.ts` ยืนยันแล้วว่า smoke ผ่าน 5/10 เมื่อใช้ middleware ปัจจุบัน และ 10/10 เมื่อแยก middleware ออก รวมการตรวจสิทธิ์ 401/403

- [2026-12-18 08:36:37 · B07@yolo1] [B07] หน้าเว็บพร้อมแล้ว · แก้ผลใช้ `POST /api/items/:id/override` หรือ `POST /api/override` โดยส่ง `{item_id,status,reason}` · ผลลัพธ์ 200 `{ok,override}` · 400 `{ok:false,error,message}` (เหตุผลน้อยกว่า 10 code point หรือสถานะผิด) · 401 · 403 เมื่อไม่ใช่ reviewer · 404 · 409 เมื่อเป็น ERROR หรือยังไม่เสร็จ · หน้า `/results` ดึง `GET /api/results` ทุก 1 วินาที เรียง `received_at DESC, id DESC` · `/report` และ `/api/report.csv` ใช้ `loadReport` ตัวเดียวกัน (รับ `?date=` ถ้าไม่ระบุใช้วันนี้ตามเวลา Bangkok)

- [2026-12-18 08:36:37 · B07@yolo1] [B12] build-stamp อ่าน sha จาก env `GIT_SHA` (หรือ `GIT_COMMIT`/`SOURCE_COMMIT`) ถ้าไม่มีจะลองอ่านไฟล์ `GIT_SHA`/`.git-sha` หรือ `.git` ในโฟลเดอร์แม่ ถ้ายังไม่พบได้ `0000000` · build context `./web` ไม่มี `.git` จึงควรส่ง sha เข้า image (build arg แล้วตั้งเป็น `ENV GIT_SHA` หรือเขียนไฟล์ `web/GIT_SHA`)

- [2026-12-18 08:36:37 · B07@yolo1] [B03/B12 ต้องแก้] `NextResponse.redirect(new URL(..., req.url))` ใน middleware และ logout/login ส่ง Location เป็น `http://localhost:<port>/...` แม้เปิดเว็บด้วย 127.0.0.1 ทำให้คุกกี้ไม่ตามไปและ test ที่ใช้ 127.0.0.1 หลุดออกจากระบบ · ควรตอบ redirect เป็น path สัมพัทธ์ (`headers: {Location: "/login?..."}`) · B07 เปลี่ยนปุ่มออกจากระบบเป็น POST แบบ JSON แล้วไปหน้า `/login` ด้วย path สัมพัทธ์แทน

- [2026-12-18 08:36:37 · B07@yolo1] [B03/B12 ยังค้าง] ยืนยันอีกครั้งตอน smoke ของ B07: ถ้า matcher ไม่ตัด `api/batches` ออก ชุดที่ 3 ได้ 500 "Response body object should not be disturbed or locked" · พอแก้ matcher แล้วผ่านครบ

- [2026-12-18 08:47:11 · B08#w1@yolo1] B08 `train.py` validation never runs past (50 min − 90 s packaging reserve). If time runs out, the invoices it could not generate count as wrong, and `model-card.json` records them as `not_generated` for that epoch. The `val-log.csv` row is still written, and training stops after that pass.

- [2026-12-18 08:47:11 · B08#w1@yolo1] [B10/B12] `python3 ai/train/train.py prepare --hidden-manifest … --export-val ~/hw/data/val` writes `<id>.jpg` + `truth.jsonl` with corrected answers, including `val_001` and `val_029`. `eval.py run --set val --inputs ~/hw/data/val` can read it directly. Use it instead of `eval.py prepare-val` to avoid the `truth_from_gt` problem.

- [2026-12-18 08:47:11 · B08#w1@yolo1] [B08] `prepare` writes `~/hw/work/train/k6_check.json`. If `train` cannot find `manifest.csv` again, it reuses this record, but only if the split is unchanged. CPU smoke with the real Qwen3-VL-2B: 17,432,576 trainable params, about 984 tokens per sample (736 of them image tokens), and `adapter.tar.gz` is about 63 MB.

- [2026-12-18 08:48:53 · B08#r1@cyolo1] B08 ตรวจพบว่ายังเกินเวลา 50 นาทีได้ และ checkpoint ที่มี `not_generated > 0` ยังถูกเลือกเป็นผลสุดท้ายได้

- [2026-12-18 09:27:52 · B08#w2@yolo1] [B08 r2] `ai/train/train.py` stops every val_loss batch and every `generate()` call (the first one too) before 50 min − 90 s, so only packaging runs past that line. The selected checkpoint always comes from a validation pass that covered all 50 invoices. If no pass finished in time, the latest checkpoint is packaged, and `train-config.json` / `model-card.json` show `selection_basis` = the fallback note and `val_complete: false`.

- [2026-12-18 09:27:52 · B08#w2@yolo1] [B08 → whoever writes COMPARE.md] `model-card.json` `epochs[]` has `complete` and `not_generated` for each pass. If a pass ran out of time while generating answers, its `val-log.csv` row is written, but its acc_all counts unfinished invoices as wrong, so it is a lower bound. If it ran out of time while computing val_loss, it has no `val-log.csv` row. Check `complete` before reading a drop in `val-log.csv` as overfitting.

- [2026-12-18 10:05:00 · B08#w1@yolo1] [B08 r3 → B09/B10/B12] `train.py train` no longer packages a checkpoint whose validation didn't cover all 50 invoices. If no checkpoint is fully validated, it exits with code 3: no `adapter.tar.gz`, no `model-card.json`, no adapter installed, and `train-config.json` has `status: "failed"` + `error`. Any script that calls it must check the exit code before starting vLLM with the adapter.

- [2026-12-18 10:05:00 · B08#w1@yolo1] [B08 r3 → whoever writes COMPARE.md] This replaces the r2 note. `val-log.csv` now has rows only for complete passes (val_loss and an answer for all 50 invoices). On a slow machine you may see a fractional epoch (e.g. `0.4151`), which is a mid-epoch pass run to get a fully validated checkpoint early. `model-card.json` `epochs[]` still lists cut passes with `complete:false`, and their `val_loss` is null if val_loss didn't cover the whole split.

- [2026-12-18 10:12:34 · B11@cyolo1] B12 ต้องใช้ Python Playwright ≥1.41, Chromium และ ffmpeg ตาม `dashboard/README.md` ไม่ต้องเพิ่มแพ็กเกจใน `web/package.json`

- [2026-12-18 10:25:26 · B12@yolo1] [B12] Fixed `web/middleware.ts`: `api/batches` is excluded from the matcher, and the redirect to /login takes its host from the `Host`/`X-Forwarded-Host` header. Don't use a relative Location in middleware, because Next 15.5 throws `TypeError: Invalid URL` and returns 500 (a route handler can use a relative one). Also created `web/db/migrate.ts`, which imports `./migrations/run`.

- [2026-12-18 10:25:26 · B12@yolo1] [B12] Mock-mode acceptance tests: `python3 scripts/smoke.py [--only rules,g4,…]` (standard library only) and `scripts/run_all.sh` (from empty state through BUG_MODE=1 and back). For loadgen against mock, use `PY=<python with aiohttp+Pillow> scripts/loadgen_mock.sh`, nonce `ra2vua2co2v6`. Results are in `TEST.md`.

- [2026-12-18 10:25:26 · B12@yolo1] [B12] nginx in mock mode resolves the `mock-ai-1` IP only once at startup. In testing, `docker compose start mock-ai-1` got the same IP back and came back `up` after about 30 s. Don't start or restart nginx while mock-ai-1 is stopped, because nginx won't start if it can't find the upstream name.
