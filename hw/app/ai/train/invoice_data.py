"""Dataset side of the LoRA training (B08): katanaml-org/invoices-donut-data-v1, train + validation only.

* Only the parquet files of split `train` (425) and `validation` (50) are listed and downloaded.
  The `test` split (26 invoices = the hidden set) is never downloaded or read.
* ids follow the dataset row order: `train_000` … `train_424`, `val_000` … `val_049`.
  sha256 = sha256 of the original JPEG bytes stored in the parquet (`image.bytes`), which is the
  file the dataset ships · `split.json` = {"train": [{"id", "sha256"}], "val": [...]}.
* `gt_parse` comes in several shapes in this dataset, all handled by `normalize_gt`:
  nested `{"header", "items", "summary"}` (most rows) · flat (all keys on one level) ·
  wrapped in a `"None"` key · a nested row whose summary total sits in an extra `"None"` dict ·
  `summary.item_gross_worth` written instead of `summary.total_gross_worth`.
* Training target = one JSON object with the 7 keys of the serving answer, in serving order:
  {"invoice_no", "invoice_date", "seller", "client", "net", "vat", "gross"} (amounts as printed).
* Truth (for acc_all) = ai/common/answer.py `truth_from_gt` applied to the normalized gt.

Needs pyarrow · Pillow · huggingface_hub (no torch) · ai/common must be importable (see `_common`).
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

AI_DIR = Path(__file__).resolve().parents[1]
COMMON_DIR = AI_DIR / "common"
if str(COMMON_DIR) not in sys.path:
    sys.path.insert(0, str(COMMON_DIR))

import answer as answer_lib  # noqa: E402  (ai/common/answer.py · B04)

DATASET_ID = "katanaml-org/invoices-donut-data-v1"
DATASET_LICENSE = "MIT"
# Pinned commit of the dataset repo (last change 2023-05-09) so ids/sha256 never move.
DATASET_REVISION = "d2cde298e79c94fb05bc320999deb4b7889b0464"
# Parquet names at DATASET_REVISION (used only if listing the repo fails).
KNOWN_FILES = {
    "train": ["data/train-00000-of-00001-a5c51039eab2980a.parquet"],
    "validation": ["data/validation-00000-of-00001-b8a5c4a6237baf25.parquet"],
}
# key used in split.json / ids → (dataset split name, id prefix, expected count)
SPLITS = {"train": ("train", "train", 425), "val": ("validation", "val", 50)}
FORBIDDEN_SPLIT = "test"
_PARQUET_RE = re.compile(r"^data/(?P<split>[A-Za-z0-9_]+)-\d{5}-of-\d{5}(?:-[0-9a-f]+)?\.parquet$")

HEADER_KEYS = ("invoice_no", "invoice_date", "seller", "client", "seller_tax_id", "client_tax_id", "iban")
SUMMARY_KEYS = ("total_net_worth", "total_vat", "total_gross_worth")
TARGET_KEYS = ("invoice_no", "invoice_date", "seller", "client", "net", "vat", "gross")
AMOUNT_SOURCE = {"net": "total_net_worth", "vat": "total_vat", "gross": "total_gross_worth"}

JPEG_QUALITY = 90  # DESIGN §5.2 · same as web (sharp) · eval/loadgen (Pillow)


# ------------------------------------------------------------------ small helpers

def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def make_id(split_key: str, index: int) -> str:
    prefix = SPLITS[split_key][1]
    return f"{prefix}_{index:03d}"


# ------------------------------------------------------------------ download (train + validation only)

def split_files(revision: str = DATASET_REVISION, token: str | None = None) -> dict[str, list[str]]:
    """Repo file names of the train and validation parquet shards (test is filtered out here)."""
    wanted = {SPLITS[k][0] for k in SPLITS}
    try:
        from huggingface_hub import HfApi

        names = HfApi().list_repo_files(DATASET_ID, repo_type="dataset", revision=revision, token=token)
    except Exception as e:  # network hiccup → fall back to the names known for the pinned revision
        if revision != DATASET_REVISION:
            raise
        print(f"[data] list_repo_files failed ({type(e).__name__}: {e}); using known file names", flush=True)
        return {k: list(v) for k, v in KNOWN_FILES.items()}
    out: dict[str, list[str]] = {s: [] for s in sorted(wanted)}
    for name in names:
        m = _PARQUET_RE.match(name)
        if m and m.group("split") in wanted:
            out[m.group("split")].append(name)
    for s, files in out.items():
        if not files:
            raise SystemExit(f"[data] no parquet file for split {s!r} in {DATASET_ID}@{revision}")
        files.sort()
    return out


def download_split(split_key: str, revision: str = DATASET_REVISION, token: str | None = None,
                   files: Mapping[str, list[str]] | None = None) -> list[dict]:
    """Download the parquet shard(s) of one split → [{"repo_file", "path", "sha256", "bytes"}]."""
    from huggingface_hub import hf_hub_download

    hf_split = SPLITS[split_key][0]
    assert hf_split != FORBIDDEN_SPLIT
    names = (files or split_files(revision, token))[hf_split]
    out = []
    for name in names:
        if f"/{FORBIDDEN_SPLIT}-" in name:  # belt and braces: never touch the test split
            raise SystemExit(f"[data] refusing to download {name}")
        path = hf_hub_download(DATASET_ID, filename=name, repo_type="dataset", revision=revision, token=token)
        out.append({"repo_file": name, "path": path, "sha256": sha256_file(path), "bytes": Path(path).stat().st_size})
    return out


def read_records(split_key: str, parquet_paths: Sequence[str | Path], limit: int | None = None) -> list[dict]:
    """Rows of one split in dataset order → records with id, sha256, original image bytes and gt."""
    import pyarrow.parquet as pq

    records: list[dict] = []
    for path in parquet_paths:
        table = pq.read_table(path, columns=["image", "ground_truth"])
        for row in table.to_pylist():
            if limit is not None and len(records) >= limit:
                break
            img = row["image"] or {}
            data = img.get("bytes")
            if not data:
                raise SystemExit(f"[data] {split_key} row {len(records)} has no embedded image bytes")
            i = len(records)
            records.append({
                "id": make_id(split_key, i),
                "split": split_key,
                "index": i,
                "source": img.get("path") or "",
                "sha256": sha256_bytes(data),
                "image": data,
                "ground_truth": row["ground_truth"],
            })
    return records


# ------------------------------------------------------------------ ground truth → target / truth

def _present(v: Any) -> bool:
    return v is not None and not (isinstance(v, str) and v.strip() == "")


def normalize_gt(gt: Any) -> tuple[dict, dict, list[str]]:
    """Dataset `ground_truth` (JSON text or dict, with or without `gt_parse`) → (header, summary, notes).

    Precedence: explicit `header`/`summary` dicts → top-level (flat) keys → the `"None"` wrapper.
    Inside an explicit summary, `item_gross_worth` is taken as the total when `total_gross_worth`
    is missing (annotation slip; outside a summary that key is a line item and is ignored).
    """
    if isinstance(gt, (str, bytes)):
        gt = json.loads(gt)
    if isinstance(gt, dict) and isinstance(gt.get("gt_parse"), dict):
        gt = gt["gt_parse"]
    if not isinstance(gt, dict):
        return {}, {}, ["not-an-object"]
    header: dict = {}
    summary: dict = {}
    notes: list[str] = []

    def absorb(src: Mapping) -> int:
        """Copy the keys still missing from `src` (nested dicts first, then flat keys) → how many."""
        got = 0
        h, s = src.get("header"), src.get("summary")
        if isinstance(h, dict):
            for k in HEADER_KEYS:
                if k not in header and _present(h.get(k)):
                    header[k] = h[k]
                    got += 1
        if isinstance(s, dict):
            for k in SUMMARY_KEYS:
                if k not in summary and _present(s.get(k)):
                    summary[k] = s[k]
                    got += 1
            if "total_gross_worth" not in summary and _present(s.get("item_gross_worth")):
                summary["total_gross_worth"] = s["item_gross_worth"]
                notes.append("summary.item_gross_worth")
                got += 1
        for keys, dst in ((HEADER_KEYS, header), (SUMMARY_KEYS, summary)):
            for k in keys:
                if k not in dst and _present(src.get(k)):
                    dst[k] = src[k]
                    got += 1
        return got

    nested = isinstance(gt.get("header"), dict) or isinstance(gt.get("summary"), dict)
    top = absorb(gt)
    wrapped = gt.get("None")
    extra = absorb(wrapped) if isinstance(wrapped, dict) else 0
    if nested:
        notes.insert(0, "nested")
    elif top:
        notes.insert(0, "flat")
    elif extra:
        notes.insert(0, "None-wrapped")
    else:
        notes.insert(0, "empty")
    if extra and (nested or top):
        notes.append("None-extra")
    return header, summary, notes


def _amount_text(v: Any) -> str | None:
    if not _present(v):
        return None
    return answer_lib.text_field(v)  # JS String(v).trim() semantics, empty → None


def target_of(header: Mapping, summary: Mapping) -> dict:
    """The 7-key answer the model is trained to print (header text trimmed · amounts as printed)."""
    t = {k: answer_lib.text_field(header.get(k)) if _present(header.get(k)) else None
         for k in ("invoice_no", "invoice_date", "seller", "client")}
    for k, src in AMOUNT_SOURCE.items():
        t[k] = _amount_text(summary.get(src))
    return {k: t[k] for k in TARGET_KEYS}


def target_text(target: Mapping) -> str:
    """Exact assistant text (same layout as DESIGN §5.3: `{"invoice_no": "…", …}`)."""
    return json.dumps({k: target[k] for k in TARGET_KEYS}, ensure_ascii=False)


def truth_of(header: Mapping, summary: Mapping) -> dict:
    """Truth in `answer` form via B04's truth_from_gt (on the normalized shape)."""
    return answer_lib.truth_from_gt({"header": dict(header), "summary": dict(summary)})


