## 2026-12-18 B10 progress
- read README-hw (serving, predictions schema, result files), problem §2-§8, DESIGN §5, answer.py, run_replica.sh, nginx/mock-ai
- plan: ai/eval/hwclient.py (shared: prompt/ORDER/image/iso/body) · ai/eval/eval.py (run/prepare-val/score) · ai/loadgen/{loadgen,summary,failover}.py + tests · ai/requirements-eval.txt
- next: write code, then test with docker compose nginx + mock-ai-0/1 (temp files in .tmp-B10)
- DONE: ai/eval/{hwclient,eval,test_eval}.py · ai/loadgen/{loadgen,summary,failover,test_summary}.py + README.md · ai/requirements-eval.txt
- tested: unit (17 + 12) · eval hidden/val vs nginx+mock (score 80/80/80/40 = §6 example) · loadgen 1..512 (0 err) · stop rule · run numbering · failover docker-kill + killpg of slow-stream upstream (stream_broken 4 in [30,40), 0 in [40,90)) · cleanup done
