#!/usr/bin/env python3
"""LoRA fine-tuning of Qwen/Qwen3-VL-2B-Instruct for InvoiceFlow (problem 3 · track B · B08).

Run on the rented GPU machine, in the phase the recorder expects (~/hw/PHASE):

  setup   python3 ai/train/train.py prepare --hidden-manifest ~/hw/hidden_eval/manifest.csv
            downloads ONLY the train (425) + validation (50) parquet files of
            katanaml-org/invoices-donut-data-v1 (the test split is never downloaded),
            checks that no image sha256 is in the hidden manifest (K6), writes
            results/train/split.json · DATA-CARD.md · prompt.md, caches the resized images and
            pre-downloads the base model.
  train   echo train > ~/hw/PHASE && python3 ai/train/train.py train
            LoRA r16 · lr 1e-4 · warmup_steps · seed 3739948387 · prompt/image_size from
            ai/common/prompt.json · one train-log.csv row per optimizer step · one val-log.csv row
            per epoch (val_loss + acc_all on the 50 validation invoices) · stops by itself so the
            whole command ends within 50 minutes: nothing but the packaging runs past
            deadline − finalize reserve (no step, val_loss batch or generate() call starts unless
            its estimate — measured, or before any measurement a conservative one from the training
            step time — fits, and every generate() call is stopped at that line) · keeps room for
            a full validation pass all along (until one is measured, a conservative estimate; when
            it would no longer fit after another step and no checkpoint is fully validated yet, the
            current weights are validated first) · keeps the epoch with the best validation
            acc_all, chosen only among checkpoints validated on all 50 invoices; if none is, it
            packages nothing and exits 3
            · writes train-config.json · model-card.json · curves.png · weights/adapter.tar.gz and
            installs the PEFT adapter folder at $ADAPTER_DIR (default ~/hw/adapter) for
            `vllm serve … --enable-lora --lora-modules trained=$ADAPTER_DIR --max-lora-rank 16`.
  smoke   python3 ai/train/train.py --smoke
            the same pipeline on 4 train + 4 validation invoices (2 short epochs) into ~/hw/smoke/,
            never touching ~/hw/results or ~/hw/adapter. Run it before the real phases.

Other commands: `all` (prepare + train) · `curves` (redraw curves.png from the CSV logs) ·
`check-adapter DIR` (static vLLM-compatibility check of a PEFT adapter folder).
HF_TOKEN is read from the environment (never printed); HF_HUB_OFFLINE is never set.
"""
from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import os
import random
import re
import shutil
import signal
import sys
import tarfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Sequence

T_START = time.time()

# README-hw (track B): do not train with HF_HUB_OFFLINE set. This script never sets it and drops it
# from its own environment if the shell had it.
if os.environ.pop("HF_HUB_OFFLINE", None) is not None:
    print("[train] HF_HUB_OFFLINE was set in the shell; unset for this run", flush=True)
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

HERE = Path(__file__).resolve().parent
AI_DIR = HERE.parent
sys.path.insert(0, str(HERE))
import invoice_data as D  # noqa: E402  (also puts ai/common on sys.path)

answer_lib = D.answer_lib

BASE_MODEL = "Qwen/Qwen3-VL-2B-Instruct"
DEFAULT_TAG = "hw-41b-ra2vua"
DEFAULT_SEED = 3739948387  # int(sha256(NONCE)[:8], 16) for this problem's nonce (TEST-DATA §5)
DEFAULT_PROMPT = AI_DIR / "common" / "prompt.json"
LORA_TARGETS = ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]
VLLM_MAX_LORA_RANK = 16  # ai/serve/run_replica.sh --max-lora-rank 16
IM_END = "<|im_end|>"
TRAIN_LOG_HEADER = ["tag", "ts_utc", "step", "epoch", "train_loss", "lr", "gpu_mem_mb"]
VAL_LOG_HEADER = ["tag", "ts_utc", "epoch", "step", "val_loss", "val_metric"]
_ADAPTER_KEY_RE = re.compile(
    r"^base_model\.model\.model\.language_model\.layers\.(\d+)\."
    r"(self_attn\.(?:q|k|v|o)_proj|mlp\.(?:gate|up|down)_proj)\.lora_([AB])\.weight$")

# Defaults of the real run and of --smoke (an explicit flag always wins).
DEFAULTS = {
    "epochs": (5, 2), "batch_size": (8, 2), "micro_batch_size": (2, 1), "warmup_steps": (10, 1),
    "max_minutes": (50.0, 30.0), "limit_train": (None, 4), "limit_val": (None, 4),
}

STOP = {"requested": False}
SAFETY = 1.25  # an operation "fits" if its slowest measured time × SAFETY ends before the limit
SELECTION_RULE = ("highest acc_all on the validation split ({n} invoices), among checkpoints whose validation pass "
                  "covered every invoice (val_loss + generated answer) · tie → lower val_loss → earlier · "
                  "test split never used")
EXIT_NOT_VALIDATED = 3  # `train` exit code when no checkpoint was validated on every invoice (nothing packaged)
# First generate() call, before any is measured: a decoding step (one new token per row on the KV cache) is
# estimated at this fraction of one invoice's training time (forward + recompute + backward), but never below
# the floor. Only the prefill cannot be interrupted, and its estimate (a whole training sample per prompt) is
# the conservative part; decoding past the line is ended by DeadlineStop anyway.
DECODE_STEP_FRACTION, DECODE_STEP_FLOOR_S = 0.05, 0.05


# ======================================================================== small utilities

