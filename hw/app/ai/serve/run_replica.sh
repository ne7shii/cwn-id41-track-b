#!/usr/bin/env bash
# stdout is the process group ID. Stop the entire replica with kill -TERM -- "-$pgid".
set -euo pipefail
set +m  # Keep the background child from becoming group leader before setsid.
if [[ $# != 3 || ! $1 =~ ^[01]$ || ! $2 =~ ^[1-9][0-9]{0,4}$ || $2 -gt 65535 || ! $3 =~ ^[1-9][0-9]*$ ]]; then
    echo "Usage: $0 <gpu:0|1> <port> <max_num_seqs>" >&2
    exit 2
fi
gpu=$1 port=$2 seqs=$3
adapter=${ADAPTER_DIR:-/root/hw/adapter}
dir=${SERVING_DIR:-/root/hw/results/serving}
command -v setsid >/dev/null
command -v vllm >/dev/null || { echo "Install ai/requirements-serve.txt first" >&2; exit 1; }
[[ -r $adapter/adapter_config.json ]] || { echo "Missing adapter in $adapter" >&2; exit 1; }
mkdir -p "$dir"
pidfile="$dir/vllm_$port.pid"
if [[ -s $pidfile ]]; then
    old=$(cat "$pidfile")
    if [[ $old =~ ^[1-9][0-9]*$ ]] && kill -0 -- "-$old" 2>/dev/null; then
        echo "Replica group $old still running on port $port" >&2
        exit 1
    fi
fi
CUDA_VISIBLE_DEVICES=$gpu setsid vllm serve Qwen/Qwen3-VL-2B-Instruct \
    --host 127.0.0.1 --port "$port" --served-model-name base \
    --enable-lora --lora-modules "trained=$adapter" --max-lora-rank 16 \
    --max-num-seqs "$seqs" --gpu-memory-utilization 0.90 --max-model-len 4096 \
    </dev/null >>"$dir/vllm_$port.log" 2>&1 &
pgid=$!
for ((i=0; i<100; i++)); do
    if kill -0 -- "-$pgid" 2>/dev/null; then
        echo "$pgid" >"$pidfile"
        echo "$pgid"
        exit 0
    fi
    kill -0 "$pgid" 2>/dev/null || break
    sleep 0.02
done
echo "Replica failed to start. Check $dir/vllm_$port.log" >&2
exit 1
