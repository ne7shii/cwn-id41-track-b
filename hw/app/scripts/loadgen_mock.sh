#!/usr/bin/env bash
# TD-STREAM-1 · ai/loadgen (stream) against the mock NGINX (127.0.0.1:8080) · N = 4 for 20 s
# Needs a Python with aiohttp + Pillow:  PY=/path/to/venv/bin/python scripts/loadgen_mock.sh [workdir]
# Checks: every row has t_first · completion_tokens >= 2 · request_id found in logs/nginx_access.log
set -euo pipefail
APP="$(cd "$(dirname "$0")/.." && pwd)"
PY="${PY:-python3}"
WORK="${1:-$APP/.tmp-B12/loadgen}"
mkdir -p "$WORK/inputs"
OUT="$WORK/loadgen_smoke.jsonl"
rm -f "$OUT"

# 26 mock inputs (the mock answers from X-Item-Filename = file name)
"$PY" - "$WORK/inputs" <<'EOF'
import csv, hashlib, sys
from pathlib import Path
from PIL import Image
d = Path(sys.argv[1])
rows = []
for k in range(26):
    i = f"n10000_v700_g10700_m0_lg{k:02d}"
    p = d / f"{i}.jpg"
    Image.new("RGB", (640, 900), (220, 230, 240 - k)).save(p, "JPEG", quality=90)
    rows.append((i, hashlib.sha256(p.read_bytes()).hexdigest()))
with open(d / "manifest.csv", "w", newline="") as f:
    w = csv.writer(f); w.writerow(["id", "sha256"]); w.writerows(rows)
EOF

"$PY" "$APP/ai/loadgen/loadgen.py" --config c3 --levels 4 --warmup 0 --measure 20 \
  --nonce ra2vua2co2v6 --api-key "${AI_API_KEY:-mock-key-not-secret}" --base-url http://127.0.0.1:8080 \
  --inputs "$WORK/inputs" --out "$OUT" > "$WORK/loadgen_stdout.json"

"$PY" - "$OUT" "$APP/logs/nginx_access.log" <<'EOF'
import json, sys
rows = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
log = open(sys.argv[2], errors="replace").read()
miss_tf = [r for r in rows if r.get("t_first") in (None, "")]
low_tok = [r for r in rows if (r.get("completion_tokens") or 0) < 2]
no_rid = [r for r in rows if not r.get("request_id") or r["request_id"] not in log]
bad = [r for r in rows if r.get("status") != 200]
ups = sorted({(r.get("x_upstream") or "").split(",")[-1].strip() for r in rows})
print(json.dumps({"rows": len(rows), "missing_t_first": len(miss_tf), "completion_tokens_lt2": len(low_tok),
                  "request_id_not_in_nginx_log": len(no_rid), "non_200": len(bad), "upstreams": ups,
                  "sample": rows[0] if rows else None}, ensure_ascii=False))
sys.exit(0 if rows and not (miss_tf or low_tok or no_rid or bad) else 1)
EOF
echo "TD-STREAM-1 PASS"