def annotate(records: Iterable[dict]) -> list[dict]:
    """Add target / target_text / truth / gt_notes to each record and self-check the round trip."""
    out = []
    for r in records:
        header, summary, notes = normalize_gt(r["ground_truth"])
        tgt = target_of(header, summary)
        txt = target_text(tgt)
        truth = truth_of(header, summary)
        parsed = answer_lib.parse_fields(txt)  # what the serving side makes of this exact text
        if parsed != truth:
            raise SystemExit(f"[data] {r['id']}: target text does not parse back to the truth\n {txt}\n {parsed}\n {truth}")
        out.append({**r, "target": tgt, "target_text": txt, "truth": truth, "gt_notes": notes})
    return out


# ------------------------------------------------------------------ images

def resize_jpeg(data: bytes, image_size: int, quality: int = JPEG_QUALITY) -> bytes:
    """Long side → image_size (Lanczos, aspect kept) → RGB JPEG quality 90.

    Same rule as ai/eval/hwclient.prepare_image and web/lib/image.ts (DESIGN §5.2), so the model
    sees in training exactly the kind of image it gets at serving time.
    """
    from PIL import Image

    with Image.open(io.BytesIO(data)) as im:
        im = im.convert("RGB")
        w, h = im.size
        scale = image_size / max(w, h)
        size = (max(1, round(w * scale)), max(1, round(h * scale)))
        if size != (w, h):
            im = im.resize(size, Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=quality)
        return buf.getvalue()


