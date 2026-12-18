#!/usr/bin/env python3
"""Failover test on configuration c3 (README-hw "Failover", DESIGN §5.6).

* N_f = max(1, ⌊capacity of c3 × 0.5⌋) — read from loadgen_raw.jsonl (run 1) unless --n is given;
* 90 s closed-loop streaming, no warm-up, second 0 = start; rows are appended to loadgen_raw.jsonl
  with config "failover" (same request/timing/error rules as loadgen.py);
* at second 30 the whole process group of the GPU 1 replica (port 8002, incl. VLLM::EngineCore) is
  killed: PGID from $SERVING_DIR/vllm_8002.pid written by ai/serve/run_replica.sh (or --stop-cmd for
  mock mode). It is not restarted before second 90 (--restart / --restart-cmd run after the test);
* writes failover_timeline.json (tag · t0_utc · stop_utc · restart_utc · stopped_upstreams · n_users)
  and prints the errors / stream_broken per window [0,30) · [30,40) · [40,90). pass = 0 errors in [40,90).

  python3 ai/loadgen/failover.py --nonce $HW_NONCE                      # GPU (kills PGID of 8002)
  python3 ai/loadgen/failover.py --nonce $HW_NONCE --restart            # … then run_replica.sh 1 8002 256
  python3 ai/loadgen/failover.py --nonce X --n 4 --stop-cmd 'docker kill app-mock-ai-1-1' \\
      --stopped-upstream mock-ai-1:8002                                 # mock mode
"""
from __future__ import annotations

import argparse
import asyncio
import calendar
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "eval"))
sys.path.insert(0, str(HERE))
import hwclient as hc  # noqa: E402
import loadgen as lg  # noqa: E402
import summary as sm  # noqa: E402

DEFAULT_PIDFILE = hc.DEFAULT_SERVING_DIR / "vllm_8002.pid"
RUN_REPLICA = hc.AI_DIR / "serve" / "run_replica.sh"


