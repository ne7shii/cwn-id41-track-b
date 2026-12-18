"""Shared helpers for ai/eval and ai/loadgen (B10).

Everything that must be identical between the quality run (eval.py), the serving run
(loadgen.py / failover.py) and the rest of the system lives here:

* prompt / image_size / max_tokens / temperature come from ai/common/prompt.json
  (override with PROMPT_PATH), the same file the web and the training script read;
* ORDER and SEED come from the nonce with the formulas in README-hw "ค่าที่ได้จาก nonce";
* the image is resized so that its long side = image_size (Lanczos, aspect kept) and
  re-encoded as JPEG quality 90 (DESIGN §5.2), then sent as a data URL;
* timestamps are UTC ISO 8601 with milliseconds ("2026-12-20T08:15:30.123Z") and every
  duration used for scoring is recomputed from those strings (integer milliseconds),
  exactly as hw_checker does.

Only the standard library is needed at import time; Pillow is imported lazily by
prepare_image().
"""
from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
AI_DIR = HERE.parent
APP_DIR = AI_DIR.parent
COMMON_DIR = AI_DIR / "common"

DEFAULT_TAG = "hw-41b-ra2vua"
DEFAULT_BASE_URL = "http://127.0.0.1:8080"
DEFAULT_HW_DIR = Path(os.environ.get("HW_DIR", "/root/hw"))
DEFAULT_SERVING_DIR = Path(os.environ.get("SERVING_DIR", str(DEFAULT_HW_DIR / "results" / "serving")))
DEFAULT_QUALITY_DIR = DEFAULT_HW_DIR / "results" / "quality"
DEFAULT_TRAIN_DIR = DEFAULT_HW_DIR / "results" / "train"
DEFAULT_HIDDEN_DIR = Path(os.environ.get("HIDDEN_DIR", str(DEFAULT_HW_DIR / "hidden_eval")))

REQUEST_TIMEOUT_S = 60.0  # README-hw: G5 / eval / loadgen all use 60 s

# file label in predictions.jsonl → served model name in vLLM (run_replica.sh)
MODEL_NAMES = {"baseline": "base", "trained": "trained"}

UTC = timezone.utc
_EPOCH = datetime(1970, 1, 1, tzinfo=UTC)

if str(COMMON_DIR) not in sys.path:
    sys.path.insert(0, str(COMMON_DIR))


def log(*args: Any) -> None:
    print(*args, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- config / identity

def tag_from_env(cli_tag: str | None = None) -> str:
    return cli_tag or os.environ.get("STUDENT_TAG") or DEFAULT_TAG


def api_key_from_env(cli_key: str | None = None) -> str:
    key = cli_key or os.environ.get("AI_API_KEY")
    if not key:
        raise SystemExit("AI_API_KEY is not set (export it or pass --api-key)")
    return key


def nonce_from_env(cli_nonce: str | None, tag: str) -> str:
    nonce = (cli_nonce or os.environ.get("HW_NONCE") or os.environ.get("NONCE") or "").strip()
    if not nonce:
        raise SystemExit("nonce missing: pass --nonce or export HW_NONCE (12 chars a-z0-9)")
    if len(nonce) != 12 or not all(c.isdigit() or "a" <= c <= "z" for c in nonce):
        raise SystemExit(f"nonce must be 12 chars a-z0-9, got {nonce!r}")
    want = tag.rsplit("-", 1)[-1]
    if nonce[:6] != want:
        raise SystemExit(f"nonce {nonce[:6]}… does not match tag {tag} (nonce6 must be {want})")
    return nonce


def load_prompt(path: str | os.PathLike | None = None) -> dict:
    p = Path(path or os.environ.get("PROMPT_PATH") or COMMON_DIR / "prompt.json")
    cfg = json.loads(p.read_text(encoding="utf-8"))
    for k in ("system", "user", "image_size", "max_tokens", "temperature"):
        if k not in cfg:
            raise SystemExit(f"{p}: missing key {k!r}")
    cfg["_path"] = str(p)
    return cfg


def seed_of(nonce: str) -> int:
    return int(hashlib.sha256(nonce.encode()).hexdigest()[:8], 16)


def order_of(nonce: str, ids: list[str]) -> list[str]:
    return sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())


# ---------------------------------------------------------------- inputs

