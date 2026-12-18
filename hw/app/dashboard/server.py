"""Read-only InvoiceFlow dashboard on the GPU host."""
import argparse
import csv
import json
import math
import os
import re
import subprocess
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HW = Path(os.getenv("HW_DIR", Path.home() / "hw")).expanduser()
RESULTS = HW / "results"
TAG = "hw-41b-ra2vua"
PHASES = {"setup", "train", "eval", "serve", "load", "failover", "teardown"}
HTML = Path(__file__).with_name("index.html").read_bytes()


def read(path):
    try:
        return path.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return ""


def command(*args):
    try:
        return subprocess.check_output(args, text=True, stderr=subprocess.DEVNULL, timeout=2).strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def gpu_stats():
    data = [None, None]
    rows = command("nvidia-smi", "--query-gpu=index,utilization.gpu,memory.used,memory.total",
                   "--format=csv,noheader,nounits")
    for row in rows.splitlines():
        try:
            index, util, used, total = map(int, row.split(","))
            if index in (0, 1) and 0 <= util <= 100 and 0 <= used <= total and total:
                data[index] = [util, used, total]
        except ValueError:
            continue
    return data


def curve(kind):
    points = []
    raw = read(RESULTS / "train" / f"{kind}-log.csv")
    for row in csv.DictReader(raw.splitlines()):
        try:
            point = [int(row["step"]), float(row[kind + "_loss"])]
            if kind == "val":
                point.append(float(row["val_metric"]))
            if all(math.isfinite(x) for x in point):
                points.append(point)
        except (ValueError, KeyError, TypeError, OverflowError):
            continue
    return points


def progress(name):
    count = errors = a = b = 0
    for line in read(RESULTS / "quality" / name).splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if not isinstance(row, dict):
            continue
        count += 1
        errors += bool(row.get("error"))
        upstream = str(row.get("x_upstream")).strip()
        a += upstream.endswith(":8001")
        b += upstream.endswith(":8002")
    return [count, errors, a, b]


def snapshot(rate, start):
    phase = read(HW / "PHASE")
    nonce = os.getenv("HW_NONCE") or os.getenv("NONCE", "")
    sha = command("git", "-C", str(Path.home() / "evidence"), "rev-parse", "--short", "HEAD")
    manifest = Path(os.getenv("HIDDEN_DIR", HW / "hidden_eval")) / "manifest.csv"
    total = sum(1 for row in csv.DictReader(read(manifest).splitlines()) if row.get("id"))
    gpus = gpu_stats()
    now = time.time()
    seconds = max(0, int(now - start)) if start else None
    return dict(tag=TAG, phase=phase if phase in PHASES else "unknown",
                nonce=nonce if re.fullmatch("ra2vua[a-z0-9]{6}", nonce) else None,
                sha=sha if re.fullmatch("[a-f0-9]{7,40}", sha) else None,
                utc=datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
                gpus=gpus, train=curve("train"), val=curve("val"), total=total,
                baseline=progress("baseline_predictions.jsonl"), trained=progress("predictions.jsonl"),
                rate=rate, uptime=seconds,
                cost=rate * seconds / 3600 if rate is not None and seconds is not None else None)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            content, mime = HTML, "text/html"
        elif self.path == "/metrics":
            content = json.dumps(snapshot(self.server.rate, self.server.start)).encode()
            mime = "application/json"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hourly", type=float, default=os.getenv("RENT_USD_PER_HOUR"))
    parser.add_argument("--start", type=float, default=os.getenv("RENT_START_EPOCH"),
                        help="Rental start in Unix seconds")
    args = parser.parse_args()
    if any(x is not None and (not math.isfinite(x) or x < 0) for x in (args.hourly, args.start)):
        parser.error("Expected non-negative finite rental rate and start")
    with ThreadingHTTPServer(("127.0.0.1", 7860), Handler) as server:
        server.rate, server.start = args.hourly, args.start
        server.serve_forever()
