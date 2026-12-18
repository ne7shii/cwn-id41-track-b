#!/usr/bin/env bash
# Probe the local replica directly before routing traffic to it.
set -euo pipefail
port=${1:-8001}
timeout=${2:-900}
if [[ $# -gt 2 || ! $port =~ ^[1-9][0-9]{0,4}$ || $port -gt 65535 || ! $timeout =~ ^[1-9][0-9]*$ ]]; then
    echo "Usage: $0 [port] [timeout_seconds]" >&2
    exit 2
fi
url="http://127.0.0.1:$port"
deadline=$((SECONDS + timeout))
while (( SECONDS < deadline )); do
    if curl -fs --max-time 3 "$url/health" >/dev/null &&
       curl -fs --max-time 3 "$url/v1/models" | python3 -c '
import json, sys
models = {row["id"] for row in json.load(sys.stdin)["data"]}
sys.exit(not {"base", "trained"} <= models)
'; then
        echo "Ready on $port (base + trained)"
        exit 0
    fi
    sleep 1
done
echo "Timed out waiting for $port. Check ${SERVING_DIR:-/root/hw/results/serving}/vllm_$port.log" >&2
exit 1