def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def read_manifest(path: Path) -> list[dict]:
    """manifest.csv (id, sha256) → [{"id", "sha256"}] in file order."""
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = [{k.strip(): (v or "").strip() for k, v in r.items() if k} for r in csv.DictReader(f)]
    if not rows or "id" not in rows[0]:
        raise SystemExit(f"{path}: needs an 'id' column")
    ids = [r["id"] for r in rows]
    if len(set(ids)) != len(ids):
        raise SystemExit(f"{path}: duplicate ids")
    return rows


def find_input(directory: Path, item_id: str) -> Path:
    """The input file of one id: <dir>/<id> or <dir>/<id>.<ext> (jpg/jpeg/png)."""
    exact = directory / item_id
    if exact.is_file():
        return exact
    hits = sorted(p for p in directory.glob(f"{item_id}.*")
                  if p.is_file() and p.suffix.lower() in (".jpg", ".jpeg", ".png"))
    if len(hits) != 1:
        raise SystemExit(f"{directory}: expected exactly one input file for id {item_id}, found {len(hits)}")
    return hits[0]


def resolve_inputs(directory: Path, manifest: list[dict], verify: bool = True) -> dict[str, Path]:
    """id → input path, checking sha256 against the manifest when it has one."""
    out: dict[str, Path] = {}
    bad = []
    for row in manifest:
        p = find_input(directory, row["id"])
        if verify and row.get("sha256") and sha256_file(p) != row["sha256"].lower():
            bad.append(row["id"])
        out[row["id"]] = p
    if bad:
        raise SystemExit(f"sha256 mismatch with manifest for {len(bad)} id(s): {bad[:5]} (use --no-verify to skip)")
    return out


# ---------------------------------------------------------------- image + request body

def prepare_image(path: Path, image_size: int) -> bytes:
    """Long side → image_size (Lanczos, aspect kept) → RGB JPEG quality 90."""
    from PIL import Image  # lazy: summary.py and the tests do not need Pillow

    with Image.open(path) as im:
        im = im.convert("RGB")
        w, h = im.size
        scale = image_size / max(w, h)
        size = (max(1, round(w * scale)), max(1, round(h * scale)))
        if size != (w, h):
            im = im.resize(size, Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=90)
        return buf.getvalue()


def data_url(jpeg: bytes) -> str:
    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")


def chat_body(prompt: dict, model: str, image_url: str, stream: bool) -> dict:
    body = {
        "model": model,
        "messages": [
            {"role": "system", "content": prompt["system"]},
            {"role": "user", "content": [
                {"type": "image_url", "image_url": {"url": image_url}},
                {"type": "text", "text": prompt["user"]},
            ]},
        ],
        "temperature": prompt["temperature"],
        "max_tokens": prompt["max_tokens"],
        "logprobs": True,
        "top_logprobs": 1,
        "stream": stream,
    }
    if stream:
        body["stream_options"] = {"include_usage": True}
    return body


def request_headers(api_key: str, filename: str) -> dict:
    # X-Item-Filename only matters to mock-ai (result from file name); vLLM ignores it.
    return {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "X-Item-Filename": filename,
        "X-Attempt": "1",
    }


def build_bodies(prompt: dict, model: str, inputs: dict[str, Path], stream: bool) -> dict[str, bytes]:
    """id → serialized request body (images are encoded once, up front)."""
    out = {}
    for item_id, path in inputs.items():
        url = data_url(prepare_image(path, int(prompt["image_size"])))
        out[item_id] = json.dumps(chat_body(prompt, model, url, stream), ensure_ascii=False).encode()
    return out


# ---------------------------------------------------------------- time

def iso_ms(t: float) -> str:
    """Unix seconds → '2026-12-20T08:15:30.123Z' (milliseconds truncated, exact)."""
    ms = int(t * 1000)
    dt = _EPOCH + timedelta(milliseconds=ms - ms % 1000)
    return dt.strftime("%Y-%m-%dT%H:%M:%S") + f".{ms % 1000:03d}Z"


def parse_ms(s: str | None) -> int | None:
    """ISO 8601 UTC string → integer Unix milliseconds (None stays None)."""
    if s is None:
        return None
    txt = s.strip()
    if txt.endswith(("Z", "z")):
        txt = txt[:-1] + "+00:00"
    dt = datetime.fromisoformat(txt)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return (dt - _EPOCH) // timedelta(milliseconds=1)


def header(headers: Any, name: str) -> str | None:
    v = headers.get(name) if headers is not None else None
    return v if v else None
