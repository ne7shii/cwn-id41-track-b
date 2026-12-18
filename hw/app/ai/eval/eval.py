#!/usr/bin/env python3
"""Quality run for InvoiceFlow track B (README-hw "การวัดคุณภาพบนชุดวัดผลลับ", problem §6).

Sends every item to NGINX at http://127.0.0.1:8080 (never an upstream directly), in ORDER,
1 request per item, 4 in flight, temperature 0, max_tokens 256, logprobs top-1, no stream,
60 s timeout and **no retry**. Failed items keep their line with answer = null.

  # C2 · hidden set → results/quality/{baseline_predictions,predictions}.jsonl
  python3 ai/eval/eval.py run --set hidden --model both --nonce $HW_NONCE \\
      --inputs /root/hw/hidden_eval            # manifest.csv inside (id, sha256)

  # M3 · validation → results/train/val_predictions.jsonl (baseline + trained rows, with truth)
  python3 ai/eval/eval.py prepare-val --split-json /root/hw/results/train/split.json --out-dir /root/hw/data/val
  python3 ai/eval/eval.py run --set val --model both --nonce $HW_NONCE --inputs /root/hw/data/val

  # SCORE (problem §6: acc_invoice_no · acc_invoice_date · acc_gross · acc_all, 1 decimal)
  python3 ai/eval/eval.py score /root/hw/results/train/val_predictions.jsonl

Model labels: "baseline" → served model "base" (no adapter) · "trained" → served model "trained".
raw = {"text", "logprobs" (tokens of the gross value), "completion_tokens"} and answer come from
ai/common/answer.py, the same conversion the web uses.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hwclient as hc  # noqa: E402  (also puts ai/common on sys.path)
from answer import BadJson, parse_completion, score  # noqa: E402

# Host fix (not agent · 2026-12-18): `answer.truth_from_gt` only reads the nested {header, summary} shape,
# so validation rows whose gt_parse is flat or wrapped in a "None" key (val_001 · val_029) got an all-null
# truth and both models were scored wrong on them. Use the training code's normalizer (handles every
# shape of this dataset) so M3 scores against the same truth that train.py validates with.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "train"))
import invoice_data  # noqa: E402


def truth_from_gt(gt):
    header, summary, _notes = invoice_data.normalize_gt(gt)
    return invoice_data.truth_of(header, summary)

EMPTY_RAW = {"text": "", "logprobs": [], "completion_tokens": None}
HIDDEN_OUT = {"baseline": "baseline_predictions.jsonl", "trained": "predictions.jsonl"}


# ---------------------------------------------------------------- one request

async def call_once(session, url: str, body: bytes, headers: dict, timeout_s: float) -> dict:
    """POST once (no retry) → {"status", "request_id", "x_upstream", "body", "error", "t_send", "t_recv"}."""
    import aiohttp

    st: dict = {"status": 0, "request_id": None, "x_upstream": None, "body": None, "error": None}

    async def go():
        async with session.post(url, data=body, headers=headers) as resp:
            st["status"] = resp.status
            st["request_id"] = hc.header(resp.headers, "X-Request-Id")
            st["x_upstream"] = hc.header(resp.headers, "X-Upstream")
            st["body"] = await resp.read()

    t_send = time.time()
    try:
        await asyncio.wait_for(go(), timeout_s)
    except asyncio.TimeoutError:
        st["status"], st["error"] = 0, f"timeout: no complete response in {timeout_s:g} s"
    except aiohttp.ClientError as e:
        if st["request_id"] is None and st["body"] is None and st["status"] == 0:
            st["error"] = f"connect: {type(e).__name__}: {e}"
        else:
            st["error"] = f"read: {type(e).__name__}: {e}"
    except OSError as e:
        st["status"], st["error"] = 0, f"connect: {type(e).__name__}: {e}"
    st["t_send"], st["t_recv"] = t_send, time.time()
    return st


def to_record(st: dict, tag: str, item_id: str, label: str) -> dict:
    raw, answer, error = dict(EMPTY_RAW), None, st["error"]
    if error is None and st["status"] != 200:
        snippet = (st["body"] or b"")[:300].decode("utf-8", "replace").replace("\n", " ")
        error = f"http_{st['status']}: {snippet}".rstrip(": ")
    elif error is None:
        try:
            resp = json.loads(st["body"])
        except (ValueError, UnicodeDecodeError):
            error = "bad_response: body is not JSON"
        else:
            try:
                parsed = parse_completion(resp)
                raw, answer = parsed["raw"], parsed["answer"]
            except BadJson as e:
                raw = e.raw if isinstance(getattr(e, "raw", None), dict) else raw
                error = str(e) if str(e).startswith("bad_json") else f"bad_json: {e}"
    return {
        "tag": tag,
        "id": item_id,
        "model": label,
        "request_id": st["request_id"],
        "x_upstream": st["x_upstream"],
        "t_send": hc.iso_ms(st["t_send"]),
        "t_recv": hc.iso_ms(st["t_recv"]),
        "status": st["status"],
        "raw": raw,
        "answer": answer,
        "error": error,
    }


# ---------------------------------------------------------------- one model over the set

async def run_model(args, prompt: dict, label: str, order: list[str], inputs: dict[str, Path],
                    truth: dict[str, dict] | None) -> list[dict]:
    import aiohttp

    model = hc.MODEL_NAMES[label]
    hc.log(f"[eval] {label}: encoding {len(order)} images (image_size={prompt['image_size']}) …")
    bodies = hc.build_bodies(prompt, model, {i: inputs[i] for i in order}, stream=False)
    url = args.base_url.rstrip("/") + "/v1/chat/completions"
    results: list[dict | None] = [None] * len(order)
    queue: asyncio.Queue = asyncio.Queue()
    for idx, item_id in enumerate(order):
        queue.put_nowait((idx, item_id))
    done = 0

    async def worker(session):
        nonlocal done
        while True:
            try:
                idx, item_id = queue.get_nowait()
            except asyncio.QueueEmpty:
                return
            hdrs = hc.request_headers(args.api_key, inputs[item_id].name)
            st = await call_once(session, url, bodies[item_id], hdrs, args.timeout)
            rec = to_record(st, args.tag, item_id, label)
            if truth is not None:
                rec["truth"] = truth[item_id]
            results[idx] = rec
            done += 1
            flag = "ok" if rec["error"] is None else rec["error"][:60]
            hc.log(f"[eval] {label} {done}/{len(order)} {item_id} status={rec['status']} "
                   f"up={rec['x_upstream']} {flag}")

    conn = aiohttp.TCPConnector(limit=args.concurrency, force_close=True)
    async with aiohttp.ClientSession(connector=conn, timeout=aiohttp.ClientTimeout(total=None),
                                     read_bufsize=1 << 20) as session:
        await asyncio.gather(*(worker(session) for _ in range(args.concurrency)))
    return [r for r in results if r is not None]


async def preflight(args) -> None:
    """GET /v1/models through NGINX: checks key + that base and trained are served."""
    import aiohttp

    url = args.base_url.rstrip("/") + "/v1/models"
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=10)) as s:
            async with s.get(url, headers={"Authorization": f"Bearer {args.api_key}"}) as r:
                text = await r.text()
                if r.status != 200:
                    raise SystemExit(f"preflight {url} → HTTP {r.status}: {text[:200]}")
                names = {m.get("id") for m in json.loads(text).get("data", [])}
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
        raise SystemExit(f"preflight {url} failed: {type(e).__name__}: {e}") from None
    missing = {"base", "trained"} - names
    if missing:
        raise SystemExit(f"preflight: served models {sorted(names)} lack {sorted(missing)}")


# ---------------------------------------------------------------- inputs per set

def read_truth(path: Path) -> tuple[list[dict], dict[str, dict]]:
    """truth.jsonl (or its dir) lines {"id", "truth"|"ground_truth", "sha256"?} → (manifest rows, truth by id)."""
    if path.is_dir():
        path = path / "truth.jsonl"
    if not path.is_file():
        raise SystemExit(f"{path} not found (create it with: eval.py prepare-val)")
    manifest, truth = [], {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        t = row.get("truth")
        if t is None:
            t = truth_from_gt(row["ground_truth"])
        manifest.append({"id": str(row["id"]), "sha256": row.get("sha256", "")})
        truth[str(row["id"])] = t
    if len(truth) != len(manifest):
        raise SystemExit(f"{path}: duplicate ids")
    return manifest, truth


def write_jsonl(path: Path, rows: list[dict], force: bool) -> None:
    if path.exists() and not force:
        raise SystemExit(f"{path} exists — refusing to overwrite (pass --force)")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    tmp.replace(path)
    hc.log(f"[eval] wrote {len(rows)} lines → {path}")


def cmd_run(args) -> int:
    args.tag = hc.tag_from_env(args.tag)
    args.api_key = hc.api_key_from_env(args.api_key)
    nonce = hc.nonce_from_env(args.nonce, args.tag)
    if args.base_url.rstrip("/") != hc.DEFAULT_BASE_URL:
        hc.log(f"[eval] WARNING: base URL {args.base_url} is not {hc.DEFAULT_BASE_URL} (README-hw requires NGINX there)")
    prompt = hc.load_prompt(args.prompt)
    labels = ["baseline", "trained"] if args.model == "both" else [args.model]

    if args.set == "hidden":
        inputs_dir = Path(args.inputs or hc.DEFAULT_HIDDEN_DIR)
        manifest = hc.read_manifest(Path(args.manifest or inputs_dir / "manifest.csv"))
        truth = None
    else:
        inputs_dir = Path(args.inputs or hc.DEFAULT_HW_DIR / "data" / "val")
        manifest, truth = read_truth(inputs_dir)
    inputs = hc.resolve_inputs(inputs_dir, manifest, verify=not args.no_verify)
    order = hc.order_of(nonce, [r["id"] for r in manifest])

    if args.set == "hidden":
        out_dir = Path(args.out_dir or hc.DEFAULT_QUALITY_DIR)
        outs = {lb: Path(args.out) if args.out else out_dir / HIDDEN_OUT[lb] for lb in labels}
        if args.out and len(labels) > 1:
            raise SystemExit("--out takes one model; use --out-dir with --model both")
    else:
        out = Path(args.out or Path(args.out_dir or hc.DEFAULT_TRAIN_DIR) / "val_predictions.jsonl")
        outs = {lb: out for lb in labels}
    for p in set(outs.values()):
        if p.exists() and not args.force:
            raise SystemExit(f"{p} exists — refusing to overwrite (pass --force)")

    hc.log(f"[eval] set={args.set} n={len(order)} models={labels} url={args.base_url} "
           f"prompt={prompt['_path']} first ORDER ids={order[:3]}")
    asyncio.run(preflight(args))
    all_rows: dict[str, list[dict]] = {}
    for lb in labels:
        all_rows[lb] = asyncio.run(run_model(args, prompt, lb, order, inputs, truth))
        if args.set == "hidden":
            write_jsonl(outs[lb], all_rows[lb], args.force)
        report(lb, all_rows[lb], truth is not None)
    if args.set == "val":
        write_jsonl(outs[labels[0]], [r for lb in labels for r in all_rows[lb]], args.force)
    return 0


# ---------------------------------------------------------------- scoring

def report(label: str, rows: list[dict], has_truth: bool) -> dict:
    errs = [r for r in rows if r.get("answer") is None]
    out = {"model": label, "n": len(rows), "errors": len(errs)}
    if has_truth:
        out.update(score([(r.get("answer"), r["truth"]) for r in rows]))
    hc.log("[eval] " + json.dumps(out, ensure_ascii=False))
    return out


def cmd_score(args) -> int:
    truth_by_id = None
    if args.truth:
        _, truth_by_id = read_truth(Path(args.truth))
    result: dict = {}
    for path in args.files:
        by_model: dict[str, list[dict]] = {}
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            if line.strip():
                r = json.loads(line)
                by_model.setdefault(r.get("model", "?"), []).append(r)
        per_file: dict = {}
        for label, rows in by_model.items():
            ids = [r["id"] for r in rows]
            entry = {"n": len(rows), "errors": sum(1 for r in rows if r.get("answer") is None)}
            if len(set(ids)) != len(ids):
                entry["warning"] = "duplicate ids"
            pairs = []
            for r in rows:
                t = r.get("truth") if truth_by_id is None else truth_by_id.get(r["id"])
                if t is not None:
                    pairs.append((r.get("answer"), t))
            if pairs and len(pairs) == len(rows):
                entry.update(score(pairs))
            elif pairs:
                entry["note"] = f"truth for {len(pairs)}/{len(rows)} rows only — not scored"
            else:
                entry["note"] = "no truth available (hidden set is scored by hw_checker)"
            per_file[label] = entry
        b, t = per_file.get("baseline", {}), per_file.get("trained", {})
        if b.get("acc_all") is not None and t.get("acc_all") is not None:
            per_file["delta_acc_all"] = round(t["acc_all"] - b["acc_all"], 1)
        result[str(path)] = per_file
    text = json.dumps(result, ensure_ascii=False, indent=2)
    print(text)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    return 0


# ---------------------------------------------------------------- validation export

def cmd_prepare_val(args) -> int:
    """Export the public validation split as <id>.jpg + truth.jsonl, ids taken from split.json."""
    import hashlib

    from datasets import Image as HFImage, load_dataset

    ds = load_dataset(args.dataset, split=args.split)
    ds = ds.cast_column("image", HFImage(decode=False))
    blobs, gts = [], []
    for row in ds:
        img = row["image"]
        data = img.get("bytes") or Path(img["path"]).read_bytes()
        blobs.append(data)
        gts.append(row["ground_truth"])
    shas = [hashlib.sha256(b).hexdigest() for b in blobs]

    split_path = Path(args.split_json) if args.split_json else hc.DEFAULT_TRAIN_DIR / "split.json"
    if split_path.is_file():
        val = json.loads(split_path.read_text(encoding="utf-8"))["val"]
        by_sha = {v["sha256"].lower(): str(v["id"]) for v in val}
        ids = [by_sha.get(s) for s in shas]
        if all(ids) and len(set(ids)) == len(ids) == len(val):
            hc.log(f"[prepare-val] matched all {len(ids)} images to {split_path} by sha256")
        elif len(val) == len(blobs):
            hc.log(f"[prepare-val] WARNING sha256 of the raw images does not match {split_path}; "
                   f"using split.json order (same length {len(val)})")
            ids = [str(v["id"]) for v in val]
        else:
            raise SystemExit(f"{split_path}: val has {len(val)} entries, dataset split has {len(blobs)}")
    else:
        hc.log(f"[prepare-val] WARNING {split_path} not found — ids = first 12 hex of sha256")
        ids = [s[:12] for s in shas]

    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    lines = []
    for item_id, data, sha, gt in zip(ids, blobs, shas, gts):
        ext = ".png" if data[:8] == b"\x89PNG\r\n\x1a\n" else ".jpg"
        (out / f"{item_id}{ext}").write_bytes(data)
        lines.append(json.dumps({"id": item_id, "sha256": sha, "truth": truth_from_gt(gt),
                                 "ground_truth": gt}, ensure_ascii=False))
    (out / "truth.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")
    hc.log(f"[prepare-val] wrote {len(lines)} images + truth.jsonl → {out}")
    return 0


# ---------------------------------------------------------------- CLI

def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    r = sub.add_parser("run", help="send the set through NGINX and write predictions")
    r.add_argument("--set", choices=["hidden", "val"], required=True)
    r.add_argument("--model", choices=["baseline", "trained", "both"], default="both")
    r.add_argument("--inputs", help="hidden: hidden_eval dir · val: dir from prepare-val")
    r.add_argument("--manifest", help="hidden only (default <inputs>/manifest.csv)")
    r.add_argument("--out", help="output file (one model, or the val file)")
    r.add_argument("--out-dir", help="hidden default /root/hw/results/quality · val default /root/hw/results/train")
    r.add_argument("--nonce")
    r.add_argument("--tag")
    r.add_argument("--api-key")
    r.add_argument("--base-url", default=hc.DEFAULT_BASE_URL)
    r.add_argument("--prompt", help="prompt.json (default ai/common/prompt.json or $PROMPT_PATH)")
    r.add_argument("--concurrency", type=int, default=4)
    r.add_argument("--timeout", type=float, default=hc.REQUEST_TIMEOUT_S)
    r.add_argument("--no-verify", action="store_true", help="skip sha256 check against the manifest")
    r.add_argument("--force", action="store_true", help="overwrite existing output")
    r.set_defaults(fn=cmd_run)

    s = sub.add_parser("score", help="acc_* of predictions files (problem §6)")
    s.add_argument("files", nargs="+")
    s.add_argument("--truth", help="truth.jsonl (or its dir) when rows carry no 'truth'")
    s.add_argument("--out", help="also write the JSON here")
    s.set_defaults(fn=cmd_score)

    p = sub.add_parser("prepare-val", help="export HF validation split as <id>.jpg + truth.jsonl")
    p.add_argument("--split-json", help="default /root/hw/results/train/split.json")
    p.add_argument("--out-dir", default=str(hc.DEFAULT_HW_DIR / "data" / "val"))
    p.add_argument("--dataset", default="katanaml-org/invoices-donut-data-v1")
    p.add_argument("--split", default="validation")
    p.set_defaults(fn=cmd_prepare_val)

    args = ap.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
