#!/usr/bin/env bash
# B12 · full mock-mode acceptance run (V1–V17) from a clean state.
#   scripts/run_all.sh            # build + every check, leaves the stack running (BUG_MODE=0)
#   KEEP_DB=1 scripts/run_all.sh  # do not wipe the pgdata volume first
#   DOWN=1 scripts/run_all.sh     # docker compose down -v at the end
# Loadgen (TD-STREAM-1) needs a Python with aiohttp + Pillow: PY=/path/bin/python (skipped if missing).
set -uo pipefail
APP="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP"
OUT="${OUT_DIR:-$APP/.tmp-B12/run}"
mkdir -p "$OUT"
PY="${PY:-python3}"
rc=0
step() { printf '\n######## %s\n' "$*"; }

wait_health() {
  local t0=$SECONDS
  until curl -fsS http://127.0.0.1:3430/api/health >/dev/null 2>&1; do
    (( SECONDS - t0 > 600 )) && { echo "health not 200 within 600 s"; return 1; }
    sleep 2
  done
  echo "health 200 after $((SECONDS - t0)) s"
}

step "1. cp .env.example .env && docker compose up -d --build"
[ "${KEEP_DB:-0}" = 1 ] || docker compose down -v --remove-orphans >/dev/null 2>&1
cp .env.example .env
t0=$SECONDS
docker compose up -d --build > "$OUT/up.log" 2>&1 || { tail -30 "$OUT/up.log"; exit 1; }
wait_health || exit 1
echo "up --build + health: $((SECONDS - t0)) s (limit 600 s)"

step "2. smoke (BUG_MODE=0): login · R1–R4 · G1–G6 · G8 · report · G12 · upstream x2"
python3 scripts/smoke.py --json "$OUT/smoke.json" || rc=1

step "3. failover: stop mock-ai-1 → 20 items, no ERROR · start → :8002 up"
python3 scripts/smoke.py --only failover --json "$OUT/failover.json" || rc=1

step "4. loadgen stream against mock NGINX (TD-STREAM-1)"
if "$PY" -c "import aiohttp, PIL" 2>/dev/null; then
  PY="$PY" scripts/loadgen_mock.sh "$OUT/loadgen" || rc=1
else
  echo "SKIP: $PY has no aiohttp/Pillow (set PY=...)"; rc=1
fi

step "5. BUG_MODE=1 → exactly R1 · R2 · G6 wrong at the boundary"
BUG_MODE=1 docker compose up -d web >/dev/null 2>&1 && wait_health && \
  python3 scripts/smoke.py --only bugmode --json "$OUT/bugmode.json" || rc=1
step "5b. restore BUG_MODE=0"
docker compose up -d web >/dev/null 2>&1 && wait_health && python3 scripts/smoke.py --only health,rules >/dev/null || rc=1
echo "web BUG_MODE=$(docker compose exec -T web printenv BUG_MODE)"

[ "${DOWN:-0}" = 1 ] && docker compose down -v >/dev/null 2>&1
step "RESULT: $([ $rc = 0 ] && echo ALL PASS || echo SOME FAILED)"
exit $rc