def resized_images(records: Sequence[dict], image_size: int, cache_dir: Path | None = None,
                   workers: int = 8) -> dict[str, bytes]:
    """id → resized JPEG bytes (cached on disk as <cache_dir>/<image_size>/<id>_<sha12>.jpg)."""
    cdir = Path(cache_dir) / str(image_size) if cache_dir else None
    if cdir:
        cdir.mkdir(parents=True, exist_ok=True)

    def one(r: dict) -> tuple[str, bytes]:
        path = cdir / f"{r['id']}_{r['sha256'][:12]}.jpg" if cdir else None
        if path is not None and path.is_file():
            return r["id"], path.read_bytes()
        data = resize_jpeg(r["image"], image_size)
        if path is not None:
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
        return r["id"], data

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        return dict(pool.map(one, records))


def image_size_of(data: bytes) -> tuple[int, int]:
    from PIL import Image

    with Image.open(io.BytesIO(data)) as im:
        return im.size


# ------------------------------------------------------------------ split.json · hidden manifest

def split_json(train: Sequence[dict], val: Sequence[dict]) -> dict:
    return {"train": [{"id": r["id"], "sha256": r["sha256"]} for r in train],
            "val": [{"id": r["id"], "sha256": r["sha256"]} for r in val]}


def read_manifest(path: str | Path) -> list[dict]:
    """hidden_eval/manifest.csv → [{"id", "sha256"}] (sha256 lower-case, validated)."""
    rows = []
    with open(path, newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
            sha = row.get("sha256", "").lower()
            if not re.fullmatch(r"[0-9a-f]{64}", sha):
                raise SystemExit(f"[data] {path}: bad sha256 for id {row.get('id')!r}")
            rows.append({"id": row.get("id", ""), "sha256": sha})
    if not rows:
        raise SystemExit(f"[data] {path}: empty manifest")
    return rows


def overlap_report(train: Sequence[dict], val: Sequence[dict], manifest: Sequence[dict] | None) -> dict:
    """Duplicates inside/between train and val, and any item whose sha256 is in the hidden manifest."""
    def dups(rs: Sequence[dict]) -> list[str]:
        c = Counter(r["sha256"] for r in rs)
        return sorted(r["id"] for r in rs if c[r["sha256"]] > 1)

    tv = {r["sha256"] for r in train} & {r["sha256"] for r in val}
    rep = {
        "train_dup_ids": dups(train),
        "val_dup_ids": dups(val),
        "train_val_shared_ids": sorted(r["id"] for r in list(train) + list(val) if r["sha256"] in tv),
        "manifest_checked": manifest is not None,
        "manifest_rows": len(manifest) if manifest is not None else 0,
        "hidden_overlap": [],
    }
    if manifest is not None:
        hidden = {m["sha256"]: m["id"] for m in manifest}
        rep["hidden_overlap"] = [{"id": r["id"], "hidden_id": hidden[r["sha256"]], "sha256": r["sha256"]}
                                 for r in list(train) + list(val) if r["sha256"] in hidden]
    return rep


# ------------------------------------------------------------------ DATA-CARD numbers

def _gross_bucket(c: int | None) -> str:
    if c is None:
        return "null"
    if c <= 0:
        return "≤ 0"
    if c < 100_000:
        return "< $1,000"
    if c < 1_000_000:
        return "$1,000 – $9,999.99"
    return "≥ $10,000 (R2)"


def describe(records: Sequence[dict]) -> dict:
    """Counts per field / status / shape for DATA-CARD.md (records must be annotated)."""
    import rules as rules_lib  # ai/common/rules.py (B04)

    n = len(records)
    fields = Counter()
    for r in records:
        for k in TARGET_KEYS:
            if r["target"][k] is not None:
                fields[k] += 1
    statuses = Counter(rules_lib.status_of_answer(r["truth"]) for r in records)
    m_dist = Counter(answer_lib.missing_count(r["truth"]) for r in records)
    d_alert = sum(1 for r in records if (answer_lib.diff_cents(r["truth"]) or 0) > 1)
    shapes = Counter("+".join(r["gt_notes"]) or "-" for r in records)
    gross = Counter(_gross_bucket(r["truth"]["gross_c"]) for r in records)
    years = Counter()
    for r in records:
        d = r["truth"]["invoice_date"] or ""
        m = re.search(r"(\d{4})\s*$", d)
        years[m.group(1)[:3] + "0s" if m else "other/null"] += 1
    gross_fmt = Counter(re.sub(r"\d", "9", r["target"]["gross"]) if r["target"]["gross"] else "null" for r in records)
    sizes = Counter("×".join(map(str, image_size_of(r["image"]))) for r in records)
    bytes_ = [len(r["image"]) for r in records]
    return {
        "n": n,
        "fields_present": {k: fields[k] for k in TARGET_KEYS},
        "acc_fields_present": sum(1 for r in records if r["truth"]["invoice_no"] is not None
                                  and r["truth"]["invoice_date"] is not None and r["truth"]["gross_c"] is not None),
        "status": {s: statuses.get(s, 0) for s in ("OK", "WARN", "ALERT", "INVALID")},
        "m": dict(sorted(m_dist.items())),
        "d_gt_1": d_alert,
        "shapes": dict(shapes.most_common()),
        "gross_bucket": dict(gross.most_common()),
        "decades": dict(sorted(years.items())),
        "gross_formats": dict(gross_fmt.most_common(6)),
        "image_sizes": dict(sizes.most_common()),
        "image_bytes_min": min(bytes_) if bytes_ else 0,
        "image_bytes_max": max(bytes_) if bytes_ else 0,
    }
