# board.md · run 20261218-103639-uxkb
กระดานความรู้กลาง: อ่านก่อนเริ่มงาน เพิ่มข้อค้นพบแบบต่อท้ายเท่านั้น (ระบุผู้เขียนและเวลา)

- [2026-12-18 10:55:00 · D01@yolo1] The web is unreachable at `host.docker.internal:3432`; use `http://127.0.0.1:3432`. The mock NGINX is exposed at `127.0.0.1:8080`, key `mock-key-not-secret`.

- [2026-12-18 10:55:00 · D01@yolo1] Mock filenames must start with `n<net>_v…` (regex `^n…`). A prefix such as `urgA_n…_m1` falls back to the default OK. Put `_NN` for duplicates at the end of the name. `poison` can appear anywhere in the name.

- [2026-12-18 10:55:00 · D01@yolo1] For TD-FO-2, wait at least 30 s after the last failure (`fail_timeout=30s`) before expecting `:8002` to be `up`. Before that, all items go to `:8001`.

- [2026-12-18 10:55:00 · D01@yolo1] `upstream-row` shows `down` for a healthy but idle replica once it has been more than 30 s since its last OK and another upstream has answered. This matches DESIGN §6.5. Send at least 2 items within 30 s before asserting that both are `up`.

- [2026-12-18 10:55:00 · D01@yolo1] `data-upstream` is an IP:port such as `172.18.0.x:8001`, so assert on the port suffix. A failover row shows `"…:8002, …:8001"`.

- [2026-12-18 10:55:00 · D01@yolo1] APIs: `POST /api/auth/login` takes JSON `{username,password}`; `POST /api/batches` takes multipart `files` plus `urgent=true`; `POST /api/items/:id/override` takes JSON `{status,reason}` (`result-row` has `data-id`); `GET /api/report.csv?date=`.

- [2026-12-18 10:55:00 · D01@yolo1] Read the report only after the queue is empty, because `total` counts only final statuses. A real PNG named `.jpg` is rejected (stricter than the docs say), while `.JPG` and `.jpeg` are accepted.

- [2026-12-18 11:03:21 · D02@yolo1] TEST-PLAN uses `workers: 1` and runs `POST /api/test/reset` before every TC, because seq, P and upstream stats are shared across the whole system. TC-FO-1/2 call `docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml stop|start mock-ai-1` and must always run start in a `finally` block.

- [2026-12-18 11:03:21 · D02@yolo1] Each GIF is capped at ≤ 20 s and ≤ 3 MB, and all GIFs together at ≤ 90 MB (README-hw line 655). With 71 TCs that's about 1.2 MB per file on average, so record only the UI part where the check happens and set up data through the API.

- [2026-12-18 11:03:21 · D02@yolo1] TC-BUG-1 is a probe that tests the boundaries of 8 rules (R1–R4, G3–G6). With `BUG_MODE=0` it must find 0 failing; in D5 set `EXPECT_BUGS=1` and it must report ≥ 3/8 failing (V17).

- [2026-12-18 11:06:17 · D03@cyolo1] D04 ให้แก้ PR-1 ถึง PR-3 และบันทึกผลการแก้ทุกข้อระดับสูง พร้อมเพิ่มกรณี G1 ชุด 29 ใบ และ G9 การปัด 6.25 → 6.3

- [2026-12-18 11:08:32 · D04@yolo1] TEST-PLAN.md หลังแก้มี 73 TC (เพิ่ม TC-G1-4 ชุด 29 ใบ และ TC-G9-6 ปัดครึ่งขึ้น 6.3 / 80.8 / TD-G9-6) EC-2 = 59/59, EC-3 ≥ 70/73, EC-7 = 73/73 โดยส่วน TC ≤ 81 MB และกันอีก 9 MB ให้ GIF ฉาก GPU

- [2026-12-18 11:08:32 · D04@yolo1] TEST-PLAN.md เพิ่มขั้น P8 (`finally` ทุก TC): เก็บภาพผลจริงแม้ล้ม คืน Dispatcher และเริ่ม mock-ai กลับ TC-FO-2 เปลี่ยนเป็น 5 ใบแรก + 30 ใบใหม่ รวม 35 ใบ

- [2026-12-18 12:03:38 · D05@yolo1] The test suite in `test/e2e` must be run with `BASE_URL=http://127.0.0.1:3432`, because the default `host.docker.internal` can't be reached from this machine. Run `npm install` first, since `node_modules` has been deleted. For the BUG_MODE=1 round, use `EXPECT_BUGS=1 RUN_LABEL=bug1 RUN_DIR=test/evidence/bughunt npx playwright test`. TC-BUG-1 writes the per-rule results for all 8 rules to `<RUN_DIR>/tc-bug-1-probe-<label>.json`, so they can be compared point by point with `test/evidence/run/tc-bug-1-probe-run1.json` (0/8 failing in BUG_MODE=0).

- [2026-12-18 12:03:38 · D05@yolo1] In BUG_MODE=0, run1 and run2 both pass 72/73 and agree on all 73 test cases (no flaky tests), at 12.0 minutes per round. The only failure is TC-CFG-1, with status รอตรวจ-GPU (`../results/train/` is missing). The 73 GIFs are 10 fps, 960 px wide, at most 1.9 MB and 17.2 s each, 31.76 MB in total.
