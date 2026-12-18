# ai/eval + ai/loadgen · runbook (B10)

Everything runs **on the rented machine** against NGINX `http://127.0.0.1:8080`. Install with
`pip install -r ai/requirements-eval.txt` (aiohttp and Pillow already come with vLLM).

```bash
export AI_API_KEY=<key in /etc/nginx/hw_key.conf>  HW_NONCE=<12-char nonce of this problem>
export SERVING_DIR=/root/hw/results/serving   # default
```

| Step | Command | Writes |
|---|---|---|
| M3 | `python3 ai/eval/eval.py prepare-val` then `python3 ai/eval/eval.py run --set val` | `results/train/val_predictions.jsonl` (baseline + trained rows, with `truth`) |
| M3/M4 score | `python3 ai/eval/eval.py score /root/hw/results/train/val_predictions.jsonl` | acc_invoice_no · acc_invoice_date · acc_gross · acc_all + delta |
| C2 | `python3 ai/eval/eval.py run --set hidden --inputs /root/hw/hidden_eval` | `results/quality/baseline_predictions.jsonl` · `predictions.jsonl` |
| C3 c1 | NGINX on `nginx_c1.conf`, replica 8001 `--max-num-seqs 1` → `python3 ai/loadgen/loadgen.py --config c1` | rows appended to `loadgen_raw.jsonl` |
| C3 c2 | NGINX on `nginx_c2.conf`, replica 8001 `--max-num-seqs 256` → `… --config c2` | 〃 |
| C3 c3 | NGINX on `nginx_gpu.conf` (8001 + 8002) → `… --config c3` | 〃 |
| C4 | `python3 ai/loadgen/failover.py` (N_f from c3 capacity; kills PGID in `vllm_8002.pid` at 30 s) | rows `config=failover` · `failover_timeline.json` |
| C5 | `python3 ai/loadgen/summary.py` | `summary.json` |

Rules built in (README-hw "การวัด Serving"): ORDER from the nonce · user u, request j → `ORDER[(u+j) % len]` ·
closed loop, think time 0 · 10 s warm-up + 60 s per level · stop after 2 consecutive SLO misses ·
`t_first` = first chunk with non-empty `delta.content` · `completion_tokens` from the usage chunk ·
`stream_broken` = 200 stream closed before `[DONE]` · 60 s timeout to the last chunk (`status` 0).

Notes
- hw_checker uses **run 1** of each (config, n). Do smoke tests with `--out /tmp/x.jsonl`, never on the real file.
  Re-running a level appends it as run 2, 3, …; failover.py refuses a second failover run without `--force`.
- eval.py never retries and refuses to overwrite an existing predictions file without `--force`.
- Mock mode (docker compose): same commands with `--stop-cmd 'docker kill <mock-ai-1 container>'
  --stopped-upstream mock-ai-1:8002` for failover; the mock answers from `X-Item-Filename` (sent automatically).
- Tests: `python3 -m unittest discover -s ai/loadgen -p 'test_*.py'` and `… -s ai/eval …`
  (stream tests need aiohttp; they start a local server).