def gpu_mem_mb(index: int) -> int | None:
    if not shutil.which("nvidia-smi"):
        return None
    try:
        out = subprocess.run(["nvidia-smi", "-i", str(index), "--query-gpu=memory.used",
                              "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5)
        return int(out.stdout.strip().splitlines()[0])
    except (subprocess.SubprocessError, ValueError, IndexError, OSError):
        return None


def read_pgid(pidfile: Path) -> int:
    try:
        pgid = int(pidfile.read_text().strip())
    except (OSError, ValueError):
        raise SystemExit(f"cannot read a PGID from {pidfile} (start GPU 1 with ai/serve/run_replica.sh 1 8002 …)")
    if pgid <= 1 or pgid == os.getpgrp():
        raise SystemExit(f"refusing to kill PGID {pgid}")
    try:
        os.killpg(pgid, 0)
    except ProcessLookupError:
        raise SystemExit(f"process group {pgid} from {pidfile} is not running")
    return pgid


def group_alive(pgid: int) -> bool:
    try:
        os.killpg(pgid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


_NGINX_TS = re.compile(r"^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) \[(\w+)\]")


def first_nginx_error_after(path: Path, upstream: str, since: float, window_s: float = 15.0) -> dict | None:
    """First error_log line naming the stopped upstream within window_s after `since` (nginx local time)."""
    if not path.is_file():
        return None
    port = upstream.rsplit(":", 1)[-1]
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            m = _NGINX_TS.match(line)
            if not m or (upstream not in line and f":{port}" not in line):
                continue
            tt = datetime.strptime(m.group(1), "%Y/%m/%d %H:%M:%S").timetuple()
            # nginx writes local time of its host; accept UTC too (nginx in a UTC container)
            for ts in (time.mktime(tt), calendar.timegm(tt)):
                if since - 1 <= ts <= since + window_s:
                    return {"utc": hc.iso_ms(ts), "after_stop_s": round(ts - since, 1), "line": line.strip()[:300]}
    return None


async def main_async(args) -> int:
    tag, order, bodies, filenames, _ = lg.prepare(args)
    out = Path(args.out)
    timeline_path = Path(args.timeline)
    rows_before = sm.read_raw(out) if out.is_file() else []

    if args.n:
        n_users = args.n
    else:
        c3 = sm.config_summary(rows_before, "c3")
        if not c3["levels"]:
            raise SystemExit(f"no c3 rows in {out}: run loadgen.py --config c3 first or pass --n")
        n_users = max(1, c3["capacity"] // 2)
        hc.log(f"[failover] c3 capacity = {c3['capacity']} → N_f = {n_users}")
    run = 1 + max((int(r.get("run", 1)) for r in rows_before if r.get("config") == "failover"), default=0)
    if run > 1 and not args.force:
        raise SystemExit(f"{out} already has failover rows (hw_checker uses run 1) — pass --force to add run {run}")
    if timeline_path.exists() and not args.force:
        raise SystemExit(f"{timeline_path} exists — pass --force to overwrite")

    pgid = None
    if not args.stop_cmd:
        pgid = read_pgid(Path(args.pidfile))
        hc.log(f"[failover] will kill process group {pgid} ({args.pidfile}) with SIG{args.signal} at t={args.stop_at:g}s")
    else:
        hc.log(f"[failover] will run stop command at t={args.stop_at:g}s: {args.stop_cmd}")
    await lg.preflight(args.base_url, args.api_key, hc.MODEL_NAMES[args.model])

    runner = lg.Runner(base_url=args.base_url, api_key=args.api_key, tag=tag, model_label=args.model,
                       config="failover", order=order, bodies=bodies, filenames=filenames,
                       out_path=out, timeout_s=args.timeout, progress_s=5.0)
    info: dict = {"stop_utc": None, "stop_method": None, "stop_rc": None, "group_gone_utc": None,
                  "gpu1_mem_mb": []}
    mem_before = gpu_mem_mb(args.gpu_index)

    async def stopper(t0: float):
        await asyncio.sleep(max(0.0, t0 + args.stop_at - time.time()))
        t_stop = time.time()
        info["stop_ts"] = t_stop
        info["stop_utc"] = hc.iso_ms(t_stop)
        if args.stop_cmd:
            info["stop_method"] = f"cmd: {args.stop_cmd}"
            proc = await asyncio.create_subprocess_shell(args.stop_cmd)
            info["stop_rc"] = await proc.wait()
        else:
            sig = getattr(signal, f"SIG{args.signal}")
            info["stop_method"] = f"killpg {pgid} SIG{args.signal}"
            try:
                os.killpg(pgid, sig)
                info["stop_rc"] = 0
            except ProcessLookupError:
                info["stop_rc"] = "already gone"
        hc.log(f"[failover] t={t_stop - t0:.2f}s stopped GPU 1 upstream ({info['stop_method']}) rc={info['stop_rc']}")
        # evidence: the group disappears and GPU 1 memory drops (heartbeat must show it within 15 s)
        while time.time() < t_stop + 15:
            if pgid is not None and info["group_gone_utc"] is None and not group_alive(pgid):
                info["group_gone_utc"] = hc.iso_ms(time.time())
            mem = await asyncio.to_thread(gpu_mem_mb, args.gpu_index)
            if mem is not None:
                info["gpu1_mem_mb"].append({"t_s": round(time.time() - t0, 1), "mb": mem})
            await asyncio.sleep(1.0)

    t0 = time.time()
    hc.log(f"[failover] start t0={hc.iso_ms(t0)} n_users={n_users} duration={args.duration:g}s run={run}")
    rows = await runner.run_level(n_users, run, args.duration, label="failover", t0=t0, side_task=stopper)
    t_after = time.time()

    restart_utc = None
    restart_cmd = args.restart_cmd or (f"bash {RUN_REPLICA} 1 8002 {args.restart_seqs}" if args.restart else None)
    if restart_cmd:
        wait = t0 + args.duration - time.time()
        if wait > 0:
            await asyncio.sleep(wait)
        restart_utc = hc.iso_ms(time.time())
        proc = await asyncio.create_subprocess_shell(restart_cmd)
        rc = await proc.wait()
        hc.log(f"[failover] restart ({restart_cmd}) rc={rc} at {restart_utc}")

    timeline = {
        "tag": tag,
        "t0_utc": hc.iso_ms(t0),
        "stop_utc": info["stop_utc"],
        "restart_utc": restart_utc,
        "stopped_upstreams": [args.stopped_upstream],
        "n_users": n_users,
        "run": run,
        "config": "failover",
        "duration_s": args.duration,
        "stop_at_s": args.stop_at,
        "stop_method": info["stop_method"],
        "stop_rc": info["stop_rc"],
        "group_gone_utc": info["group_gone_utc"],
        "gpu1_mem_before_mb": mem_before,
        "gpu1_mem_mb": info["gpu1_mem_mb"],
        "end_utc": hc.iso_ms(t_after),
        "requests": len(rows),
    }
    if info.get("stop_ts") is not None:
        hit = first_nginx_error_after(Path(args.nginx_error_log), args.stopped_upstream, info["stop_ts"])
        timeline["nginx_error_first"] = hit
        if hit is None:
            hc.log(f"[failover] WARNING no line for {args.stopped_upstream} in {args.nginx_error_log} "
                   f"within 15 s of the stop (check the log path)")
    timeline_path.parent.mkdir(parents=True, exist_ok=True)
    timeline_path.write_text(json.dumps(timeline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    hc.log(f"[failover] wrote {timeline_path}")

    stats = sm.failover_stats(rows, timeline, run)
    print(json.dumps(stats, ensure_ascii=False))
    hc.log(f"[failover] {'PASS' if stats and stats['pass'] else 'FAIL'}: errors [0,30)={stats['errors_0_30']} "
           f"[30,40)={stats['errors_30_40']} [40,90)={stats['errors_40_90']} · stream_broken "
           f"{stats['stream_broken_0_30']}/{stats['stream_broken_30_40']}/{stats['stream_broken_40_90']}")
    return 0 if stats and stats["pass"] else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    lg.add_common_args(ap)
    ap.add_argument("--n", type=int, help="users (default max(1, capacity(c3) // 2) from --out)")
    ap.add_argument("--duration", type=float, default=sm.FAILOVER_S, help="protocol: 90")
    ap.add_argument("--stop-at", type=float, default=sm.STOP_AT_S, help="protocol: 30")
    ap.add_argument("--pidfile", default=str(DEFAULT_PIDFILE))
    ap.add_argument("--signal", default="KILL", choices=["KILL", "TERM"])
    ap.add_argument("--stop-cmd", help="shell command instead of killpg (mock mode)")
    ap.add_argument("--stopped-upstream", default="127.0.0.1:8002")
    ap.add_argument("--restart", action="store_true", help="after 90 s: bash ai/serve/run_replica.sh 1 8002 <seqs>")
    ap.add_argument("--restart-seqs", type=int, default=256)
    ap.add_argument("--restart-cmd", help="custom restart command run after 90 s")
    ap.add_argument("--timeline", default=str(hc.DEFAULT_SERVING_DIR / "failover_timeline.json"))
    ap.add_argument("--nginx-error-log", default=str(hc.DEFAULT_SERVING_DIR / "nginx_error.log"))
    ap.add_argument("--gpu-index", type=int, default=1)
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args(argv)
    if (args.duration, args.stop_at) != (sm.FAILOVER_S, sm.STOP_AT_S):
        hc.log(f"WARNING: non-protocol timing (duration={args.duration} stop_at={args.stop_at})")
    return lg.run_async(main_async(args))


if __name__ == "__main__":
    sys.exit(main())
