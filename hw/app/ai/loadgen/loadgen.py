#!/usr/bin/env python3
"""Serving load test for InvoiceFlow track B (README-hw "การวัด Serving", problem §8).

Closed loop, think time 0, streaming through NGINX at http://127.0.0.1:8080 only:
* levels N = 1, 2, 4, 8, 16, 32, 64, 128, 256, 512 in order, each = 10 s warm-up + 60 s measured
  (no new request after 70 s; the level ends when the last in-flight request ends);
* stop after 2 consecutive levels that miss the SLO (p95 ttft ≤ 3000 ms · p5 speed ≥ 15 tok/s ·
  error rate < 1 %) or after the last level;
* user u sends its j-th request (j from 0 in every level) with item ORDER[(u + j) % len(ORDER)];
* body = the real system prompt + the hidden-set image resized to image_size (ai/common/prompt.json),
  model "trained", temperature 0, max_tokens 256, "stream": true,
  "stream_options": {"include_usage": true};
* t_first = first chunk whose delta.content is non-empty (the opening chunk with content "" is skipped);
  completion_tokens = usage of the final chunk; 60 s timeout counted to the last chunk;
* error = HTTP ≠ 200 · timeout · stream_broken (a started stream closed before [DONE]) ·
  completion_tokens < 2. Every request is appended to loadgen_raw.jsonl, warm-up and errors included.

  python3 ai/loadgen/loadgen.py --config c1 --nonce $HW_NONCE      # NGINX on nginx_c1.conf
  python3 ai/loadgen/loadgen.py --config c2 --nonce $HW_NONCE      # NGINX on nginx_c2.conf
  python3 ai/loadgen/loadgen.py --config c3 --nonce $HW_NONCE      # NGINX on nginx_gpu.conf (2 replicas)
  python3 ai/loadgen/summary.py                                   # → summary.json

Rows go to $SERVING_DIR/loadgen_raw.jsonl (default /root/hw/results/serving). Re-running a level of
the same config is recorded as run 2, 3, … and hw_checker uses run 1 — smoke tests belong in another
--out file. Needs aiohttp + Pillow (ai/requirements-eval.txt; both come with vLLM); uses uvloop if present.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path
from typing import Callable

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "eval"))
sys.path.insert(0, str(HERE))
import hwclient as hc  # noqa: E402
import summary as sm  # noqa: E402

LEVELS = (1, 2, 4, 8, 16, 32, 64, 128, 256, 512)
FAIL_STREAK_STOP = 2


# ---------------------------------------------------------------- one streamed request

async def stream_once(session, url: str, body: bytes, headers: dict, timeout_s: float) -> dict:
    """POST one streamed chat completion and time it. Never raises for HTTP/network problems."""
    import aiohttp

    st = {"t_start": 0.0, "t_first": None, "t_end": None, "status": 0, "request_id": None,
          "x_upstream": None, "completion_tokens": None, "stream_broken": False, "error": None}
    started = False

    async def go():
        nonlocal started
        async with session.post(url, data=body, headers=headers) as resp:
            st["status"] = resp.status
            st["request_id"] = hc.header(resp.headers, "X-Request-Id")
            st["x_upstream"] = hc.header(resp.headers, "X-Upstream")
            if resp.status != 200:
                text = await resp.read()
                st["t_end"] = time.time()
                snippet = text[:200].decode("utf-8", "replace").replace("\n", " ")
                st["error"] = f"http_{resp.status}: {snippet}".rstrip(": ")
                return
            started = True
            done = False
            async for line in resp.content:
                if not line.startswith(b"data:"):
                    continue
                data = line[5:].strip()
                if data == b"[DONE]":
                    done = True
                    break
                # Parse JSON only while waiting for the first text, for the usage chunk and for
                # errors; skipping the rest keeps the client cheap at 512 users.
                if st["t_first"] is not None and b'"usage"' not in data and b'"error"' not in data:
                    continue
                now = time.time()
                try:
                    obj = json.loads(data)
                except ValueError:
                    continue
                if not isinstance(obj, dict):
                    continue
                if obj.get("error") and st["error"] is None:
                    err = obj["error"]
                    msg = err.get("message") if isinstance(err, dict) else err
                    st["error"] = f"stream_error: {str(msg)[:200]}"
                if st["t_first"] is None:
                    for ch in obj.get("choices") or ():
                        delta = ch.get("delta") if isinstance(ch, dict) else None
                        if isinstance(delta, dict) and isinstance(delta.get("content"), str) and delta["content"]:
                            st["t_first"] = now
                            break
                usage = obj.get("usage")
                if isinstance(usage, dict):
                    ct = usage.get("completion_tokens")
                    if isinstance(ct, int) and not isinstance(ct, bool):
                        st["completion_tokens"] = ct
            st["t_end"] = time.time()
            if not done:
                st["stream_broken"] = True
                st["error"] = "stream_broken: stream ended before [DONE]"

    st["t_start"] = time.time()
    try:
        await asyncio.wait_for(go(), timeout_s)
    except asyncio.TimeoutError:
        st["status"], st["t_end"] = 0, None
        st["stream_broken"] = False
        st["error"] = f"timeout: no [DONE] within {timeout_s:g} s"
    except (aiohttp.ClientError, OSError) as e:
        st["t_end"] = time.time()
        if started:
            st["stream_broken"] = True
            st["error"] = f"stream_broken: {type(e).__name__}: {e}"[:300]
        elif st["status"]:
            st["error"] = f"http_{st['status']}: read failed: {type(e).__name__}"
        else:
            st["status"] = 0
            st["error"] = f"connect: {type(e).__name__}: {e}"[:300]
    if st["error"] is None and (st["completion_tokens"] is None or st["completion_tokens"] < 2):
        st["error"] = f"completion_tokens<2: {st['completion_tokens']}"
    if st["error"] is None and st["t_first"] is None:
        st["error"] = "no_content: no chunk with text"
    return st


# ---------------------------------------------------------------- runner

class Runner:
    """Holds the encoded bodies and the output file; runs closed-loop levels."""

    def __init__(self, *, base_url: str, api_key: str, tag: str, model_label: str, config: str,
                 order: list[str], bodies: dict[str, bytes], filenames: dict[str, str],
                 out_path: Path, timeout_s: float = hc.REQUEST_TIMEOUT_S, progress_s: float = 5.0):
        self.url = base_url.rstrip("/") + "/v1/chat/completions"
        self.base_url = base_url
        self.api_key = api_key
        self.tag = tag
        self.model_label = model_label
        self.config = config
        self.order = order
        self.bodies = bodies
        self.filenames = filenames
        self.out_path = out_path
        self.timeout_s = timeout_s
        self.progress_s = progress_s
        self.headers = {i: hc.request_headers(api_key, filenames[i]) for i in order}

    async def run_level(self, n: int, run: int, issue_s: float, label: str = "",
                        t0: float | None = None,
                        side_task: Callable[[float], "asyncio.Future"] | None = None) -> list[dict]:
        """n users send until t0 + issue_s, then drain. Returns the rows written."""
        import aiohttp

        rows: list[dict] = []
        inflight = 0
        self.out_path.parent.mkdir(parents=True, exist_ok=True)
        f = open(self.out_path, "a", encoding="utf-8")
        conn = aiohttp.TCPConnector(limit=0, force_close=True)
        session = aiohttp.ClientSession(connector=conn, timeout=aiohttp.ClientTimeout(total=None),
                                        read_bufsize=1 << 20, auto_decompress=False)
        level_start = t0 if t0 is not None else time.time()
        level_iso = hc.iso_ms(level_start)
        deadline = level_start + issue_s
        L = len(self.order)

        async def user(u: int):
            nonlocal inflight
            j = 0
            while time.time() < deadline:
                item = self.order[(u + j) % L]
                inflight += 1
                st = await stream_once(session, self.url, self.bodies[item], self.headers[item], self.timeout_s)
                inflight -= 1
                rec = {
                    "tag": self.tag, "config": self.config, "n": n, "run": run,
                    "user": u, "item_id": item, "model": self.model_label,
                    "level_start": level_iso,
                    "t_start": hc.iso_ms(st["t_start"]),
                    "t_first": hc.iso_ms(st["t_first"]) if st["t_first"] is not None else None,
                    "t_end": hc.iso_ms(st["t_end"]) if st["t_end"] is not None else None,
                    "status": st["status"], "request_id": st["request_id"], "x_upstream": st["x_upstream"],
                    "completion_tokens": st["completion_tokens"], "stream_broken": st["stream_broken"],
                    "error": st["error"],
                }
                rows.append(rec)
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")
                j += 1

        async def ticker():
            while True:
                await asyncio.sleep(self.progress_s)
                f.flush()
                errs = sum(1 for r in rows if r["error"] is not None)
                hc.log(f"[{label or self.config} n={n} run={run}] t={time.time() - level_start:5.1f}s "
                       f"done={len(rows)} err={errs} inflight={inflight}")

        tick = asyncio.ensure_future(ticker())
        side = asyncio.ensure_future(side_task(level_start)) if side_task else None
        try:
            await asyncio.gather(*(user(u) for u in range(n)))
            if side is not None:
                await side
        finally:
            tick.cancel()
            if side is not None and not side.done():
                side.cancel()
            f.flush()
            f.close()
            await session.close()
        return rows


def next_run_numbers(path: Path, config: str) -> dict[int, int]:
    """n → next run number for this config, from the rows already in the output file."""
    seen: dict[int, int] = {}
    if path.is_file():
        with open(path, encoding="utf-8") as f:
            for line in f:
                if f'"{config}"' not in line:
                    continue
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if r.get("config") == config:
                    seen[r["n"]] = max(seen.get(r["n"], 0), int(r.get("run", 1)))
    return {n: k + 1 for n, k in seen.items()}


async def preflight(base_url: str, api_key: str, model: str) -> None:
    import aiohttp

    url = base_url.rstrip("/") + "/v1/models"
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as s:
            async with s.get(url, headers={"Authorization": f"Bearer {api_key}"}) as r:
                text = await r.text()
                if r.status != 200:
                    raise SystemExit(f"preflight {url} → HTTP {r.status}: {text[:200]}")
                names = {m.get("id") for m in json.loads(text).get("data", [])}
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
        raise SystemExit(f"preflight {url} failed: {type(e).__name__}: {e}") from None
    if model not in names:
        raise SystemExit(f"preflight: model {model!r} not served (have {sorted(names)})")


def prepare(args) -> tuple[str, list[str], dict[str, bytes], dict[str, str], dict]:
    """Shared setup for loadgen and failover → (tag, order, bodies, filenames, prompt)."""
    tag = hc.tag_from_env(args.tag)
    args.api_key = hc.api_key_from_env(args.api_key)
    nonce = hc.nonce_from_env(args.nonce, tag)
    if args.base_url.rstrip("/") != hc.DEFAULT_BASE_URL:
        hc.log(f"WARNING: base URL {args.base_url} is not {hc.DEFAULT_BASE_URL} (README-hw requires NGINX there)")
    prompt = hc.load_prompt(args.prompt)
    inputs_dir = Path(args.inputs or hc.DEFAULT_HIDDEN_DIR)
    manifest = hc.read_manifest(Path(args.manifest or inputs_dir / "manifest.csv"))
    inputs = hc.resolve_inputs(inputs_dir, manifest, verify=not args.no_verify)
    order = hc.order_of(nonce, [r["id"] for r in manifest])
    model = hc.MODEL_NAMES[args.model]
    hc.log(f"encoding {len(order)} images (image_size={prompt['image_size']}, max_tokens={prompt['max_tokens']}) …")
    bodies = hc.build_bodies(prompt, model, inputs, stream=True)
    filenames = {i: inputs[i].name for i in order}
    return tag, order, bodies, filenames, prompt


def add_common_args(ap: argparse.ArgumentParser) -> None:
    ap.add_argument("--nonce", help="12-char nonce (or $HW_NONCE)")
    ap.add_argument("--tag", help="default $STUDENT_TAG or hw-41b-ra2vua")
    ap.add_argument("--api-key", help="default $AI_API_KEY")
    ap.add_argument("--base-url", default=hc.DEFAULT_BASE_URL)
    ap.add_argument("--inputs", help="hidden_eval dir (default /root/hw/hidden_eval or $HIDDEN_DIR)")
    ap.add_argument("--manifest", help="default <inputs>/manifest.csv")
    ap.add_argument("--prompt", help="prompt.json (default ai/common/prompt.json or $PROMPT_PATH)")
    ap.add_argument("--model", choices=sorted(hc.MODEL_NAMES), default="trained")
    ap.add_argument("--out", default=str(hc.DEFAULT_SERVING_DIR / "loadgen_raw.jsonl"))
    ap.add_argument("--timeout", type=float, default=hc.REQUEST_TIMEOUT_S)
    ap.add_argument("--no-verify", action="store_true", help="skip sha256 check against the manifest")


def run_async(coro):
    try:
        import uvloop  # type: ignore
        runner = getattr(uvloop, "run", None)
    except ImportError:
        runner = None
    return (runner or asyncio.run)(coro)


async def main_async(args) -> int:
    tag, order, bodies, filenames, _ = prepare(args)
    out = Path(args.out)
    if out.suffix == ".gz":
        raise SystemExit("--out must be a plain .jsonl (compress after the run)")
    out.parent.mkdir(parents=True, exist_ok=True)
    await preflight(args.base_url, args.api_key, hc.MODEL_NAMES[args.model])
    levels = [int(x) for x in args.levels.split(",")] if args.levels else list(LEVELS)
    if (args.warmup, args.measure) != (sm.WARMUP_S, sm.MEASURE_S) or args.levels:
        hc.log(f"WARNING: non-protocol settings (levels={levels} warmup={args.warmup} measure={args.measure})")
    slo = {"ttft_p95_ms": args.slo_ttft_ms, "speed_p5_tps": args.slo_speed_tps,
           "error_rate_pct": args.slo_error_pct}
    runs = next_run_numbers(out, args.config)
    runner = Runner(base_url=args.base_url, api_key=args.api_key, tag=tag, model_label=args.model,
                    config=args.config, order=order, bodies=bodies, filenames=filenames,
                    out_path=out, timeout_s=args.timeout)
    hc.log(f"[{args.config}] levels={levels} → {out} · first ORDER ids {order[:3]}")
    streak = 0
    results = []
    for n in levels:
        run = runs.get(n, 1)
        if run > 1:
            hc.log(f"[{args.config}] NOTE n={n} already in {out}: recording run {run} (hw_checker uses run 1)")
        rows = await runner.run_level(n, run, args.warmup + args.measure)
        lv = sm.level_stats(rows, slo, args.warmup, args.measure)
        results.append(lv)
        hc.log(sm.format_level(args.config, lv))
        streak = 0 if lv["pass"] else streak + 1
        if streak >= FAIL_STREAK_STOP:
            hc.log(f"[{args.config}] stop: {FAIL_STREAK_STOP} consecutive levels missed the SLO")
            break
        if args.gap > 0:
            await asyncio.sleep(args.gap)
    cap = max([lv["n"] for lv in results if lv["pass"] and lv["run"] == 1], default=0)
    hc.log(f"[{args.config}] capacity (this invocation, run-1 levels) = {cap}")
    print(json.dumps({"config": args.config, "capacity": cap, "levels": results}, ensure_ascii=False))
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", choices=["c1", "c2", "c3"], required=True)
    add_common_args(ap)
    ap.add_argument("--levels", help="comma list (default 1,2,4,…,512 — protocol)")
    ap.add_argument("--warmup", type=float, default=sm.WARMUP_S, help="protocol: 10")
    ap.add_argument("--measure", type=float, default=sm.MEASURE_S, help="protocol: 60")
    ap.add_argument("--gap", type=float, default=0.0, help="pause between levels (s)")
    ap.add_argument("--slo-ttft-ms", type=int, default=sm.SLO["ttft_p95_ms"])
    ap.add_argument("--slo-speed-tps", type=float, default=sm.SLO["speed_p5_tps"])
    ap.add_argument("--slo-error-pct", type=float, default=sm.SLO["error_rate_pct"])
    args = ap.parse_args(argv)
    return run_async(main_async(args))


if __name__ == "__main__":
    sys.exit(main())
