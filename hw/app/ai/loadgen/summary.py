#!/usr/bin/env python3
"""summary.json from loadgen_raw.jsonl with the definitions hw_checker uses (README-hw "การวัด Serving").

  python3 ai/loadgen/summary.py \\
      --raw /root/hw/results/serving/loadgen_raw.jsonl \\
      --timeline /root/hw/results/serving/failover_timeline.json \\
      --out /root/hw/results/serving/summary.json

Per level (config c1/c2/c3, users n, run):
* counted requests = t_start in [level_start + 10 s, level_start + 70 s) — ends may be later;
* error = HTTP ≠ 200 · timeout · stream broken before [DONE] · completion_tokens < 2
  (plus any row whose `error` field is set);
* ttft_ms = t_first − t_start · speed_tps = (completion_tokens − 1) ÷ max(t_end − t_first, 0.001) s,
  both from the millisecond ISO strings of the row;
* percentiles = nearest rank on counted successful rows: xs[ceil(q·len) − 1] (p95 ttft, p5 speed);
* throughput_rps = successes ÷ 60 · tokens_per_s = Σ completion_tokens of successes ÷ 60;
* pass = ttft p95 ≤ 3000 ms and speed p5 ≥ 15.0 tok/s and error rate < 1 %;
* capacity = largest n whose run-1 level passed (0 if none); every run is listed, run 1 decides.
Failover: errors / stream_broken by t_start bucket [0,30) · [30,40) · [40,90) s from t0; requests that
started before the stop but had not finished at stop_utc are moved to [30,40). pass = no error in [40,90).

Standard library only.
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import sys
from fractions import Fraction
from pathlib import Path
from typing import Iterable

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "eval"))
from hwclient import DEFAULT_SERVING_DIR, parse_ms, tag_from_env  # noqa: E402

SLO = {"ttft_p95_ms": 3000, "speed_p5_tps": 15.0, "error_rate_pct": 1.0}  # problem §8
WARMUP_S = 10
MEASURE_S = 60
FAILOVER_S = 90
STOP_AT_S = 30
CONFIGS = ("c1", "c2", "c3")


# ---------------------------------------------------------------- rows

def read_raw(path: Path) -> list[dict]:
    opener = gzip.open if str(path).endswith(".gz") else open
    rows = []
    with opener(path, "rt", encoding="utf-8") as f:
        for no, line in enumerate(f, 1):
            if line.strip():
                try:
                    rows.append(json.loads(line))
                except ValueError as e:
                    raise SystemExit(f"{path}:{no}: bad JSON ({e})") from None
    return rows


def is_error(r: dict) -> bool:
    ct = r.get("completion_tokens")
    return (
        r.get("error") is not None
        or r.get("status") != 200
        or bool(r.get("stream_broken"))
        or not isinstance(ct, int) or isinstance(ct, bool) or ct < 2
        or r.get("t_first") is None or r.get("t_end") is None
    )


def ttft_ms(r: dict) -> int:
    return parse_ms(r["t_first"]) - parse_ms(r["t_start"])


def speed_tps(r: dict) -> float:
    dt = (parse_ms(r["t_end"]) - parse_ms(r["t_first"])) / 1000
    return (r["completion_tokens"] - 1) / max(dt, 0.001)


def nearest_rank(xs: Iterable[float], q: float):
    """xs sorted ascending → xs[ceil(q × len) − 1] (literal README formula) · empty → None."""
    xs = sorted(xs)
    if not xs:
        return None
    k = max(1, min(len(xs), math.ceil(q * len(xs))))
    return xs[k - 1]


# ---------------------------------------------------------------- one level

def counted(rows: Iterable[dict], level_start_ms: int, warmup_s: float = WARMUP_S,
            measure_s: float = MEASURE_S) -> list[dict]:
    lo = level_start_ms + round(warmup_s * 1000)
    hi = lo + round(measure_s * 1000)
    return [r for r in rows if lo <= parse_ms(r["t_start"]) < hi]


def level_stats(rows: list[dict], slo: dict = SLO, warmup_s: float = WARMUP_S,
                measure_s: float = MEASURE_S) -> dict:
    """rows = every row of one (config, n, run) · returns one entry of summary[config]["levels"]."""
    first = rows[0]
    starts = {r["level_start"] for r in rows}
    if len(starts) != 1:
        raise ValueError(f"{first.get('config')} n={first.get('n')} run={first.get('run')}: "
                         f"{len(starts)} different level_start values")
    level_start = parse_ms(first["level_start"])
    cnt = counted(rows, level_start, warmup_s, measure_s)
    ok = [r for r in cnt if not is_error(r)]
    errors = len(cnt) - len(ok)
    ttft95 = nearest_rank((ttft_ms(r) for r in ok), 0.95)
    speed5 = nearest_rank((speed_tps(r) for r in ok), 0.05)
    tokens = sum(r["completion_tokens"] for r in ok)
    err_frac = Fraction(errors * 100, len(cnt)) if cnt else None
    passed = bool(
        ok and err_frac is not None
        and err_frac < Fraction(str(slo["error_rate_pct"]))
        and ttft95 <= slo["ttft_p95_ms"]
        and speed5 >= slo["speed_p5_tps"]
    )
    return {
        "n": first["n"],
        "run": first.get("run", 1),
        "requests": len(cnt),
        "errors": errors,
        "error_rate_pct": round(float(err_frac), 4) if err_frac is not None else None,
        "throughput_rps": round(len(ok) / measure_s, 4),
        "ttft_p95_ms": ttft95,
        "speed_p5_tps": round(speed5, 4) if speed5 is not None else None,
        "tokens_per_s": round(tokens / measure_s, 4),
        "pass": passed,
        "level_start": first["level_start"],
        "sent_total": len(rows),
    }


def config_summary(rows: list[dict], config: str, slo: dict = SLO, warmup_s: float = WARMUP_S,
                   measure_s: float = MEASURE_S) -> dict:
    groups: dict[tuple[int, int], list[dict]] = {}
    for r in rows:
        if r.get("config") == config:
            groups.setdefault((r["n"], r.get("run", 1)), []).append(r)
    levels = [level_stats(groups[k], slo, warmup_s, measure_s) for k in sorted(groups)]
    passing = [lv["n"] for lv in levels if lv["run"] == 1 and lv["pass"]]
    return {"capacity": max(passing) if passing else 0, "levels": levels}


# ---------------------------------------------------------------- failover

def failover_stats(rows: list[dict], timeline: dict | None, run: int | None = None) -> dict | None:
    timeline = timeline or {}
    if run is None:
        run = int(timeline.get("run", 1))
    fo = [r for r in rows if r.get("config") == "failover" and r.get("run", 1) == run]
    if not fo:
        return None
    t0 = parse_ms(timeline.get("t0_utc")) if timeline.get("t0_utc") else min(parse_ms(r["level_start"]) for r in fo)
    stop = parse_ms(timeline.get("stop_utc")) if timeline.get("stop_utc") else t0 + STOP_AT_S * 1000
    buckets = {"0_30": [], "30_40": [], "40_90": []}
    for r in fo:
        rel = parse_ms(r["t_start"]) - t0
        if rel < 0 or rel >= FAILOVER_S * 1000:
            continue
        end = parse_ms(r.get("t_end"))
        if rel < 30_000:
            key = "30_40" if (end is None or end > stop) else "0_30"
        elif rel < 40_000:
            key = "30_40"
        else:
            key = "40_90"
        buckets[key].append(r)
    out = {"n_users": timeline.get("n_users", fo[0]["n"]), "run": run}
    for k, b in buckets.items():
        out[f"errors_{k}"] = sum(1 for r in b if is_error(r))
    for k, b in buckets.items():
        out[f"stream_broken_{k}"] = sum(1 for r in b if r.get("stream_broken"))
    for k, b in buckets.items():
        out[f"requests_{k}"] = len(b)
    out["pass"] = out["errors_40_90"] == 0
    out["t0_utc"] = timeline.get("t0_utc") or fo[0]["level_start"]
    out["stop_utc"] = timeline.get("stop_utc")
    return out


# ---------------------------------------------------------------- whole file

def build_summary(rows: list[dict], timeline: dict | None, tag: str, slo: dict = SLO,
                  warmup_s: float = WARMUP_S, measure_s: float = MEASURE_S) -> dict:
    out = {"tag": tag, "slo": dict(slo)}
    for c in CONFIGS:
        out[c] = config_summary(rows, c, slo, warmup_s, measure_s)
    fo = failover_stats(rows, timeline)
    if fo is not None:
        out["failover"] = fo
    return out


def format_level(config: str, lv: dict) -> str:
    def f(v, spec):
        return "—" if v is None else format(v, spec)
    return (f"{config:<3} n={lv['n']:<4} run={lv['run']} req={lv['requests']:<6} "
            f"err={f(lv['error_rate_pct'], '.2f')}% ttft_p95={f(lv['ttft_p95_ms'], 'd')}ms "
            f"speed_p5={f(lv['speed_p5_tps'], '.2f')}tok/s rps={lv['throughput_rps']:.2f} "
            f"tok/s={lv['tokens_per_s']:.1f} {'PASS' if lv['pass'] else 'FAIL'}")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--raw", default=str(DEFAULT_SERVING_DIR / "loadgen_raw.jsonl"))
    ap.add_argument("--timeline", default=str(DEFAULT_SERVING_DIR / "failover_timeline.json"))
    ap.add_argument("--out", default=str(DEFAULT_SERVING_DIR / "summary.json"))
    ap.add_argument("--tag")
    ap.add_argument("--slo-ttft-ms", type=int, default=SLO["ttft_p95_ms"])
    ap.add_argument("--slo-speed-tps", type=float, default=SLO["speed_p5_tps"])
    ap.add_argument("--slo-error-pct", type=float, default=SLO["error_rate_pct"])
    ap.add_argument("--warmup", type=float, default=WARMUP_S, help="tests only (protocol: 10)")
    ap.add_argument("--measure", type=float, default=MEASURE_S, help="tests only (protocol: 60)")
    args = ap.parse_args(argv)

    slo = {"ttft_p95_ms": args.slo_ttft_ms, "speed_p5_tps": args.slo_speed_tps,
           "error_rate_pct": args.slo_error_pct}
    rows = read_raw(Path(args.raw))
    tl_path = Path(args.timeline)
    timeline = json.loads(tl_path.read_text(encoding="utf-8")) if tl_path.is_file() else None
    summary = build_summary(rows, timeline, tag_from_env(args.tag), slo, args.warmup, args.measure)

    for c in CONFIGS:
        for lv in summary[c]["levels"]:
            print(format_level(c, lv), file=sys.stderr)
        print(f"{c} capacity = {summary[c]['capacity']}", file=sys.stderr)
    if "failover" in summary:
        print("failover " + json.dumps(summary["failover"]), file=sys.stderr)
    text = json.dumps(summary, ensure_ascii=False, indent=2)
    if args.out == "-":
        print(text)
    else:
        Path(args.out).parent.mkdir(parents=True, exist_ok=True)
        Path(args.out).write_text(text + "\n", encoding="utf-8")
        print(f"wrote {args.out}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