def utc_iso(t: float | None = None) -> str:
    """UTC ISO 8601 with milliseconds and Z (same format as the predictions schema)."""
    dt = datetime.fromtimestamp(time.time() if t is None else t, tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def log(*args: Any) -> None:
    print(f"[train {utc_iso()[11:19]} +{(time.time() - T_START) / 60:5.1f}m]", *args, flush=True)


def hf_token() -> str | None:
    return os.environ.get("HF_TOKEN") or None


def write_json(path: Path, obj: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def load_prompt(path: str | Path) -> dict:
    p = json.loads(Path(path).read_text(encoding="utf-8"))
    for k in ("system", "user", "image_size", "max_tokens", "temperature"):
        if k not in p:
            raise SystemExit(f"[train] {path}: missing key {k!r}")
    if not isinstance(p["image_size"], int) or p["image_size"] < 64:
        raise SystemExit(f"[train] {path}: bad image_size {p['image_size']!r}")
    return p


def seed_of_nonce(nonce: str) -> int:
    return int(hashlib.sha256(nonce.encode()).hexdigest()[:8], 16)


class Paths:
    def __init__(self, args: argparse.Namespace):
        hw = Path(os.environ.get("HW_DIR") or Path.home() / "hw").expanduser()
        base = hw / "smoke" if args.smoke else hw
        self.hw = hw
        self.phase_file = hw / "PHASE"
        self.out = Path(args.out).expanduser() if args.out else base / "results" / "train"
        self.work = Path(args.work_dir).expanduser() if args.work_dir else base / "work" / "train"
        if args.adapter_dir:
            install = Path(args.adapter_dir).expanduser()
        elif args.smoke:
            install = base / "adapter"
        else:
            install = Path(os.environ.get("ADAPTER_DIR") or hw / "adapter").expanduser()
        self.install = None if args.no_install else install
        self.weights = self.out / "weights"
        self.ckpt = self.work / "ckpt"
        self.images = self.work / "images"
        self.final_adapter = self.work / "adapter"


def check_phase(paths: Paths, expected: str, strict: bool) -> None:
    f = paths.phase_file
    if not f.is_file():
        log(f"note: {f} not found (recorder not running?) — phase not checked")
        return
    cur = f.read_text(encoding="utf-8").strip()
    if cur == expected:
        log(f"phase = {cur}")
        return
    msg = f"{f} says {cur!r} but this step belongs to phase {expected!r} (echo {expected} > {f})"
    if strict:
        raise SystemExit(f"[train] {msg} · use --ignore-phase to override")
    log("WARNING " + msg)


def find_manifest(args: argparse.Namespace, paths: Paths) -> Path | None:
    hidden_dir = os.environ.get("HIDDEN_DIR")  # same variable as ai/eval/hwclient.py
    cands = [args.hidden_manifest, os.environ.get("HIDDEN_MANIFEST"),
             Path(hidden_dir) / "manifest.csv" if hidden_dir else None,
             paths.hw / "hidden_eval" / "manifest.csv", paths.hw / "results" / "quality" / "manifest.csv",
             Path.home() / "hidden_eval" / "manifest.csv"]
    for c in cands:
        if c and Path(c).expanduser().is_file():
            return Path(c).expanduser()
    if args.hidden_manifest:
        raise SystemExit(f"[train] --hidden-manifest {args.hidden_manifest} not found")
    return None


# ======================================================================== data (no torch)

def build_data(args: argparse.Namespace, paths: Paths) -> dict:
    """Download train+validation, annotate, check counts / duplicates / hidden-manifest overlap."""
    token = hf_token()
    files = D.split_files(args.dataset_revision, token)
    shards = {k: D.download_split(k, args.dataset_revision, token, files) for k in ("train", "val")}
    train = D.annotate(D.read_records("train", [s["path"] for s in shards["train"]], args.limit_train))
    val = D.annotate(D.read_records("val", [s["path"] for s in shards["val"]], args.limit_val))
    log(f"dataset {D.DATASET_ID}@{args.dataset_revision[:8]}: train {len(train)} · validation {len(val)} "
        f"(test split not downloaded)")
    if not args.smoke:
        for key, rows in (("train", train), ("val", val)):
            want = D.SPLITS[key][2]
            if len(rows) != want:
                raise SystemExit(f"[train] split {key}: {len(rows)} rows, problem §2 requires {want}")
    manifest_path = find_manifest(args, paths)
    manifest = D.read_manifest(manifest_path) if manifest_path else None
    rep = D.overlap_report(train, val, manifest)
    if rep["hidden_overlap"]:
        raise SystemExit("[train] K6: images also in the hidden manifest → refusing to train: "
                         + json.dumps(rep["hidden_overlap"]))
    split_sha = split_digest(train, val)
    record = paths.work / "k6_check.json"
    if manifest is not None:
        log(f"K6 check: 0 of {len(train) + len(val)} sha256 in {manifest_path} ({len(manifest)} rows)")
        if not args.smoke:  # lets `train` reuse this check if it cannot find the manifest again
            write_json(record, {"manifest_path": str(manifest_path), "manifest_sha256": D.sha256_file(manifest_path),
                                "manifest_rows": len(manifest), "split_sha256": split_sha, "train": len(train),
                                "val": len(val), "hidden_overlap": 0, "checked_utc": utc_iso()})
    else:
        prior = None
        if not args.smoke and record.is_file():
            try:
                prior = json.loads(record.read_text(encoding="utf-8"))
            except ValueError:
                prior = None
        if prior and prior.get("split_sha256") == split_sha and prior.get("hidden_overlap") == 0:
            manifest_path = prior["manifest_path"]
            rep.update(manifest_checked=True, manifest_rows=int(prior["manifest_rows"]))
            log(f"K6 check: manifest.csv not found now — reusing the check made at {prior['checked_utc']} on "
                f"{manifest_path} ({prior['manifest_rows']} rows · 0 overlap) for this same split ({record})")
        else:
            msg = ("hidden_eval manifest.csv not found — K6 overlap NOT checked "
                   "(pass --hidden-manifest ~/hw/hidden_eval/manifest.csv)")
            if not (args.smoke or args.allow_missing_manifest):
                raise SystemExit("[train] " + msg + " · or --allow-missing-manifest")
            log("WARNING " + msg)
    for k in ("train_dup_ids", "val_dup_ids", "train_val_shared_ids"):
        if rep[k]:
            log(f"WARNING duplicate images ({k}): {rep[k]}")
    return {"train": train, "val": val, "shards": shards, "overlap": rep,
            "manifest_path": str(manifest_path) if manifest_path else None}


def split_digest(train: Sequence[dict], val: Sequence[dict]) -> str:
    """sha256 of the split content (ids + image sha256), independent of the file layout."""
    return hashlib.sha256(json.dumps(D.split_json(train, val), sort_keys=True).encode()).hexdigest()


def write_split(paths: Paths, data: dict) -> Path:
    path = paths.out / "split.json"
    split = D.split_json(data["train"], data["val"])
    lines = ["{"]
    for i, key in enumerate(("train", "val")):
        lines.append(f'  "{key}": [')
        items = [json.dumps(x) for x in split[key]]
        lines += [f"    {s}," for s in items[:-1]] + ([f"    {items[-1]}"] if items else [])
        lines.append("  ]" + ("," if i == 0 else ""))
    lines.append("}")
    write_text(path, "\n".join(lines) + "\n")
    return path


def check_split_file(paths: Paths, data: dict) -> None:
    path = paths.out / "split.json"
    want = D.split_json(data["train"], data["val"])
    if path.is_file():
        try:
            have = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            have = None
        if have == want:
            log(f"{path} matches the data ({len(want['train'])} + {len(want['val'])})")
            return
        log(f"WARNING {path} differs from the data being trained on — rewriting it")
    write_split(paths, data)


def _md_table(head: Sequence[str], rows: Iterable[Sequence[Any]]) -> list[str]:
    out = ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return out


def write_data_card(paths: Paths, data: dict, prompt: dict, args: argparse.Namespace, seed: int, tag: str) -> Path:
    tr, va = D.describe(data["train"]), D.describe(data["val"])
    rep = data["overlap"]
    files = data["shards"]["train"] + data["shards"]["val"]
    size = prompt["image_size"]
    sample = data["val"][0] if data["val"] else data["train"][0]
    resized = D.image_size_of(D.resize_jpeg(sample["image"], size))
    k6 = (f"ตรวจแล้ว: sha256 ของภาพ {tr['n'] + va['n']} ใบไม่ตรงกับ `manifest.csv` ของชุดวัดผลลับ "
          f"({rep['manifest_rows']} แถว) · ซ้ำ 0" if rep["manifest_checked"]
          else "**ยังไม่ได้ตรวจ** (ไม่พบ manifest.csv)")
    dups = len(rep["train_dup_ids"]) + len(rep["val_dup_ids"]) + len(rep["train_val_shared_ids"])
    L = [f"# DATA-CARD · {D.DATASET_ID} · {tag}", ""]
    if args.smoke:
        L += ["> **SMOKE RUN** — ใช้เพียงบางส่วนของข้อมูล ไม่ใช่ไฟล์ส่งงาน", ""]
    L += _md_table(["เรื่อง", "ค่า"], [
        ["Dataset", f"[`{D.DATASET_ID}`](https://huggingface.co/datasets/{D.DATASET_ID}) @ `{args.dataset_revision}` · "
                    f"สัญญาอนุญาต {D.DATASET_LICENSE}"],
        ["ไฟล์ที่ดาวน์โหลด", " · ".join(f"`{f['repo_file']}` ({f['bytes']:,} ไบต์ · sha256 `{f['sha256'][:16]}…`)"
                                        for f in files)],
        ["split `test` (26 ใบ)", "ไม่ดาวน์โหลด ไม่อ่าน ไม่ใช้ (สคริปต์ขอเฉพาะไฟล์ของ split `train` และ `validation`)"],
        ["จำนวน", f"train **{tr['n']}** · validation **{va['n']}** · รวม {tr['n'] + va['n']}"
                  + ("" if args.smoke else " (ตรงกับโจทย์ §2: 425 / 50)")],
        ["id", f"`train_000`…`train_{tr['n'] - 1:03d}` · `val_000`…`val_{va['n'] - 1:03d}` ตามลำดับแถวของ Dataset · "
               "`split.json` เก็บ `id` + sha256 ของไฟล์ภาพต้นฉบับ"],
        ["ภาพต้นฉบับ", " · ".join(f"{k}: {v}" for k, v in tr["image_sizes"].items())
         + f" (train) · {tr['image_bytes_min']:,}–{tr['image_bytes_max']:,} ไบต์"],
        ["ภาพที่ป้อนโมเดล", f"ย่อด้านยาว = `image_size` {size} (Lanczos รักษาสัดส่วน) → JPEG quality 90 → "
                          f"{resized[0]}×{resized[1]} · กติกาเดียวกับเว็บ วัดผล และ loadgen"],
        ["K6", k6],
        ["ภาพซ้ำภายใน/ระหว่าง train–validation", f"{dups} ใบ"],
        ["seed", f"{seed} (แบ่งข้อมูลตาม split ของ Dataset · seed ใช้สลับลำดับและสุ่มค่าเริ่ม LoRA)"],
    ])
    L += ["", "## จำนวนตามช่อง (ช่องที่มีค่าในเฉลย)", ""]
    L += _md_table(["ช่อง (`answer`)", "แหล่งใน `gt_parse`", "train", "validation"],
                   [[k, src, tr["fields_present"][k], va["fields_present"][k]] for k, src in (
                       ("invoice_no", "header.invoice_no"), ("invoice_date", "header.invoice_date"),
                       ("seller", "header.seller"), ("client", "header.client"),
                       ("net", "summary.total_net_worth"), ("vat", "summary.total_vat"),
                       ("gross", "summary.total_gross_worth"))]
                   + [["ครบ 3 ช่องของ `acc_all`", "invoice_no · invoice_date · gross", tr["acc_fields_present"],
                       va["acc_fields_present"]]])
    L += ["", "## จำนวนตามสถานะของเฉลย (R1–R4 · G7 จาก `ai/common/rules.py`)", ""]
    L += _md_table(["สถานะ", "train", "validation"],
                   [[s, tr["status"][s], va["status"][s]] for s in ("OK", "WARN", "ALERT", "INVALID")]
                   + [["รวม", tr["n"], va["n"]]])
    def mdist(m: dict) -> str:
        return " · ".join(f"M={k}: {v}" for k, v in m.items())

    L += ["", f"M (ช่องหัวใบที่ว่างในเฉลย): train {mdist(tr['m'])} · validation {mdist(va['m'])} · "
              f"D > 1 (R1): train {tr['d_gt_1']} · validation {va['d_gt_1']}", ""]
    L += ["## ยอดรวม `gross`", ""]
    buckets = ["< $1,000", "$1,000 – $9,999.99", "≥ $10,000 (R2)", "≤ 0", "null"]
    L += _md_table(["ช่วง", "train", "validation"],
                   [[b, tr["gross_bucket"].get(b, 0), va["gross_bucket"].get(b, 0)] for b in buckets
                    if tr["gross_bucket"].get(b, 0) or va["gross_bucket"].get(b, 0)])
    L += ["", "รูปแบบที่พิมพ์ (ตัวเลขแทนด้วย 9) ที่พบบ่อยใน train: "
          + " · ".join(f"`{k}` {v}" for k, v in tr["gross_formats"].items()), ""]
    L += ["## ปีของ `invoice_date`", ""]
    decades = sorted(set(tr["decades"]) | set(va["decades"]))
    L += _md_table(["ช่วงปี", "train", "validation"], [[d, tr["decades"].get(d, 0), va["decades"].get(d, 0)] for d in decades])
    L += ["", "## รูปแบบของ `gt_parse` ที่พบ (แปลงด้วย `normalize_gt` ใน `ai/train/invoice_data.py`)", ""]
    shapes = sorted(set(tr["shapes"]) | set(va["shapes"]))
    L += _md_table(["รูปแบบ", "train", "validation"], [[f"`{s}`", tr["shapes"].get(s, 0), va["shapes"].get(s, 0)] for s in shapes])
    L += ["", "`nested` = `{header, items, summary}` · `flat` = ทุกช่องอยู่ชั้นเดียว · `None-wrapped` = ห่อด้วยคีย์ `\"None\"` · "
          "`None-extra` = ยอดรวมอยู่ในคีย์ `\"None\"` แยกจาก summary · `summary.item_gross_worth` = summary ใช้ชื่อคีย์ผิดแทน "
          "`total_gross_worth` · ช่องที่เฉลยไม่มีค่า เป้าหมายเป็น `null`", ""]
    L += ["## เป้าหมายของการเทรน", "",
          "คำตอบของ assistant = JSON 1 ก้อน 7 ช่องเรียงตาม prompt (ข้อความหัวใบตัดช่องว่างหัวท้าย · ยอดเงินตามที่พิมพ์) "
          "ตามด้วย `<|im_end|>` · loss คิดเฉพาะ token ของคำตอบ · ทุกเป้าหมายแปลงกลับด้วย `parse_fields` ของ "
          "`ai/common/answer.py` ได้ค่าเท่ากับเฉลย (ตรวจทุกแถวก่อนเทรน)", "",
          f"ตัวอย่าง (`{sample['id']}`):", "", "```json", sample["target_text"], "```", ""]
    path = paths.out / "DATA-CARD.md"
    write_text(path, "\n".join(L))
    return path


def render_prompt_text(processor, prompt: dict) -> str:
    msgs = [{"role": "system", "content": prompt["system"]},
            {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": prompt["user"]}]}]
    return processor.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)


def write_prompt_md(paths: Paths, prompt: dict, prompt_path: Path, rendered: str, n_image_tokens: int | None,
                    example: str, tag: str) -> Path:
    body = {"model": "trained | base",
            "messages": [{"role": "system", "content": "<system prompt>"},
                         {"role": "user", "content": [
                             {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,<ภาพที่ย่อแล้ว>"}},
                             {"type": "text", "text": "<user prompt>"}]}],
            "temperature": prompt["temperature"], "max_tokens": prompt["max_tokens"],
            "logprobs": True, "top_logprobs": 1, "stream": False}
    sha = D.sha256_file(prompt_path)
    L = [f"# prompt.md · {tag}", "",
         "system prompt และรูปแบบข้อความชุดเดียว ใช้ทั้ง **Baseline** (`base`) · **โมเดลที่เทรน** (`trained`) · "
         "**Serving benchmark** และตอนเทรน", "",
         f"ที่มา: `ai/common/prompt.json` (sha256 `{sha}`) — สคริปต์เทรน (`ai/train/train.py`) สคริปต์วัดผล loadgen "
         "และเว็บอ่านไฟล์เดียวกันนี้", ""]
    L += _md_table(["ค่า", ""], [
        ["`image_size`", f"{prompt['image_size']} (ย่อด้านยาว · Lanczos · รักษาสัดส่วน · JPEG quality 90)"],
        ["`max_tokens`", prompt["max_tokens"]], ["`temperature`", prompt["temperature"]],
        ["logprobs", "`logprobs: true` · `top_logprobs: 1` (ช่องคำตอบหลัก `gross` ใช้คิด `conf_pct`)"],
        ["base model", f"`{BASE_MODEL}` · Baseline = ไม่ใส่ adapter · โมเดลที่เทรน = LoRA `trained`"]])
    L += ["", "## System prompt", "", "```text", prompt["system"], "```", "",
          "## User prompt (ภาพ 1 ภาพนำหน้าข้อความนี้ในข้อความ user เดียวกัน)", "", "```text", prompt["user"], "```", "",
          "## คำขอ `POST /v1/chat/completions`", "", "```json", json.dumps(body, ensure_ascii=False, indent=1), "```", "",
          "## ข้อความที่โมเดลเห็นจริง (chat template ของ Qwen3-VL-2B-Instruct ทั้งตอนเทรนและตอน serving)", "",
          "```text", rendered.rstrip("\n"), "```", ""]
    if n_image_tokens:
        L += [f"`<|image_pad|>` ถูกขยายเป็น {n_image_tokens} token สำหรับภาพใบแจ้งหนี้ที่ย่อแล้ว · ตอนเทรนต่อท้ายด้วยคำตอบ "
              "และ `<|im_end|>` (คิด loss เฉพาะส่วนนี้)", ""]
    L += ["## รูปแบบคำตอบที่เทรนให้ตอบ", "", "```json", example, "```", ""]
    path = paths.out / "prompt.md"
    write_text(path, "\n".join(L))
    return path


# ======================================================================== adapter packaging (no torch)

def _safetensors_header(path: Path) -> dict:
    with open(path, "rb") as f:
        n = int.from_bytes(f.read(8), "little")
        if not 0 < n < 100_000_000:
            raise ValueError(f"{path}: not a safetensors file")
        return json.loads(f.read(n))


def check_adapter(adapter_dir: Path, max_rank: int = VLLM_MAX_LORA_RANK) -> dict:
    """Static check that vLLM 0.15 can load the folder as a LoRA for Qwen3-VL (language model only)."""
    cfg_path, st_path = adapter_dir / "adapter_config.json", adapter_dir / "adapter_model.safetensors"
    errors = []
    if not cfg_path.is_file() or not st_path.is_file():
        raise SystemExit(f"[train] {adapter_dir}: needs adapter_config.json + adapter_model.safetensors")
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    r = int(cfg.get("r") or 0)
    if cfg.get("peft_type") != "LORA":
        errors.append(f"peft_type {cfg.get('peft_type')!r} != 'LORA'")
    if not 0 < r <= max_rank:
        errors.append(f"r={r} not in 1..{max_rank} (--max-lora-rank)")
    if cfg.get("use_dora"):
        errors.append("use_dora=true (vLLM: no DoRA)")
    if cfg.get("modules_to_save"):
        errors.append(f"modules_to_save={cfg['modules_to_save']} (vLLM: must be empty)")
    if cfg.get("bias", "none") != "none":
        errors.append(f"bias={cfg.get('bias')!r} (vLLM: 'none' only)")
    tm = cfg.get("target_modules")
    if isinstance(tm, list) and not set(tm) <= set(LORA_TARGETS):
        errors.append(f"target_modules {tm} outside {LORA_TARGETS}")
    header = _safetensors_header(st_path)
    keys = [k for k in header if k != "__metadata__"]
    layers, mods = set(), set()
    for k in keys:
        m = _ADAPTER_KEY_RE.match(k)
        if not m:
            errors.append(f"unexpected tensor {k}")
            continue
        layers.add(int(m.group(1)))
        mods.add(m.group(2).split(".")[1])
        shape = header[k]["shape"]
        if (m.group(3) == "A" and shape[0] != r) or (m.group(3) == "B" and shape[1] != r):
            errors.append(f"{k}: shape {shape} does not match r={r}")
    if not keys:
        errors.append("no tensors")
    if errors:
        raise SystemExit(f"[train] adapter {adapter_dir} is not vLLM-compatible:\n  " + "\n  ".join(errors[:20]))
    return {"rank": r, "alpha": cfg.get("lora_alpha"), "tensors": len(keys), "layers": len(layers),
            "modules": sorted(mods), "base_model": cfg.get("base_model_name_or_path"),
            "dtype": sorted({header[k]["dtype"] for k in keys})}


def make_tar(src_dir: Path, tar_path: Path, arcname: str = "adapter") -> None:
    """Deterministic tar.gz (sorted names · mtime 0 · uid/gid 0): same adapter → same sha256."""
    tar_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = tar_path.with_name(tar_path.name + ".tmp")
    files = sorted(p for p in src_dir.rglob("*") if p.is_file())
    with open(tmp, "wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=6) as gz, \
            tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        def info(name: str, size: int, is_dir: bool) -> tarfile.TarInfo:
            ti = tarfile.TarInfo(name)
            ti.size, ti.mtime, ti.uid, ti.gid, ti.uname, ti.gname = size, 0, 0, 0, "", ""
            ti.type, ti.mode = (tarfile.DIRTYPE, 0o755) if is_dir else (tarfile.REGTYPE, 0o644)
            return ti
        tar.addfile(info(arcname, 0, True))
        for p in files:
            with open(p, "rb") as f:
                tar.addfile(info(f"{arcname}/{p.relative_to(src_dir).as_posix()}", p.stat().st_size, False), f)
    tmp.replace(tar_path)


def install_adapter(src: Path, dst: Path) -> None:
    """Copy the adapter folder to dst (ADAPTER_DIR) atomically enough for run_replica.sh."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp, old = dst.with_name(dst.name + ".new"), dst.with_name(dst.name + ".old")
    for p in (tmp, old):
        if p.exists():
            shutil.rmtree(p)
    shutil.copytree(src, tmp)
    if dst.exists():
        dst.rename(old)
    tmp.rename(dst)
    if old.exists():
        shutil.rmtree(old)


# ======================================================================== curves.png (matplotlib)

def read_csv(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def write_curves(out_dir: Path, tag: str, best: dict | None = None) -> Path | None:
    """Two panels on one epoch axis (no dual y-axis): loss (train per step · val per epoch) and val acc_all."""
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        log("WARNING matplotlib not installed — curves.png skipped (pip install matplotlib)")
        return None
    tr, va = read_csv(out_dir / "train-log.csv"), read_csv(out_dir / "val-log.csv")
    if not tr:
        return None
    surface, ink, ink2, muted, grid, axis = "#fcfcfb", "#0b0b0b", "#52514e", "#898781", "#e1e0d9", "#c3c2b7"
    c_train, c_val = "#2a78d6", "#eb6834"  # categorical slots 1–2 (validated: CVD ΔE 24.7)
    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(12.8, 7.2), dpi=100, sharex=True,
                                   gridspec_kw={"height_ratios": [3, 2], "hspace": 0.12})
    fig.patch.set_facecolor(surface)
    x_tr = [float(r["epoch"]) for r in tr]
    y_tr = [float(r["train_loss"]) for r in tr]
    ax1.plot(x_tr, y_tr, color=c_train, lw=1.6, solid_capstyle="round", solid_joinstyle="round",
             label="train loss (per optimizer step)")
    if va:
        x_va = [float(r["epoch"]) for r in va]
        ax1.plot(x_va, [float(r["val_loss"]) for r in va], color=c_val, lw=2, marker="o", ms=8, mfc=c_val,
                 mec=surface, mew=2, label="validation loss (per epoch)")
        acc = [float(r["val_metric"]) for r in va]
        ax2.plot(x_va, acc, color=c_val, lw=2, marker="o", ms=8, mfc=c_val, mec=surface, mew=2)
        if best:  # direct label on the selected point, kept inside the plot area
            right = best["epoch"] > 0.6 * max(x_tr + x_va)
            low = best["acc_all"] < 30
            ax2.annotate(f"selected: epoch {best['epoch']:g} · acc_all {best['acc_all']:.1f}",
                         (best["epoch"], best["acc_all"]), xytext=(-10 if right else 10, 14 if low else -14),
                         textcoords="offset points", ha="right" if right else "left",
                         va="bottom" if low else "top", color=ink, fontsize=10)
    ax1.set_ylabel("cross-entropy / target token", color=ink2)
    ax2.set_ylabel("val acc_all (%)", color=ink2)
    ax2.set_xlabel("epoch", color=ink2)
    ax2.set_ylim(0, 105)
    ax1.set_ylim(bottom=0)
    ax2.set_xlim(0, max(x_tr) * 1.03)
    if max(x_tr) >= 2:
        from matplotlib.ticker import MaxNLocator
        ax2.xaxis.set_major_locator(MaxNLocator(integer=True))
    for ax in (ax1, ax2):
        ax.set_facecolor(surface)
        ax.grid(True, color=grid, lw=1, ls="-")
        ax.set_axisbelow(True)
        for s in ("top", "right"):
            ax.spines[s].set_visible(False)
        for s in ("left", "bottom"):
            ax.spines[s].set_color(axis)
        ax.tick_params(colors=muted, labelcolor=ink2)
    leg = ax1.legend(loc="upper right", frameon=False)
    for t in leg.get_texts():
        t.set_color(ink)
    sub = f"LoRA · {BASE_MODEL} · {tag}"
    if best:
        sub += f" · selected checkpoint {best['name']}"
    fig.suptitle("Training curves", x=0.06, ha="left", color=ink, fontsize=14, y=0.97)
    fig.text(0.06, 0.915, sub, ha="left", color=ink2, fontsize=10)
    fig.subplots_adjust(left=0.06, right=0.98, top=0.88, bottom=0.08)
    path = out_dir / "curves.png"
    tmp = path.with_name("curves.tmp.png")
    fig.savefig(tmp, facecolor=surface)
    plt.close(fig)
    tmp.replace(path)
    return path


# ======================================================================== training (torch)

class Collator:
    """Batch of items → processor tensors. Training: right padding + labels on the answer tokens only."""

    def __init__(self, processor, prompt_text: str, with_labels: bool):
        self.processor, self.prompt_text, self.with_labels = processor, prompt_text, with_labels

    def __call__(self, items: Sequence[dict]) -> dict:
        import torch
        from PIL import Image

        images = [Image.open(io.BytesIO(it["jpeg"])).convert("RGB") for it in items]
        if not self.with_labels:
            enc = self.processor(text=[self.prompt_text] * len(items), images=images, padding=True,
                                 padding_side="left", return_tensors="pt")
            return dict(enc)
        texts = [self.prompt_text + it["target_text"] + IM_END for it in items]
        enc = self.processor(text=texts, images=images, padding=True, padding_side="right", return_tensors="pt")
        ids = enc["input_ids"]
        labels = torch.full_like(ids, -100)
        for b, it in enumerate(items):
            n_real = int(enc["attention_mask"][b].sum())
            n = len(it["target_ids"])
            if ids[b, n_real - n:n_real].tolist() != it["target_ids"]:
                raise RuntimeError(f"{it['id']}: answer tokens not found at the end of the sequence")
            labels[b, n_real - n:n_real] = ids[b, n_real - n:n_real]
        out = dict(enc)
        out["labels"] = labels
        return out


def fast_patch_embed(model) -> int:
    """Host fix (not agent · 2026-12-18): on the rented RTX 3090 (torch 2.9.1+cu128 · cuDNN 9.10) the vision
    tower's Conv3d patch embedding (kernel == stride) takes ~24 s per 1024-px invoice in bf16, so one training
    step took ~48 s and one validation answer ~50 s. With kernel == stride the conv is exactly one matmul over
    each flattened patch: same weights, same input layout as the original forward (view → conv → view), 0.02 s.
    Returns the number of patched modules."""
    import torch
    n = 0
    for m in model.modules():
        conv = getattr(m, "proj", None)
        if not type(m).__name__.endswith("VisionPatchEmbed") or not isinstance(conv, torch.nn.Conv3d):
            continue
        if tuple(conv.kernel_size) != tuple(conv.stride) or tuple(conv.padding) != (0, 0, 0):
            continue

        def forward(hidden_states, _m=m, _c=conv):
            w = _c.weight.reshape(_c.out_channels, -1)
            x = hidden_states.reshape(-1, w.shape[1]).to(w.dtype)
            y = torch.nn.functional.linear(x, w, _c.bias)
            return y.view(-1, _m.embed_dim)

        m.forward = forward
        n += 1
    return n


def _worker_init(_):
    import torch
    torch.set_num_threads(1)
    signal.signal(signal.SIGINT, signal.SIG_IGN)  # Ctrl-C is handled by the main process (graceful stop)


def plan_epoch(n: int, epoch: int, seed: int, micro: int, accum: int) -> list[list[list[int]]]:
    """Shuffled sample order of one epoch → optimizer steps → micro-batches (leftover joins the last step)."""
    order = list(range(n))
    random.Random(seed + epoch).shuffle(order)
    mbs = [order[i:i + micro] for i in range(0, n, micro)]
    steps = [mbs[i:i + accum] for i in range(0, len(mbs), accum)]
    if len(steps) > 1 and len(steps[-1]) < accum:
        steps[-2].extend(steps.pop())
    return steps


def lr_lambda_factory(warmup: int, total: int):
    """Linear warm-up over `warmup` optimizer steps (first step already > 0) then cosine to ~0."""
    def f(s: int) -> float:  # s = optimizer steps already taken
        if s < warmup:
            return (s + 1) / warmup
        return 0.5 * (1.0 + math.cos(math.pi * min(1.0, (s - warmup) / max(1, total - warmup))))
    return f


def loss_sum(model, batch: dict, device, autocast) -> tuple[Any, int]:
    """Σ cross-entropy over answer tokens (only their logits are computed) · number of tokens."""
    import torch.nn.functional as F

    labels = batch["labels"].to(device, non_blocking=True)
    inputs = {k: v.to(device, non_blocking=True) for k, v in batch.items() if k != "labels"}
    shift = labels[:, 1:]
    pos = (shift != -100).any(dim=0).nonzero(as_tuple=True)[0]
    with autocast():
        out = model(**inputs, use_cache=False, logits_to_keep=pos)
    logits = out.logits
    if logits.shape[1] != pos.numel():  # model ignored logits_to_keep → full sequence
        logits = logits[:, pos]
    tgt = shift[:, pos]
    loss = F.cross_entropy(logits.float().reshape(-1, logits.shape[-1]), tgt.reshape(-1),
                           ignore_index=-100, reduction="sum")
    return loss, int((tgt != -100).sum())


def gpu_mem_mb(torch, device) -> int:
    if device.type != "cuda":
        return 0
    free, total = torch.cuda.mem_get_info(device)
    return int((total - free) // (1 << 20))  # device memory in use, as nvidia-smi / heartbeat report it


def fits(now: float, est: float | None, limit: float) -> bool:
    """May an operation whose slowest measured run took `est` s (None/0 = not measured) start at `now`?"""
    return now < limit and now + SAFETY * (est or 0.0) <= limit


class DeadlineStop:
    """generate() stopping criterion: ends the call for every row once the clock reaches `t_stop`.

    transformers calls it after every new token (first one included), so no generate() call — not even
    the first one of a run, which has no timing yet — runs more than one decoding step past `t_stop`.
    `fired` tells the caller to look for rows cut before their end-of-turn token.
    """

    def __init__(self, t_stop: float):
        self.t_stop, self.fired = t_stop, False

    def expired(self) -> bool:
        if not self.fired and time.time() >= self.t_stop:
            self.fired = True
        return self.fired

    def __call__(self, input_ids, scores=None, **_kw):
        import torch

        return torch.full((input_ids.shape[0],), self.expired(), dtype=torch.bool, device=input_ids.device)


class Run:
    """State of one `train` command: model, data, logs, checkpoints."""

    def __init__(self, args: argparse.Namespace, paths: Paths, tag: str, seed: int, prompt: dict,
                 prompt_path: Path, data: dict):
        self.args, self.paths, self.tag, self.seed = args, paths, tag, seed
        self.prompt, self.prompt_path, self.data = prompt, prompt_path, data
        self.evals: list[dict] = []
        self.global_step = 0
        self.epochs_done = 0.0
        self.stop_reason = "completed"
        self.val_est: float | None = None  # measured cost (× SAFETY) of a full validation pass, once one completed
        self.step_est = 0.0
        self.micro_s = 0.0  # training seconds per micro-batch (moving average)
        self.loss_batch_s: float | None = None  # slowest validation val_loss batch seen so far
        self.gen_batch_s: float | None = None  # slowest validation generate() call seen so far
        self.eos_ids: set[int] = set()  # tokens that end an answer (set in setup)
        self.StoppingCriteriaList: Any = list  # transformers.StoppingCriteriaList (set in setup)
        self.loop_t0 = self.loop_t1 = None
        self.deadline = T_START + args.max_minutes * 60.0

    def hard_stop(self) -> float:
        """Nothing but the packaging (finalize) may run past this moment."""
        return self.deadline - self.args.finalize_reserve_s

    # ---------------------------------------------------------------- time estimates
    def sample_s(self) -> float:
        """Training seconds per invoice (forward + gradient-checkpoint recompute + backward): an upper bound for
        one forward over that invoice (a val_loss row, a generate() prefill row)."""
        return self.micro_s / getattr(self, "micro", 1) if self.micro_s else 0.0

    def gen_call_estimate(self, rows: int) -> float:
        """Seconds a generate() call on `rows` invoices may take (prefill + decoding), checked before it starts.

        Measured: the slowest call so far (its prefill included). First call: rows × a whole training sample
        for the prefill + max_tokens decoding steps (DECODE_STEP_FRACTION of a sample, DECODE_STEP_FLOOR_S at
        least)."""
        if self.gen_batch_s is not None:
            return self.gen_batch_s
        f = self.sample_s()
        return rows * f + int(self.prompt["max_tokens"]) * max(DECODE_STEP_FRACTION * f, DECODE_STEP_FLOOR_S)

    def val_pass_estimate(self) -> float:
        """Seconds to keep for one full validation pass (val_loss + every generate() call), SAFETY included:
        measured once a pass completed; before that, the larger of --val-estimate-s and the same estimates
        evaluate() checks each batch / call against."""
        if self.val_est is not None:
            return self.val_est
        n, eb, gb = len(self.val_items), self.args.eval_batch_size, self.args.gen_batch_size
        loss_b = self.loss_batch_s if self.loss_batch_s is not None else max(self.step_est, eb * self.sample_s())
        loss = math.ceil(n / eb) * loss_b
        gen = sum(self.gen_call_estimate(min(gb, n - i)) for i in range(0, n, gb))
        return max(self.args.val_estimate_s, SAFETY * (loss + gen))

    def validated_now(self) -> bool:
        """Were the current weights already validated (a pass at this optimizer step)?"""
        return bool(self.evals) and self.evals[-1]["step"] == self.global_step

    # ---------------------------------------------------------------- setup
    def setup(self) -> None:
        import torch
        import transformers
        import peft
        from transformers import AutoProcessor, StoppingCriteriaList

        self.StoppingCriteriaList = StoppingCriteriaList
        try:
            from transformers import Qwen3VLForConditionalGeneration as ModelCls
        except ImportError:  # pragma: no cover - older/newer naming
            from transformers import AutoModelForImageTextToText as ModelCls
        from peft import LoraConfig, get_peft_model

        args = self.args
        self.torch = torch
        transformers.set_seed(self.seed)
        random.seed(self.seed)
        if args.device:
            device = torch.device(args.device)
        else:
            device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
        if device.type == "cpu" and not args.smoke and not args.allow_cpu:
            raise SystemExit("[train] no CUDA device — the real run needs a GPU (use --smoke on CPU)")
        self.device = device
        if device.type == "cuda":
            torch.backends.cuda.matmul.allow_tf32 = True
            torch.backends.cudnn.allow_tf32 = True
            self.autocast = lambda: torch.autocast("cuda", dtype=torch.bfloat16)
        else:
            import contextlib
            self.autocast = contextlib.nullcontext
        self.versions = {"python": sys.version.split()[0], "torch": torch.__version__,
                         "transformers": transformers.__version__, "peft": peft.__version__}
        self.gpu_name = torch.cuda.get_device_name(device) if device.type == "cuda" else "cpu"
        log(f"device {device} ({self.gpu_name}) · torch {torch.__version__} · transformers "
            f"{transformers.__version__} · peft {peft.__version__}")

        token = hf_token()
        self.processor = AutoProcessor.from_pretrained(args.model, revision=args.model_revision, token=token)
        self.prompt_text = render_prompt_text(self.processor, self.prompt)
        tok = self.processor.tokenizer
        model = ModelCls.from_pretrained(args.model, revision=args.model_revision, token=token,
                                         dtype=torch.bfloat16, attn_implementation="sdpa")
        self.model_commit = getattr(model.config, "_commit_hash", None)
        eos = getattr(getattr(model, "generation_config", None), "eos_token_id", None)
        ends = list(eos) if isinstance(eos, (list, tuple)) else [eos]
        ends += [tok.eos_token_id, tok.pad_token_id, tok.convert_tokens_to_ids(IM_END)]
        self.eos_ids = {int(i) for i in ends if isinstance(i, int) and i >= 0}
        model.to(device)
        log(f"vision patch embed → matmul (host fix): {fast_patch_embed(model)} module(s)")
        model.config.use_cache = False
        model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
        lcfg = LoraConfig(r=args.lora_rank, lora_alpha=args.lora_alpha, lora_dropout=args.lora_dropout,
                          target_modules=list(LORA_TARGETS), bias="none", task_type="CAUSAL_LM")
        model = get_peft_model(model, lcfg)
        trainable = [(n, p) for n, p in model.named_parameters() if p.requires_grad]
        bad = [n for n, _ in trainable if "lora_" not in n or ".visual." in n or "language_model" not in n]
        if bad or not trainable:
            raise SystemExit(f"[train] unexpected trainable parameters: {bad[:5]}")
        self.n_trainable = sum(p.numel() for _, p in trainable)
        self.n_total = sum(p.numel() for p in model.parameters())
        log(f"LoRA r={args.lora_rank} α={args.lora_alpha} on {LORA_TARGETS} (language model only): "
            f"{self.n_trainable:,} trainable / {self.n_total:,} params")
        self.model = model
        self.params = [p for _, p in trainable]

        # items: resized JPEG (prompt.json image_size) + answer text + its token ids
        size = self.prompt["image_size"]
        recs = self.data["train"] + self.data["val"]
        t = time.time()
        jpegs = D.resized_images(recs, size, self.paths.images, workers=args.image_workers)
        log(f"{len(recs)} images resized to long side {size} in {time.time() - t:.1f}s")

        def item(r: dict) -> dict:
            ids = tok(r["target_text"] + IM_END, add_special_tokens=False)["input_ids"]
            return {"id": r["id"], "jpeg": jpegs[r["id"]], "target_text": r["target_text"],
                    "target_ids": ids, "truth": r["truth"]}

        self.train_items = [item(r) for r in self.data["train"]]
        self.val_items = [item(r) for r in self.data["val"]]
        if not self.train_items or not self.val_items:
            raise SystemExit("[train] needs at least one train and one validation invoice")
        probe = Collator(self.processor, self.prompt_text, True)([self.train_items[0]])
        self.seq_len = int(probe["input_ids"].shape[1])
        thw = probe["image_grid_thw"][0].tolist()
        self.image_tokens = int(thw[0] * thw[1] * thw[2] // 4)
        log(f"sequence length ≈ {self.seq_len} tokens ({self.image_tokens} image tokens · answer "
            f"{len(self.train_items[0]['target_ids'])} tokens)")

        self.micro = args.micro_batch_size
        if args.batch_size % self.micro:
            raise SystemExit("[train] --batch-size must be a multiple of --micro-batch-size")
        self.accum = args.batch_size // self.micro
        self.steps_per_epoch = len(plan_epoch(len(self.train_items), 1, self.seed, self.micro, self.accum))
        self.total_steps = self.steps_per_epoch * args.epochs
        self.optimizer = torch.optim.AdamW(self.params, lr=args.lr, betas=(0.9, 0.999), eps=1e-8,
                                           weight_decay=args.weight_decay, fused=device.type == "cuda")
        self.scheduler = torch.optim.lr_scheduler.LambdaLR(
            self.optimizer, lr_lambda_factory(args.warmup_steps, self.total_steps))
        log(f"{len(self.train_items)} train · {len(self.val_items)} val · batch {args.batch_size} "
            f"(micro {self.micro} × accum {self.accum}) · {self.steps_per_epoch} steps/epoch · "
            f"{args.epochs} epochs = {self.total_steps} steps · warmup_steps {args.warmup_steps} · lr {args.lr:g}")

    # ---------------------------------------------------------------- logs
    def open_logs(self) -> None:
        self.paths.out.mkdir(parents=True, exist_ok=True)
        self.train_log_f = open(self.paths.out / "train-log.csv", "w", newline="", encoding="utf-8")
        self.val_log_f = open(self.paths.out / "val-log.csv", "w", newline="", encoding="utf-8")
        self.train_log = csv.writer(self.train_log_f, lineterminator="\n")
        self.val_log = csv.writer(self.val_log_f, lineterminator="\n")
        self.train_log.writerow(TRAIN_LOG_HEADER)
        self.val_log.writerow(VAL_LOG_HEADER)
        self.train_log_f.flush()
        self.val_log_f.flush()

    def close_logs(self) -> None:
        for f in (getattr(self, "train_log_f", None), getattr(self, "val_log_f", None)):
            if f and not f.closed:
                f.close()

    # ---------------------------------------------------------------- validation
    def evaluate(self, epoch_value: float) -> dict:
        """val_loss + generated answers / acc_all on the whole validation split, then save this checkpoint.

        Time bound — the pass never eats the finalize reserve (nothing runs past `hard_stop()`):
          * a val_loss batch starts only if the slowest one so far (before any: the training step
            time) × SAFETY still fits;
          * a generate() call starts only if gen_call_estimate() × SAFETY still fits — the slowest call
            so far, prefill included; for the first call, the conservative estimate from the training
            time — and every call carries a DeadlineStop that ends its decoding at the line.
        A pass is *complete* when val_loss covered every invoice and every invoice got an answer; only
        complete passes can be selected (best()), get a val-log.csv row and keep their adapter weights.
        A cut pass keeps metrics.json + val_generations.jsonl (`complete: false` · `not_generated`;
        invoices not generated count as wrong, so its acc_all is a lower bound) and its val_loss is
        reported only if it covered the whole split (else `val_loss_partial`).
        """
        torch = self.torch
        args, model, device = self.args, self.model, self.device
        t0 = time.time()
        hard = self.hard_stop()
        items = self.val_items
        cut = None  # "val_loss" | "generate": the part of the pass that ran out of time
        tot, ntok, n_loss = 0.0, 0, 0
        preds: list[dict] = []
        model.eval()
        with torch.no_grad():
            coll = Collator(self.processor, self.prompt_text, True)
            for i in range(0, len(items), args.eval_batch_size):
                est = self.loss_batch_s if self.loss_batch_s is not None else self.step_est
                if not fits(time.time(), est, hard):
                    cut = "val_loss"
                    break
                chunk = items[i:i + args.eval_batch_size]
                tb = time.time()
                ls, n = loss_sum(model, coll(chunk), device, self.autocast)
                tot += float(ls)
                ntok += n
                n_loss += len(chunk)
                self.loss_batch_s = max(self.loss_batch_s or 0.0, time.time() - tb)
            if cut is None:
                for i in range(0, len(items), args.gen_batch_size):
                    chunk = items[i:i + args.gen_batch_size]
                    if not fits(time.time(), self.gen_call_estimate(len(chunk)), hard):
                        cut = "generate"
                        break
                    tb = time.time()
                    texts = self._generate_chunk(chunk, hard)
                    self.gen_batch_s = max(self.gen_batch_s or 0.0, time.time() - tb)
                    preds += [self._prediction(it, text) for it, text in zip(chunk, texts)]
                    if any(t is None for t in texts):
                        cut = "generate"
                        break
        model.train()
        preds += [self._prediction(it, None) for it in items[len(preds):]]
        full_loss = bool(ntok) and n_loss == len(items)
        val_loss = tot / ntok if full_loss else None  # val_loss of part of the split is not an epoch's val_loss
        sc = answer_lib.score([(p["answer"], p["truth"]) for p in preds])
        secs = time.time() - t0
        complete = cut is None
        if complete:
            self.val_est = max(20.0, secs * SAFETY)  # measured cost of the next validation pass (+25 %)
        ev = {"epoch": round(epoch_value, 4), "step": self.global_step, "val_loss": val_loss, "val_loss_n": n_loss,
              "val_loss_partial": tot / ntok if ntok and not full_loss else None,
              "acc_all": sc["acc_all"], "acc_invoice_no": sc["acc_invoice_no"],
              "acc_invoice_date": sc["acc_invoice_date"], "acc_gross": sc["acc_gross"],
              "bad_json": sum(1 for p in preds if p["answer"] is None and p["text"] is not None),
              "not_generated": sum(1 for p in preds if p["text"] is None), "complete": complete, "cut": cut,
              "n": sc["n"], "seconds": round(secs, 1), "ts_utc": utc_iso()}
        ev["name"] = f"epoch-{ev['epoch']:g}"
        if complete:  # only a full validation (val_loss + answers on every invoice) is an epoch's val-log row
            self.val_log.writerow([self.tag, ev["ts_utc"], f"{ev['epoch']:g}", ev["step"], f"{val_loss:.6f}",
                                   f"{sc['acc_all']:.1f}"])
            self.val_log_f.flush()
        ck = self.paths.ckpt / ev["name"]
        if ck.exists():
            shutil.rmtree(ck)
        if complete:
            model.save_pretrained(str(ck), safe_serialization=True)
        else:  # never selectable: no adapter weights, only what it measured
            ck.mkdir(parents=True)
        with open(ck / "val_generations.jsonl", "w", encoding="utf-8") as f:
            for p in preds:
                f.write(json.dumps(p, ensure_ascii=False) + "\n")
        write_json(ck / "metrics.json", ev)
        ev["dir"] = str(ck)
        self.evals.append(ev)
        log(f"VAL {ev['name']} · val_loss {'-' if val_loss is None else f'{val_loss:.4f}'} · acc_all "
            f"{sc['acc_all']:.1f} · invoice_no {sc['acc_invoice_no']:.1f} · date {sc['acc_invoice_date']:.1f} · "
            f"gross {sc['acc_gross']:.1f} · bad_json {ev['bad_json']}/{sc['n']} · {secs:.0f}s")
        if not complete:
            log(f"WARNING time budget: validation of {ev['name']} cut during {cut} — val_loss on {n_loss}/{sc['n']} · "
                f"{ev['not_generated']}/{sc['n']} invoices not generated (counted wrong → acc_all "
                f"{sc['acc_all']:.1f} is a lower bound) · this checkpoint cannot be selected")
        write_curves(self.paths.out, self.tag, self.best())
        return ev

    @staticmethod
    def _prediction(it: dict, text: str | None) -> dict:
        """One row of val_generations.jsonl · text None = not generated in time = wrong on every field."""
        if text is None:
            return {"id": it["id"], "text": None, "answer": None, "error": "not_generated:time_budget",
                    "truth": it["truth"]}
        try:
            ans, err = answer_lib.parse_fields(text), None
        except answer_lib.BadJson as e:
            ans, err = None, str(e)
        return {"id": it["id"], "text": text, "answer": ans, "error": err, "truth": it["truth"]}

    def _generate_chunk(self, chunk: Sequence[dict], t_stop: float) -> list[str | None]:
        """Greedy answers (prompt.json max_tokens) for one validation chunk · None = row cut at t_stop.

        Called by evaluate() only: the model must be in eval mode under no_grad (in train mode gradient
        checkpointing turns the KV cache off and Qwen3-VL's decoding steps break).
        """
        enc = {k: v.to(self.device) for k, v in Collator(self.processor, self.prompt_text, False)(chunk).items()}
        max_new = int(self.prompt["max_tokens"])
        stop = DeadlineStop(t_stop)
        with self.autocast():
            out = self.model.generate(**enc, max_new_tokens=max_new, do_sample=False, temperature=None, top_p=None,
                                      top_k=None, use_cache=True, pad_token_id=self.processor.tokenizer.pad_token_id,
                                      stopping_criteria=self.StoppingCriteriaList([stop]))
        new = out[:, enc["input_ids"].shape[1]:]
        texts = list(self.processor.batch_decode(new, skip_special_tokens=True, clean_up_tokenization_spaces=False))
        if not stop.fired:
            return texts
        # stopped by the deadline: a row is an answer only if it reached its end-of-turn token (or max_tokens)
        rows = new.tolist()
        kept = [t if len(r) >= max_new or not self.eos_ids.isdisjoint(r) else None for t, r in zip(texts, rows)]
        log(f"generate() stopped at the time limit after {len(rows[0]) if rows else 0} new tokens · "
            f"{sum(t is None for t in kept)}/{len(kept)} answers unfinished")
        return kept

    def best(self) -> dict | None:
        """Selection uses validation only (SELECTION_RULE): among COMPLETE passes, highest acc_all, then
        lowest val_loss, then earliest. A pass cut by the time budget is never selected."""
        done = [e for e in self.evals if e["complete"]]
        if not done:
            return None
        return min(done, key=lambda e: (-e["acc_all"], e["val_loss"], e["epoch"]))

    # ---------------------------------------------------------------- loop
    def out_of_time(self) -> bool:
        """Would one more optimizer step leave too little time for a full validation pass + the packaging?"""
        return time.time() + self.step_est + self.val_pass_estimate() + self.args.finalize_reserve_s > self.deadline

    def train(self) -> None:
        torch = self.torch
        args = self.args
        model = self.model
        model.train()
        coll = Collator(self.processor, self.prompt_text, True)
        workers = args.num_workers if args.num_workers is not None else (4 if self.device.type == "cuda" else 0)
        self.loop_t0 = time.time()
        for epoch in range(1, args.epochs + 1):
            steps = plan_epoch(len(self.train_items), epoch, self.seed, self.micro, self.accum)
            flat = [mb for st in steps for mb in st]
            loader = torch.utils.data.DataLoader(
                self.train_items, batch_sampler=flat, collate_fn=coll, num_workers=workers,
                worker_init_fn=_worker_init if workers else None, pin_memory=self.device.type == "cuda",
                prefetch_factor=4 if workers else None)
            it = iter(loader)
            done_in_epoch = 0
            for si, st in enumerate(steps):
                if STOP["requested"]:
                    self.stop_reason = "signal"
                    break
                if self.out_of_time() and self.best() is None and self.global_step and not self.validated_now():
                    # No checkpoint is fully validated yet and, by the estimate, a full pass might not fit after
                    # another step: validate these weights now. Training goes on only if the pass's measured
                    # cost leaves room for another step and another full pass.
                    log("no checkpoint validated on every invoice yet and a full pass may not fit after another "
                        "step — validating the current weights now")
                    self.evaluate((epoch - 1) + si / len(steps))
                if self.out_of_time():
                    self.stop_reason = "time_budget"
                    break
                t0 = time.time()
                if self.device.type == "cuda":
                    torch.cuda.reset_peak_memory_stats(self.device)
                n_tok = sum(len(self.train_items[i]["target_ids"]) for mb in st for i in mb)
                step_loss = 0.0
                for _ in st:
                    ls, _n = loss_sum(model, next(it), self.device, self.autocast)
                    (ls / n_tok).backward()
                    step_loss += float(ls.detach())
                torch.nn.utils.clip_grad_norm_(self.params, args.max_grad_norm)
                lr = self.optimizer.param_groups[0]["lr"]
                self.optimizer.step()
                self.scheduler.step()
                self.optimizer.zero_grad(set_to_none=True)
                self.global_step += 1
                done_in_epoch = si + 1
                ep = (epoch - 1) + done_in_epoch / len(steps)
                self.epochs_done = ep
                loss = step_loss / n_tok
                if not math.isfinite(loss):
                    raise SystemExit(f"[train] loss is {loss} at step {self.global_step}")
                mem = gpu_mem_mb(torch, self.device)
                self.train_log.writerow([self.tag, utc_iso(), self.global_step, f"{ep:.4f}", f"{loss:.6f}",
                                         f"{lr:.6g}", mem])
                self.train_log_f.flush()
                dt = time.time() - t0
                self.step_est = dt if self.global_step == 1 else 0.8 * self.step_est + 0.2 * dt
                mb = dt / len(st)
                self.micro_s = mb if self.global_step == 1 else 0.8 * self.micro_s + 0.2 * mb
                left = (self.deadline - time.time()) / 60
                log(f"step {self.global_step}/{self.total_steps} · epoch {ep:.3f} · loss {loss:.4f} · lr {lr:.3g} · "
                    f"mem {mem} MB · {dt:.1f}s · budget left {left:.1f}m")
            # drain/stop the loader workers before validation
            del it, loader
            if done_in_epoch == 0:
                break
            if done_in_epoch < len(steps):
                log(f"epoch {epoch} stopped after {done_in_epoch}/{len(steps)} steps ({self.stop_reason})")
                if (self.stop_reason == "time_budget" and not self.validated_now()
                        and time.time() + self.val_pass_estimate() + self.args.finalize_reserve_s < self.deadline):
                    self.evaluate((epoch - 1) + done_in_epoch / len(steps))  # partial epoch is a candidate too
                break
            ev = self.evaluate(float(epoch))
            if STOP["requested"]:
                self.stop_reason = "signal"
                break
            if not ev["complete"]:  # validation already hit the time limit: no time for another epoch
                self.stop_reason = "time_budget"
                break
        if self.best() is None and self.global_step and not self.validated_now():  # stopped before (signal / time)
            log("no checkpoint validated on every invoice yet — validating the current weights")
            self.evaluate(self.epochs_done)
        self.loop_t1 = time.time()

    # ---------------------------------------------------------------- outputs
    def config(self, status: str) -> dict:
        a, b = self.args, self.best()
        return {
            "tag": self.tag, "base_model": a.model, "base_model_commit": getattr(self, "model_commit", None),
            "method": "lora", "seed": self.seed,
            "epochs": a.epochs, "epochs_completed": round(self.epochs_done, 4),
            "batch_size": a.batch_size, "micro_batch_size": a.micro_batch_size,
            "grad_accum_steps": a.batch_size // a.micro_batch_size,
            "learning_rate": a.lr, "lr_scheduler": "linear warm-up then cosine",
            "warmup_steps": a.warmup_steps, "weight_decay": a.weight_decay, "max_grad_norm": a.max_grad_norm,
            "optimizer": "AdamW", "precision": "bf16" if self.device.type == "cuda" else "bf16 weights (cpu)",
            "gradient_checkpointing": True, "image_size": self.prompt["image_size"],
            "lora_rank": a.lora_rank, "lora_alpha": a.lora_alpha, "lora_dropout": a.lora_dropout,
            "lora_target_modules": LORA_TARGETS, "lora_scope": "language model only (vision tower frozen)",
            "trainable_params": getattr(self, "n_trainable", None),
            "gpus": 1 if self.device.type == "cuda" else 0, "gpu_name": self.gpu_name,
            "max_tokens": self.prompt["max_tokens"], "temperature": self.prompt["temperature"],
            "prompt_sha256": D.sha256_file(self.prompt_path),
            "dataset": D.DATASET_ID, "dataset_revision": a.dataset_revision,
            "train_examples": len(self.data["train"]), "val_examples": len(self.data["val"]),
            "hidden_manifest": {"path": self.data.get("manifest_path"),
                                "rows": self.data["overlap"].get("manifest_rows"),
                                "overlap": len(self.data["overlap"].get("hidden_overlap") or [])}
            if self.data["overlap"].get("manifest_checked") else None,
            "steps_per_epoch": getattr(self, "steps_per_epoch", None), "optimizer_steps": self.global_step,
            "max_minutes": a.max_minutes, "stop_reason": self.stop_reason if status != "running" else None,
            "selected_checkpoint": b["name"] if b else None,
            "selection": SELECTION_RULE.format(n=len(self.data["val"])),
            "selection_basis": "validation" if b else None,
            "best_epoch": b["epoch"] if b else None,
            "val_acc_all": b["acc_all"] if b else None, "val_loss": _round6(b["val_loss"]) if b else None,
            "val_complete": b["complete"] if b else None,
            "smoke": bool(a.smoke), "status": status,
            "started_utc": utc_iso(T_START), "finished_utc": utc_iso() if status != "running" else None,
            "versions": getattr(self, "versions", None),
        }

    def finalize(self) -> dict:
        b = self.best()
        if b is None:
            n = len(self.data["val"])
            why = ("no optimizer step was taken" if not self.global_step else
                   f"none of the {len(self.evals)} validation pass(es) covered all {n} invoices before "
                   f"{self.args.max_minutes:g} min − {self.args.finalize_reserve_s:g} s")
            msg = (f"no checkpoint was validated on all {n} validation invoices ({why}) — nothing packaged: "
                   f"no adapter.tar.gz, no model-card.json, no adapter installed. Validation is too slow for "
                   f"the time budget on this machine; see val_generations.jsonl / metrics.json under {self.paths.ckpt}")
            write_json(self.paths.out / "train-config.json", self.config("failed") | {"error": msg})
            print(f"[train] FAILED (exit {EXIT_NOT_VALIDATED}): {msg}", file=sys.stderr, flush=True)
            raise SystemExit(EXIT_NOT_VALIDATED)
        final = self.paths.final_adapter
        if final.exists():
            shutil.rmtree(final)
        final.mkdir(parents=True)
        for name in ("adapter_config.json", "adapter_model.safetensors"):
            shutil.copyfile(Path(b["dir"]) / name, final / name)
            (final / name).chmod(0o644)
        cfg = json.loads((final / "adapter_config.json").read_text(encoding="utf-8"))
        cfg["base_model_name_or_path"] = self.args.model
        cfg["inference_mode"] = True
        write_json(final / "adapter_config.json", cfg)
        write_text(final / "README.md", "\n".join([
            f"# LoRA adapter · {self.tag}", "",
            f"- base model: `{self.args.model}` · method: LoRA r={self.args.lora_rank} α={self.args.lora_alpha} "
            f"on {', '.join(LORA_TARGETS)} (language model only)",
            f"- selected checkpoint: `{b['name']}` (validation acc_all {b['acc_all']:.1f} · val_loss "
            f"{_round6(b['val_loss'])} · all {b['n']} validation invoices)",
            f"- seed {self.seed} · image_size {self.prompt['image_size']} · prompt: results/train/prompt.md", "",
            "```bash", f"vllm serve {self.args.model} --served-model-name base --enable-lora \\",
            "  --lora-modules trained=/root/hw/adapter --max-lora-rank 16", "```", ""]))
        info = check_adapter(final)
        log(f"adapter OK for vLLM: r={info['rank']} · {info['tensors']} tensors · {info['layers']} layers · "
            f"{info['modules']} · {info['dtype']}")
        tar_path = self.paths.weights / "adapter.tar.gz"
        make_tar(final, tar_path)
        sha, size = D.sha256_file(tar_path), tar_path.stat().st_size
        log(f"{tar_path} · {size:,} bytes · sha256 {sha}")
        if self.paths.install:
            install_adapter(final, self.paths.install)
            log(f"adapter installed at {self.paths.install} (vLLM --lora-modules trained={self.paths.install})")
        cfg_out = self.config("done")
        write_json(self.paths.out / "train-config.json", cfg_out)
        contents = [{"name": f"adapter/{p.name}", "sha256": D.sha256_file(p), "bytes": p.stat().st_size}
                    for p in sorted(final.iterdir()) if p.is_file()]
        card = {
            "tag": self.tag, "base_model": self.args.model,
            "train_seconds": round((self.loop_t1 or time.time()) - (self.loop_t0 or T_START), 1),
            "best_epoch": b["epoch"],
            "files": [{"name": "adapter.tar.gz", "sha256": sha, "bytes": size}],
            "method": "lora", "lora_rank": self.args.lora_rank, "seed": self.seed,
            "selected_checkpoint": b["name"],
            "selection_basis": "validation",
            "validation": {k: b[k] for k in ("n", "acc_all", "acc_invoice_no", "acc_invoice_date", "acc_gross",
                                              "bad_json", "not_generated", "complete")}
                          | {"val_loss": _round6(b["val_loss"])},
            "epochs": [{k: e[k] for k in ("name", "epoch", "step", "acc_all", "not_generated", "complete")}
                       | {"val_loss": _round6(e["val_loss"])} for e in self.evals],
            "wall_seconds": round(time.time() - T_START, 1), "stop_reason": self.stop_reason,
            "adapter_contents": contents,
            "serving": {"adapter_dir": str(self.paths.install) if self.paths.install else None,
                        "vllm": "--enable-lora --lora-modules trained=<adapter_dir> --max-lora-rank 16"},
        }
        write_json(self.paths.out / "model-card.json", card)
        write_curves(self.paths.out, self.tag, b)
        return card


def _round6(v: float | None) -> float | None:
    return None if v is None else round(v, 6)


# ======================================================================== commands

def resolve_args(args: argparse.Namespace) -> None:
    for k, (real, smoke) in DEFAULTS.items():
        if getattr(args, k) is None:
            setattr(args, k, smoke if args.smoke else real)
    if args.image_size is not None and not args.smoke:
        raise SystemExit("[train] --image-size is only for --smoke; the real run uses prompt.json image_size")
    if args.lora_rank > VLLM_MAX_LORA_RANK:
        raise SystemExit(f"[train] lora rank {args.lora_rank} > vLLM --max-lora-rank {VLLM_MAX_LORA_RANK}")


def identity(args: argparse.Namespace) -> tuple[str, int]:
    tag = args.tag or os.environ.get("STUDENT_TAG") or DEFAULT_TAG
    seed = args.seed if args.seed is not None else DEFAULT_SEED
    nonce = args.nonce or os.environ.get("NONCE")
    if nonce:
        s = seed_of_nonce(nonce)
        if args.seed is not None and args.seed != s:
            raise SystemExit(f"[train] --seed {args.seed} != seed of NONCE ({s})")
        if not tag.endswith("-" + nonce[:6]):
            raise SystemExit(f"[train] tag {tag} does not end with the nonce prefix {nonce[:6]}")
        seed = s
    if seed != DEFAULT_SEED:
        log(f"WARNING seed {seed} differs from this problem's SEED {DEFAULT_SEED}")
    return tag, seed


def prompt_for(args: argparse.Namespace) -> tuple[dict, Path]:
    path = Path(args.prompt or os.environ.get("PROMPT_PATH") or DEFAULT_PROMPT).expanduser()
    if not path.is_file():
        raise SystemExit(f"[train] prompt file {path} not found")
    prompt = load_prompt(path)
    if args.image_size is not None:  # smoke only (checked in resolve_args)
        prompt = {**prompt, "image_size": args.image_size}
    return prompt, path


def cmd_prepare(args: argparse.Namespace, paths: Paths) -> int:
    if not args.smoke:
        check_phase(paths, "setup", strict=False)
    tag, seed = identity(args)
    prompt, prompt_path = prompt_for(args)
    data = build_data(args, paths)
    sp = write_split(paths, data)
    dc = write_data_card(paths, data, prompt, args, seed, tag)
    t = time.time()
    D.resized_images(data["train"] + data["val"], prompt["image_size"], paths.images, workers=args.image_workers)
    log(f"resized image cache ready in {paths.images} ({time.time() - t:.1f}s)")
    from transformers import AutoProcessor

    proc = AutoProcessor.from_pretrained(args.model, revision=args.model_revision, token=hf_token())
    rendered = render_prompt_text(proc, prompt)
    first = data["val"][0] if data["val"] else data["train"][0]
    from PIL import Image

    enc = proc(text=[rendered], images=[Image.open(io.BytesIO(D.resize_jpeg(first["image"], prompt["image_size"])))],
               return_tensors="pt")
    n_img = int(enc["image_grid_thw"][0].prod()) // 4
    pm = write_prompt_md(paths, prompt, prompt_path, rendered, n_img, first["target_text"], tag)
    log(f"wrote {sp} · {dc} · {pm}")
    if args.export_val:
        export_val(Path(args.export_val).expanduser(), data["val"])
    if not args.no_model_download:
        from huggingface_hub import snapshot_download

        t = time.time()
        p = snapshot_download(args.model, revision=args.model_revision, token=hf_token())
        log(f"base model cached at {p} ({time.time() - t:.0f}s)")
    log("prepare done" + ("" if args.smoke else " · next: echo train > ~/hw/PHASE && python3 ai/train/train.py train"))
    return 0


def export_val(out: Path, val: Sequence[dict]) -> None:
    """Validation originals as <id>.jpg + truth.jsonl (format read by ai/eval/eval.py run --set val)."""
    out.mkdir(parents=True, exist_ok=True)
    lines = []
    for r in val:
        (out / f"{r['id']}.jpg").write_bytes(r["image"])
        lines.append(json.dumps({"id": r["id"], "sha256": r["sha256"], "truth": r["truth"],
                                 "ground_truth": r["ground_truth"]}, ensure_ascii=False))
    write_text(out / "truth.jsonl", "\n".join(lines) + "\n")
    log(f"exported {len(val)} validation images + truth.jsonl → {out}")


def cmd_train(args: argparse.Namespace, paths: Paths) -> int:
    if not args.smoke:
        check_phase(paths, "train", strict=not args.ignore_phase)
    tag, seed = identity(args)
    prompt, prompt_path = prompt_for(args)
    log(f"tag {tag} · seed {seed} · prompt {prompt_path} (image_size {prompt['image_size']} · max_tokens "
        f"{prompt['max_tokens']}) · out {paths.out} · budget {args.max_minutes:g} min from start")
    data = build_data(args, paths)
    check_split_file(paths, data)
    if not (paths.out / "DATA-CARD.md").is_file():
        write_data_card(paths, data, prompt, args, seed, tag)
    run = Run(args, paths, tag, seed, prompt, prompt_path, data)
    run.setup()
    if not (paths.out / "prompt.md").is_file():
        write_prompt_md(paths, prompt, prompt_path, run.prompt_text, run.image_tokens,
                        run.train_items[0]["target_text"], tag)
    for stale in (paths.out / "curves.png", paths.out / "model-card.json", paths.weights / "adapter.tar.gz"):
        stale.unlink(missing_ok=True)  # outputs of an earlier run must not pass for this one
    if paths.ckpt.exists():
        shutil.rmtree(paths.ckpt)
    write_json(paths.out / "train-config.json", run.config("running"))
    run.open_logs()

    def on_signal(signum, _frame):
        STOP["requested"] = True
        log(f"signal {signum}: stopping after the current step, then packaging the best epoch (repeat to abort)")
        signal.signal(signum, signal.default_int_handler if signum == signal.SIGINT else signal.SIG_DFL)

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    try:
        run.train()
    finally:
        run.close_logs()
    card = run.finalize()  # exits EXIT_NOT_VALIDATED if no checkpoint was validated on every invoice
    b = run.best()
    mins = (time.time() - T_START) / 60
    log(f"DONE in {mins:.1f} min ({run.stop_reason}) · {run.global_step} steps · selected {b['name']} · "
        f"val acc_all {b['acc_all']:.1f} · adapter.tar.gz sha256 {card['files'][0]['sha256'][:16]}…")
    if not args.smoke:
        log("next: echo eval > ~/hw/PHASE (vLLM: ai/serve/run_replica.sh uses ADAPTER_DIR, default /root/hw/adapter)")
    return 0


def cmd_curves(args: argparse.Namespace, paths: Paths) -> int:
    tag = args.tag or os.environ.get("STUDENT_TAG") or DEFAULT_TAG
    best = None
    card = paths.out / "model-card.json"
    if card.is_file():
        c = json.loads(card.read_text(encoding="utf-8"))
        best = {"name": c["selected_checkpoint"], "epoch": c["best_epoch"], "acc_all": c["validation"]["acc_all"]}
    p = write_curves(paths.out, tag, best)
    log(f"wrote {p}" if p else "nothing to plot")
    return 0 if p else 1


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("cmd", nargs="?", default="all", choices=["prepare", "train", "all", "curves", "check-adapter"])
    ap.add_argument("path", nargs="?", help="check-adapter: adapter folder")
    ap.add_argument("--smoke", action="store_true", help="4 train + 4 validation invoices, 2 short epochs, ~/hw/smoke")
    ap.add_argument("--out", help="results dir (default ~/hw/results/train · smoke ~/hw/smoke/results/train)")
    ap.add_argument("--work-dir", help="checkpoints + image cache (default ~/hw/work/train)")
    ap.add_argument("--adapter-dir", help="where to install the selected adapter (default $ADAPTER_DIR or ~/hw/adapter)")
    ap.add_argument("--no-install", action="store_true", help="do not copy the adapter to --adapter-dir")
    ap.add_argument("--tag", help=f"machine tag (default $STUDENT_TAG or {DEFAULT_TAG})")
    ap.add_argument("--seed", type=int, help=f"default {DEFAULT_SEED}")
    ap.add_argument("--nonce", help="optional: derive/check the seed from the nonce (or $NONCE)")
    ap.add_argument("--prompt", help="prompt.json (default ai/common/prompt.json or $PROMPT_PATH)")
    ap.add_argument("--hidden-manifest", help="hidden_eval/manifest.csv for the K6 overlap check")
    ap.add_argument("--allow-missing-manifest", action="store_true")
    ap.add_argument("--dataset-revision", default=D.DATASET_REVISION)
    ap.add_argument("--model", default=BASE_MODEL)
    ap.add_argument("--model-revision", default=None)
    ap.add_argument("--epochs", type=int)
    ap.add_argument("--batch-size", type=int, help="samples per optimizer step (default 8)")
    ap.add_argument("--micro-batch-size", type=int, help="samples per forward pass (default 2)")
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--warmup-steps", type=int)
    ap.add_argument("--weight-decay", type=float, default=0.0)
    ap.add_argument("--max-grad-norm", type=float, default=1.0)
    ap.add_argument("--lora-rank", type=int, default=16)
    ap.add_argument("--lora-alpha", type=int, default=32)
    ap.add_argument("--lora-dropout", type=float, default=0.05)
    ap.add_argument("--max-minutes", type=float, help="whole `train` command ends within this (default 50)")
    ap.add_argument("--val-estimate-s", type=float, default=180.0, help="least time kept for a validation pass until one is measured (the conservative "
                    "estimate from the training step time is kept when larger)")
    ap.add_argument("--finalize-reserve-s", type=float, default=90.0)
    ap.add_argument("--eval-batch-size", type=int, default=4)
    ap.add_argument("--gen-batch-size", type=int, default=10)
    ap.add_argument("--num-workers", type=int)
    ap.add_argument("--image-workers", type=int, default=8)
    ap.add_argument("--device", help="default cuda:0 (cpu only with --smoke or --allow-cpu)")
    ap.add_argument("--allow-cpu", action="store_true")
    ap.add_argument("--image-size", type=int, help="smoke only: override prompt.json image_size")
    ap.add_argument("--limit-train", type=int)
    ap.add_argument("--limit-val", type=int)
    ap.add_argument("--ignore-phase", action="store_true")
    ap.add_argument("--no-model-download", action="store_true", help="prepare: skip pre-downloading the base model")
    ap.add_argument("--export-val", help="prepare: also write validation <id>.jpg + truth.jsonl to this dir")
    return ap


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    resolve_args(args)
    paths = Paths(args)
    if args.cmd == "check-adapter":
        if not args.path:
            raise SystemExit("usage: train.py check-adapter <adapter dir>")
        print(json.dumps(check_adapter(Path(args.path)), indent=2))
        return 0
    if args.cmd == "curves":
        return cmd_curves(args, paths)
    if args.cmd == "prepare":
        return cmd_prepare(args, paths)
    if args.cmd == "train":
        return cmd_train(args, paths)
    rc = cmd_prepare(args, paths)
    return rc or cmd_train(args, paths)


if __name__ == "__main__":
    sys.exit(main())
