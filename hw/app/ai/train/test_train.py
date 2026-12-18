"""Unit tests for ai/train (no torch, no network): python3 -m unittest discover -s ai/train -p 'test_*.py'

Pillow / matplotlib tests are skipped when the package is missing.
"""
from __future__ import annotations

import csv
import hashlib
import importlib.util
import io
import json
import struct
import sys
import tempfile
import unittest
from contextlib import contextmanager, nullcontext, redirect_stderr
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import invoice_data as D  # noqa: E402
import train as T  # noqa: E402

HAS_PIL = importlib.util.find_spec("PIL") is not None
HAS_MPL = importlib.util.find_spec("matplotlib") is not None

NESTED = {"gt_parse": {"header": {"invoice_no": "40378170", "invoice_date": "10/15/2012",
                                  "seller": "Patel, Thompson and Montgomery", "client": " Jackson LLC ",
                                  "seller_tax_id": "1", "iban": "GB1"},
                       "items": [{"item_desc": "x", "item_gross_worth": "1,00"}],
                       "summary": {"total_net_worth": "$ 8 250,00", "total_vat": "$ 575,67",
                                   "total_gross_worth": "$ 8 825,67"}}}
FLAT = {"gt_parse": {"invoice_no": "16220332", "invoice_date": "05/15/2017", "seller": "Lawson and Sons",
                     "client": "Mosley LLC", "item_desc": "rug", "item_gross_worth": "4 400,00",
                     "total_net_worth": "$62853,39", "total_vat": "$6285,34", "total_gross_worth": "$ 69138,73"}}
WRAPPED = {"gt_parse": {"None": {"invoice_no": "52060328", "invoice_date": "10/11/2019", "seller": "Johnson-Cain",
                                 "client": "West, Cooper and Welch", "item_gross_worth": "137,50",
                                 "total_net_worth": "$161,00", "total_vat": "$16,10", "total_gross_worth": "$ 177,10"}}}
NESTED_EXTRA = {"gt_parse": {"header": {"invoice_no": "94006791", "invoice_date": "09/10/2012", "client": "Holland"},
                             "items": [], "summary": {"total_net_worth": "$ 764,95", "total_vat": "$76,49"},
                             "None": {"total_gross_worth": "$ 841,44"}}}
ITEM_GROSS = {"gt_parse": {"header": {"invoice_no": "78984257", "invoice_date": "10/20/2019", "seller": "H", "client": "P"},
                           "items": [], "summary": {"total_net_worth": "$27698,43", "total_vat": "$2769,84",
                                                    "item_gross_worth": "$30468,27"}}}
NO_SUMMARY = {"gt_parse": {"header": {"invoice_no": "60456703", "invoice_date": "09/01/2016", "seller": "H", "client": "B"},
                           "items": [{"item_gross_worth": "132,00"}]}}


class GroundTruth(unittest.TestCase):
    def test_nested_matches_b04_truth(self):
        h, s, notes = D.normalize_gt(json.dumps(NESTED))
        self.assertEqual(notes, ["nested"])
        self.assertEqual(D.truth_of(h, s), D.answer_lib.truth_from_gt(json.dumps(NESTED)))
        self.assertEqual(D.truth_of(h, s)["gross_c"], 882567)

    def test_flat(self):
        h, s, notes = D.normalize_gt(FLAT)
        self.assertEqual(notes, ["flat"])
        t = D.truth_of(h, s)
        self.assertEqual((t["invoice_no"], t["invoice_date"], t["gross_c"]), ("16220332", "05/15/2017", 6913873))
        # (B04's truth_from_gt reads only header/summary, which is why rows are normalized first)

    def test_none_wrapper(self):
        h, s, notes = D.normalize_gt(WRAPPED)
        self.assertEqual(notes, ["None-wrapped"])
        self.assertEqual(D.truth_of(h, s)["gross_c"], 17710)
        self.assertEqual(D.target_of(h, s)["client"], "West, Cooper and Welch")

    def test_nested_with_none_extra_total(self):
        h, s, notes = D.normalize_gt(NESTED_EXTRA)
        self.assertEqual(notes, ["nested", "None-extra"])
        self.assertEqual(D.truth_of(h, s)["gross_c"], 84144)
        self.assertIsNone(D.target_of(h, s)["seller"])

    def test_summary_item_gross_worth_is_the_total(self):
        h, s, notes = D.normalize_gt(ITEM_GROSS)
        self.assertIn("summary.item_gross_worth", notes)
        self.assertEqual(D.truth_of(h, s)["gross_c"], 3046827)

    def test_flat_item_gross_is_not_the_total(self):
        h, s, _ = D.normalize_gt({"gt_parse": {"invoice_no": "1", "item_gross_worth": "9,99"}})
        self.assertNotIn("total_gross_worth", s)

    def test_missing_summary_gives_null_amounts(self):
        h, s, _ = D.normalize_gt(NO_SUMMARY)
        t = D.target_of(h, s)
        self.assertEqual((t["net"], t["vat"], t["gross"]), (None, None, None))

    def test_target_text_order_and_round_trip(self):
        for gt in (NESTED, FLAT, WRAPPED, NESTED_EXTRA, ITEM_GROSS, NO_SUMMARY):
            h, s, _ = D.normalize_gt(gt)
            txt = D.target_text(D.target_of(h, s))
            self.assertEqual(list(json.loads(txt)), list(D.TARGET_KEYS))
            self.assertEqual(D.answer_lib.parse_fields(txt), D.truth_of(h, s))
        h, s, _ = D.normalize_gt(NESTED)
        self.assertTrue(D.target_text(D.target_of(h, s)).startswith('{"invoice_no": "40378170", "invoice_date": '))
        self.assertEqual(D.target_of(h, s)["client"], "Jackson LLC")  # trimmed
        self.assertEqual(D.target_of(h, s)["gross"], "$ 8 825,67")  # as printed

    def test_annotate_adds_fields(self):
        recs = D.annotate([{"id": "val_000", "ground_truth": json.dumps(FLAT)}])
        self.assertEqual(recs[0]["truth"]["gross_c"], 6913873)
        self.assertEqual(recs[0]["gt_notes"], ["flat"])


class SplitAndManifest(unittest.TestCase):
    def recs(self, key, n, salt=""):
        return [{"id": D.make_id(key, i), "sha256": hashlib.sha256(f"{key}{i}{salt}".encode()).hexdigest()}
                for i in range(n)]

    def test_ids(self):
        self.assertEqual(D.make_id("train", 7), "train_007")
        self.assertEqual(D.make_id("val", 49), "val_049")
        self.assertEqual(D.SPLITS["val"][0], "validation")
        self.assertNotIn(D.FORBIDDEN_SPLIT, [v[0] for v in D.SPLITS.values()])

    def test_split_json_shape(self):
        tr, va = self.recs("train", 3), self.recs("val", 2)
        sj = D.split_json(tr, va)
        self.assertEqual(list(sj), ["train", "val"])
        self.assertEqual(set(sj["train"][0]), {"id", "sha256"})
        with tempfile.TemporaryDirectory() as d:
            args = T.argparse.Namespace(smoke=True, out=d, work_dir=d, adapter_dir=None, no_install=True)
            p = T.write_split(T.Paths(args), {"train": tr, "val": va})
            self.assertEqual(json.loads(p.read_text()), sj)

    def test_manifest_overlap(self):
        tr, va = self.recs("train", 3), self.recs("val", 2)
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "manifest.csv"
            m.write_text("﻿id,sha256\n475cb0f3," + va[1]["sha256"].upper() + "\nabc," + "0" * 64 + "\n")
            man = D.read_manifest(m)
            self.assertEqual(man[0], {"id": "475cb0f3", "sha256": va[1]["sha256"]})
            rep = D.overlap_report(tr, va, man)
            self.assertEqual([x["id"] for x in rep["hidden_overlap"]], ["val_001"])
            self.assertEqual(D.overlap_report(tr, va, None)["hidden_overlap"], [])
            m.write_text("id,sha256\nx,nothex\n")
            with self.assertRaises(SystemExit):
                D.read_manifest(m)

    def test_duplicates(self):
        tr = self.recs("train", 3)
        va = [{"id": "val_000", "sha256": tr[2]["sha256"]}]
        rep = D.overlap_report(tr + [{"id": "train_003", "sha256": tr[0]["sha256"]}], va, None)
        self.assertEqual(rep["train_dup_ids"], ["train_000", "train_003"])
        self.assertEqual(rep["train_val_shared_ids"], ["train_002", "val_000"])


@unittest.skipUnless(HAS_PIL, "Pillow not installed")
class Images(unittest.TestCase):
    def jpeg(self, size, mode="RGB", fmt="JPEG"):
        from PIL import Image
        buf = io.BytesIO()
        Image.new(mode, size, (200, 10, 10) if mode == "RGB" else None).save(buf, fmt)
        return buf.getvalue()

    def test_long_side_and_aspect(self):
        from PIL import Image
        out = D.resize_jpeg(self.jpeg((2481, 3508)), 1024)
        with Image.open(io.BytesIO(out)) as im:
            self.assertEqual((im.format, im.mode, im.size), ("JPEG", "RGB", (724, 1024)))
        self.assertEqual(D.image_size_of(D.resize_jpeg(self.jpeg((300, 200)), 1024)), (1024, 683))

    def test_png_rgba_becomes_rgb_jpeg(self):
        from PIL import Image
        out = D.resize_jpeg(self.jpeg((1000, 500), "RGBA", "PNG"), 512)
        with Image.open(io.BytesIO(out)) as im:
            self.assertEqual((im.format, im.mode, im.size), ("JPEG", "RGB", (512, 256)))

    def test_cache(self):
        rec = {"id": "val_000", "sha256": "ab" * 32, "image": self.jpeg((800, 1200))}
        with tempfile.TemporaryDirectory() as d:
            a = D.resized_images([rec], 600, Path(d))
            files = list((Path(d) / "600").iterdir())
            self.assertEqual(len(files), 1)
            self.assertEqual(D.resized_images([rec], 600, Path(d)), a)


class Schedule(unittest.TestCase):
    def test_plan_epoch_covers_every_sample_once(self):
        for n, micro, accum in ((425, 2, 4), (4, 1, 2), (10, 2, 4), (9, 3, 1)):
            steps = T.plan_epoch(n, 1, T.DEFAULT_SEED, micro, accum)
            flat = [i for st in steps for mb in st for i in mb]
            self.assertEqual(sorted(flat), list(range(n)))
        self.assertEqual(len(T.plan_epoch(425, 1, 1, 2, 4)), 53)  # 213 micro-batches → 53 steps (last has 5)
        self.assertEqual(T.plan_epoch(425, 2, 7, 2, 4), T.plan_epoch(425, 2, 7, 2, 4))
        self.assertNotEqual(T.plan_epoch(425, 1, 7, 2, 4), T.plan_epoch(425, 2, 7, 2, 4))

    def test_warmup_then_cosine(self):
        f = T.lr_lambda_factory(10, 265)
        self.assertAlmostEqual(f(0), 0.1)
        self.assertAlmostEqual(f(9), 1.0)
        self.assertAlmostEqual(f(10), 1.0)
        vals = [f(s) for s in range(10, 265)]
        self.assertTrue(all(a >= b for a, b in zip(vals, vals[1:])))
        self.assertGreater(f(264), 0.0)
        self.assertLess(f(264), 0.001)


def fake_adapter(d: Path, r=16, keys=None, extra_cfg=None, layers=2):
    cfg = {"peft_type": "LORA", "r": r, "lora_alpha": 32, "bias": "none", "use_dora": False,
           "modules_to_save": None, "target_modules": list(T.LORA_TARGETS),
           "base_model_name_or_path": T.BASE_MODEL, **(extra_cfg or {})}
    (d / "adapter_config.json").write_text(json.dumps(cfg))
    if keys is None:
        keys = []
        for i in range(layers):
            for m in ("self_attn.q_proj", "self_attn.k_proj", "self_attn.v_proj", "self_attn.o_proj",
                      "mlp.gate_proj", "mlp.up_proj", "mlp.down_proj"):
                keys += [(f"base_model.model.model.language_model.layers.{i}.{m}.lora_A.weight", [r, 8]),
                         (f"base_model.model.model.language_model.layers.{i}.{m}.lora_B.weight", [8, r])]
    header, off = {}, 0
    for k, shape in keys:
        n = 4 * shape[0] * shape[1]
        header[k] = {"dtype": "F32", "shape": shape, "data_offsets": [off, off + n]}
        off += n
    h = json.dumps(header).encode()
    (d / "adapter_model.safetensors").write_bytes(struct.pack("<Q", len(h)) + h + b"\0" * off)


class Adapter(unittest.TestCase):
    def test_valid_adapter(self):
        with tempfile.TemporaryDirectory() as d:
            fake_adapter(Path(d))
            info = T.check_adapter(Path(d))
            self.assertEqual((info["rank"], info["tensors"], info["layers"]), (16, 28, 2))
            self.assertEqual(info["modules"], sorted(T.LORA_TARGETS))

    def test_rejects_what_vllm_rejects(self):
        cases = [dict(r=32), dict(extra_cfg={"use_dora": True}), dict(extra_cfg={"modules_to_save": ["lm_head"]}),
                 dict(extra_cfg={"bias": "all"}),
                 dict(keys=[("base_model.model.model.visual.blocks.0.attn.qkv.lora_A.weight", [16, 8])]),
                 dict(keys=[("base_model.model.lm_head.lora_A.weight", [16, 8])])]
        for kw in cases:
            with tempfile.TemporaryDirectory() as d, self.subTest(kw=kw):
                fake_adapter(Path(d), **kw)
                with self.assertRaises(SystemExit):
                    T.check_adapter(Path(d))

    def test_tar_is_deterministic(self):
        import tarfile
        with tempfile.TemporaryDirectory() as d:
            src = Path(d) / "adapter"
            src.mkdir()
            fake_adapter(src)
            (src / "README.md").write_text("x")
            a, b = Path(d) / "a.tar.gz", Path(d) / "b.tar.gz"
            T.make_tar(src, a)
            (src / "README.md").touch()  # mtime change must not matter
            T.make_tar(src, b)
            self.assertEqual(a.read_bytes(), b.read_bytes())
            with tarfile.open(a) as tar:
                self.assertEqual(tar.getnames(), ["adapter", "adapter/README.md", "adapter/adapter_config.json",
                                                  "adapter/adapter_model.safetensors"])
            dst = Path(d) / "installed"
            T.install_adapter(src, dst)
            T.install_adapter(src, dst)  # replaces an existing install
            self.assertTrue((dst / "adapter_config.json").is_file())


class Cli(unittest.TestCase):
    def ns(self, **kw):
        base = dict(tag=None, seed=None, nonce=None, smoke=True, image_size=None, lora_rank=16)
        base.update(kw)
        for k in T.DEFAULTS:
            base.setdefault(k, None)
        return T.argparse.Namespace(**base)

    def test_seed_from_nonce(self):
        self.assertEqual(T.seed_of_nonce("ra2vua2co2v6"), T.DEFAULT_SEED)
        self.assertEqual(T.identity(self.ns(nonce="ra2vua2co2v6")), ("hw-41b-ra2vua", 3739948387))
        with self.assertRaises(SystemExit):
            T.identity(self.ns(nonce="ra2vua2co2v6", seed=1))
        with self.assertRaises(SystemExit):
            T.identity(self.ns(nonce="zzzzzz2co2v6"))

    def test_defaults_and_guards(self):
        a = self.ns(smoke=False)
        T.resolve_args(a)
        self.assertEqual((a.epochs, a.batch_size, a.micro_batch_size, a.max_minutes, a.limit_train), (5, 8, 2, 50.0, None))
        s = self.ns(smoke=True)
        T.resolve_args(s)
        self.assertEqual((s.limit_train, s.limit_val), (4, 4))
        with self.assertRaises(SystemExit):
            T.resolve_args(self.ns(smoke=False, image_size=512))
        with self.assertRaises(SystemExit):
            T.resolve_args(self.ns(lora_rank=32))

    def test_prompt_json_is_the_serving_one(self):
        p = T.load_prompt(T.DEFAULT_PROMPT)
        self.assertEqual((p["max_tokens"], p["temperature"]), (256, 0))
        self.assertIsInstance(p["image_size"], int)

    def test_hf_hub_offline_never_set(self):
        src = (HERE / "train.py").read_text() + (HERE / "invoice_data.py").read_text()
        self.assertNotIn('environ["HF_HUB_OFFLINE"]', src)
        self.assertNotIn("setdefault(\"HF_HUB_OFFLINE\"", src)

    def test_utc_iso(self):
        self.assertEqual(T.utc_iso(0), "1970-01-01T00:00:00.000Z")
        self.assertEqual(T.utc_iso(1.9999), "1970-01-01T00:00:01.999Z")


@unittest.skipUnless(HAS_MPL, "matplotlib not installed")
class Curves(unittest.TestCase):
    def test_png(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            with open(out / "train-log.csv", "w", newline="") as f:
                w = csv.writer(f, lineterminator="\n")
                w.writerow(T.TRAIN_LOG_HEADER)
                for s in range(1, 21):
                    w.writerow(["t", "x", s, f"{s / 10:.4f}", f"{2 / s:.6f}", "1e-4", 9000])
            with open(out / "val-log.csv", "w", newline="") as f:
                w = csv.writer(f, lineterminator="\n")
                w.writerow(T.VAL_LOG_HEADER)
                w.writerow(["t", "x", "1", 10, "0.2", "80.0"])
                w.writerow(["t", "x", "2", 20, "0.1", "92.0"])
            p = T.write_curves(out, "t", {"name": "epoch-2", "epoch": 2, "acc_all": 92.0})
            self.assertTrue(p.read_bytes().startswith(b"\x89PNG"))



EOS, PAD, TOK = 151645, 151643, 9  # <|im_end|> · <|endoftext|> · any other token


class _Clock:
    """Stands in for the `time` module inside train.py: time only moves when the test says so."""

    def __init__(self, now: float = 0.0):
        self.now = now

    def time(self) -> float:
        return self.now


class _FakeIds:
    """generate() output stand-in: out[:, n:] → itself · .tolist() → the rows of new tokens."""

    def __init__(self, rows):
        self.rows = rows

    def __getitem__(self, _key):
        return self

    def tolist(self):
        return [list(r) for r in self.rows]


class _Loss(float):
    """Training-loss stand-in: (loss / n).backward() · float(loss.detach())."""

    def __truediv__(self, _n):
        return self

    def backward(self):
        pass

    def detach(self):
        return self


def _at(x, *a):
    return x(*a) if callable(x) else x


def _r(x):
    """Simulated seconds rounded (0.05-s token steps add up with float error)."""
    return [_r(v) for v in x] if isinstance(x, list) else round(x, 6)


@contextmanager
def simulated(clock: _Clock, *, epochs=5, n_train=425, n_val=50, micro_s=0.5, loss_s=0.3, prefill_s=2.0,
              token_s=0.05, answer_tokens=100, answer_ok=True, val_loss=0.5, on_micro=None):
    """A real `Run` (real loop, evaluate, selection, packaging) on simulated time, model and data loader (no torch).

    Seconds per training micro-batch / val_loss batch / generate() prefill and per new token are what the test
    sets; values marked k may be callables of k = validation passes already done (answer_tokens: of k, row).
    The deadline is 50 min = 3000 s after T_START = 0, so nothing but finalize may run past 2910 s.
    """
    with tempfile.TemporaryDirectory() as d, mock.patch.object(T, "T_START", 0.0), mock.patch.object(T, "time", clock), \
            mock.patch.object(T, "Collator") as coll, mock.patch.object(T, "loss_sum") as loss, \
            mock.patch.object(T, "write_curves"), mock.patch.object(T, "log"):
        args = T.build_parser().parse_args(["train", "--out", str(Path(d) / "out"), "--work-dir", str(Path(d) / "work"),
                                            "--no-install", "--epochs", str(epochs)])
        T.resolve_args(args)
        mk = lambda key, n: D.annotate([{"id": D.make_id(key, i), "sha256": hashlib.sha256(f"{key}{i}".encode()).hexdigest(),
                                         "ground_truth": json.dumps(NESTED)} for i in range(n)])
        tr, va = mk("train", n_train), mk("val", n_val)
        data = {"train": tr, "val": va, "overlap": D.overlap_report(tr, va, None), "manifest_path": None}
        run = T.Run(args, T.Paths(args), T.DEFAULT_TAG, T.DEFAULT_SEED, T.load_prompt(T.DEFAULT_PROMPT),
                    T.DEFAULT_PROMPT, data)
        run.generate_starts, run.generate_ends, sizes = [], [], []
        k = lambda: len(run.evals)

        def fake_loss_sum(_model, batch, _device, _autocast):
            if "train_mb" in batch:
                clock.now += micro_s
                if on_micro:
                    on_micro(run)
                return _Loss(1.0 / (1 + run.global_step)), 1
            clock.now += loss_s
            return 4 * _at(val_loss, k()), 4

        def fake_generate(**kw):
            n, kk = sizes[-1], k()
            run.generate_starts.append(clock.now)
            clock.now += prefill_s
            need = [_at(answer_tokens, kk, j) for j in range(n)]
            rows, done = [[] for _ in range(n)], [False] * n
            for t in range(kw["max_new_tokens"]):
                clock.now += _at(token_s, kk)
                for j in range(n):
                    rows[j].append(PAD if done[j] else EOS if t + 1 >= need[j] else TOK)
                    done[j] = done[j] or rows[j][-1] == EOS
                fired = [c.expired() for c in kw["stopping_criteria"]]  # transformers asks every criterion each token
                if any(fired) or all(done):
                    break
            run.generate_ends.append(clock.now)
            return _FakeIds(rows)

        def fake_decode(ids, **_kw):
            right = va[0]["target_text"]
            txt = right if _at(answer_ok, k()) else right.replace("40378170", "00000000")
            return [txt if EOS in r else txt[:12] for r in ids.tolist()]

        coll.return_value.side_effect = lambda items: sizes.append(len(items)) or {"input_ids": mock.MagicMock()}
        loss.side_effect = fake_loss_sum
        run.torch = SimpleNamespace(
            no_grad=nullcontext,
            utils=SimpleNamespace(data=SimpleNamespace(
                DataLoader=lambda items, batch_sampler, **_kw: [{"train_mb": mb} for mb in batch_sampler])),
            nn=SimpleNamespace(utils=SimpleNamespace(clip_grad_norm_=lambda *_a, **_kw: None)))
        run.device, run.autocast, run.gpu_name, run.prompt_text = SimpleNamespace(type="cpu"), nullcontext, "sim", "p"
        run.train_items = [{"id": r["id"], "target_ids": [TOK] * 40, "truth": r["truth"]} for r in tr]
        run.val_items = [{"id": r["id"], "truth": r["truth"], "target_text": r["target_text"]} for r in va]
        run.micro, run.accum = args.micro_batch_size, args.batch_size // args.micro_batch_size
        run.steps_per_epoch = len(T.plan_epoch(len(tr), 1, run.seed, run.micro, run.accum))
        run.total_steps = run.steps_per_epoch * args.epochs
        run.optimizer = SimpleNamespace(param_groups=[{"lr": 1e-4}], step=lambda: None, zero_grad=lambda **_kw: None)
        run.scheduler, run.params = SimpleNamespace(step=lambda: None), []
        run.eos_ids, run.StoppingCriteriaList = {EOS, PAD}, list
        run.model = mock.MagicMock()
        run.model.generate.side_effect = fake_generate
        run.model.save_pretrained.side_effect = lambda p, **_kw: (Path(p).mkdir(parents=True), fake_adapter(Path(p)))
        run.processor = mock.MagicMock()
        run.processor.batch_decode.side_effect = fake_decode
        run.open_logs()
        try:
            yield run
        finally:
            run.close_logs()


def _csv_rows(path: Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


class ValidationDeadline(unittest.TestCase):
    """evaluate() never runs past deadline − finalize reserve (3000 − 90 = 2910 s here).

    Defaults: a generate() call = 25 s prefill + 100 tokens × 0.5 s = 75 s · val_loss batches take 0 s.
    """

    def evaluate_at(self, start: float, step_est=0.0, gen_batch_s=None, sample_s=0.0, **kw):
        clock = _Clock()
        opts = dict(prefill_s=25.0, token_s=0.5, answer_tokens=100, loss_s=0.0) | kw
        with simulated(clock, **opts) as run:
            run.step_est, run.gen_batch_s, run.micro_s = step_est, gen_batch_s, sample_s * run.micro
            clock.now = start
            ev = run.evaluate(1.0)
            end = clock.now
            run.close_logs()
            vrows = _csv_rows(run.paths.out / "val-log.csv")
            gens = [json.loads(x) for x in (run.paths.ckpt / "epoch-1" / "val_generations.jsonl").read_text().splitlines()]
            run.saved_ckpt = (run.paths.ckpt / "epoch-1" / "adapter_model.safetensors").is_file()
            self.assertEqual(run.hard_stop(), 2910.0)
            return run, ev, vrows, gens, end

    def test_whole_split_when_there_is_time(self):
        run, ev, vrows, gens, end = self.evaluate_at(0.0)
        self.assertEqual(run.generate_starts, [0.0, 75.0, 150.0, 225.0, 300.0])
        self.assertEqual((ev["complete"], ev["not_generated"], ev["acc_all"], ev["val_loss"]), (True, 0, 100.0, 0.5))
        self.assertEqual((vrows[0]["epoch"], vrows[0]["step"], vrows[0]["val_loss"], vrows[0]["val_metric"]),
                         ("1", "0", "0.500000", "100.0"))
        self.assertEqual((run.val_est, run.gen_batch_s), (375.0 * 1.25, 75.0))
        self.assertEqual(len(gens), 50)

    def test_cut_when_the_next_call_would_eat_the_reserve(self):
        run, ev, vrows, gens, end = self.evaluate_at(2705.0, gen_batch_s=75.0)
        self.assertEqual(run.generate_starts, [2705.0, 2780.0])  # a 3rd call (× 1.25) would end past 2910
        self.assertEqual(end, 2855.0)
        self.assertEqual((ev["complete"], ev["cut"], ev["not_generated"], ev["bad_json"]), (False, "generate", 30, 0))
        self.assertEqual(ev["acc_all"], 40.0)  # 20 right of 50: the ones not generated count as wrong
        self.assertEqual(ev["val_loss"], 0.5)  # val_loss itself covered all 50
        self.assertEqual(vrows, [])  # review r2 #1: a cut pass is not an epoch's validation → no val-log row
        self.assertFalse(run.saved_ckpt)  # … and keeps no adapter weights (never selectable)
        self.assertEqual(sum(g["error"] == "not_generated:time_budget" for g in gens), 30)
        self.assertIsNone(run.val_est)  # a cut pass is not a timing sample

    def test_first_call_is_stopped_at_the_line(self):
        # review r1 #1: no timing yet, so only DeadlineStop can bound the first call. It starts at 2880 and would
        # need 75 s (→ 2955, eating the packaging reserve); it is stopped at the first token at/after 2910.
        run, ev, vrows, gens, end = self.evaluate_at(2880.0)
        self.assertEqual(run.generate_starts, [2880.0])
        self.assertEqual(end, 2910.0)
        self.assertEqual((ev["complete"], ev["cut"], ev["not_generated"], ev["acc_all"]), (False, "generate", 50, 0.0))
        self.assertEqual(run.gen_batch_s, 30.0)

    def test_rows_finished_before_the_line_are_kept(self):
        # rows 0-4 reach <|im_end|> at token 10 (2910 s) — the same token the deadline fires on
        run, ev, vrows, gens, end = self.evaluate_at(2880.0, answer_tokens=lambda _k, j: 10 if j < 5 else 100)
        self.assertEqual(end, 2910.0)
        self.assertEqual([g["error"] for g in gens[:10]], [None] * 5 + ["not_generated:time_budget"] * 5)
        self.assertEqual((ev["not_generated"], ev["bad_json"], ev["acc_all"]), (45, 0, 10.0))

    def test_val_loss_batches_are_time_bounded(self):
        # 20 s per val_loss batch; before any is measured the training step time (16 s) is the estimate
        run, ev, vrows, gens, end = self.evaluate_at(2850.0, step_est=16.0, loss_s=20.0)
        self.assertEqual(end, 2890.0)  # batches at 2850 and 2870; a 3rd (2890 + 1.25 × 20) would pass 2910
        # review r2 #1: the val_loss of 8/50 invoices is never reported as the epoch's val_loss
        self.assertEqual((ev["complete"], ev["cut"], ev["val_loss_n"], ev["val_loss"], ev["val_loss_partial"]),
                         (False, "val_loss", 8, None, 0.5))
        self.assertEqual((run.generate_starts, ev["not_generated"]), ([], 50))
        self.assertEqual(vrows, [])  # val_loss of 8/50 invoices is not an epoch's val_loss

    def test_nothing_runs_past_the_line(self):
        run, ev, vrows, gens, end = self.evaluate_at(2950.0, step_est=2.0)
        self.assertEqual((end, run.generate_starts, ev["val_loss"], ev["not_generated"]), (2950.0, [], None, 50))
        self.assertEqual(vrows, [])
        self.assertEqual(len(gens), 50)  # what the pass measured is kept …
        self.assertFalse(run.saved_ckpt)  # … but no adapter weights: there is no fallback to unvalidated weights

    def test_first_call_needs_its_conservative_estimate_to_fit(self):
        # review r2 #2: prefill cannot be interrupted, so the 1st generate() call is checked against an estimate
        # from the training time: 6.25 s per invoice (12.5 s per micro-batch of 2) → 10 prompts × 6.25 s +
        # 256 decoding steps × 0.3125 s = 142.5 s (× 1.25 = 178.1 s). Its real prefill (100 s) is slower still.
        run, ev, vrows, gens, end = self.evaluate_at(2850.0, sample_s=6.25, prefill_s=100.0, token_s=0.05)
        self.assertEqual(run.generate_starts, [])  # 2850 + 178.1 > 2910: not started (it would end at 2955 s)
        self.assertEqual((end, ev["complete"], ev["cut"], ev["not_generated"]), (2850.0, False, "generate", 50))
        # earlier, the same call fits: it starts, its measured 105 s then bounds the next one
        run, ev, vrows, gens, end = self.evaluate_at(2720.0, sample_s=6.25, prefill_s=100.0, token_s=0.05)
        self.assertEqual((run.generate_starts, _r(run.generate_ends), _r(run.gen_batch_s)), ([2720.0], [2825.0], 105.0))
        self.assertEqual((_r(end), ev["cut"], ev["not_generated"]), (2825.0, "generate", 40))  # 2825 + 131.25 > 2910

    def test_call_and_pass_estimates(self):
        with simulated(_Clock()) as run:
            self.assertEqual(run.gen_call_estimate(10), 256 * T.DECODE_STEP_FLOOR_S)  # nothing measured
            self.assertEqual(run.val_pass_estimate(), 180.0)  # --val-estimate-s is the floor
            run.micro_s, run.step_est = 12.5, 50.0  # 6.25 s per invoice
            self.assertEqual(run.gen_call_estimate(10), 10 * 6.25 + 256 * 0.3125)
            self.assertEqual(run.gen_call_estimate(4), 4 * 6.25 + 256 * 0.3125)
            # 13 val_loss batches × 50 s (the step) + 5 calls × 142.5 s, × 1.25
            self.assertEqual(run.val_pass_estimate(), 1.25 * (13 * 50.0 + 5 * 142.5))
            run.loss_batch_s, run.gen_batch_s = 14.0, 105.0  # measured ones replace the estimates …
            self.assertEqual((run.gen_call_estimate(10), run.val_pass_estimate()), (105.0, 1.25 * (13 * 14 + 5 * 105)))
            run.val_est = 883.75  # … and a measured complete pass replaces them all
            self.assertEqual(run.val_pass_estimate(), 883.75)

    def test_deadline_stop(self):
        clock = _Clock(10.0)
        with mock.patch.object(T, "time", clock):
            stop = T.DeadlineStop(12.0)
            self.assertFalse(stop.expired())
            clock.now = 12.0
            self.assertTrue(stop.expired())
            clock.now = 0.0
            self.assertTrue(stop.expired() and stop.fired)  # stays fired
        self.assertTrue(T.fits(0.0, None, 1.0))
        self.assertTrue(T.fits(0.0, 8.0, 10.0))
        self.assertFalse(T.fits(0.0, 8.1, 10.0))
        self.assertFalse(T.fits(10.0, 0.0, 10.0))


class Selection(unittest.TestCase):
    """Only a validation pass that covered every invoice can be selected (review r1 #2)."""

    @staticmethod
    def ev(epoch, acc, loss, complete=True):
        return {"name": f"epoch-{epoch:g}", "epoch": epoch, "acc_all": acc, "val_loss": loss, "complete": complete,
                "not_generated": 0 if complete else 50}

    @staticmethod
    def run_with(*evals):
        args = SimpleNamespace(val_estimate_s=180.0, max_minutes=50.0, finalize_reserve_s=90.0)
        run = T.Run(args, None, T.DEFAULT_TAG, T.DEFAULT_SEED, {}, T.DEFAULT_PROMPT, {})
        run.evals = list(evals)
        return run

    def test_pass_without_any_answer_is_never_selected(self):
        e1, e2 = self.ev(1, 0.0, 0.5), self.ev(2, 0.0, 0.3, complete=False)
        self.assertIs(self.run_with(e1, e2).best(), e1)

    def test_cut_pass_loses_even_with_better_numbers(self):
        e1, e2 = self.ev(1, 60.0, 0.5), self.ev(2, 90.0, 0.2, complete=False)
        self.assertIs(self.run_with(e1, e2).best(), e1)

    def test_order_acc_then_val_loss_then_earlier(self):
        a, b, c = self.ev(1, 80.0, 0.4), self.ev(2, 80.0, 0.3), self.ev(3, 80.0, 0.3)
        self.assertIs(self.run_with(a, b, c).best(), b)
        d = self.ev(4, 82.0, 0.9)
        self.assertIs(self.run_with(a, b, c, d).best(), d)

    def test_no_complete_pass_selects_nothing(self):
        # review r2 #1: no fallback to the latest (unvalidated) checkpoint
        self.assertIsNone(self.run_with(self.ev(0.5, 90.0, 0.2, complete=False)).best())
        self.assertIsNone(self.run_with().best())
        self.assertFalse(hasattr(T.Run, "selected") or hasattr(T, "FALLBACK_NOTE"))


class SimulatedRun(unittest.TestCase):
    """Whole `train` loop + packaging on a simulated clock: what is selected, and nothing but finalize
    runs past 2910 s (deadline 3000 s − 90 s reserve) — at most one decoding step when a call is cut."""

    def setUp(self):
        self.saved_stop = dict(T.STOP)

    def tearDown(self):
        T.STOP.clear()
        T.STOP.update(self.saved_stop)

    def simulate(self, setup_s=60.0, fails=False, **kw):
        clock = _Clock(setup_s)
        with simulated(clock, **kw) as run:
            run.train()
            run.close_logs()
            t_pack = clock.now
            err = io.StringIO()
            if fails:
                with self.assertRaises(SystemExit) as cm, redirect_stderr(err):
                    run.finalize()
                card, code = None, cm.exception.code
            else:
                card, code = run.finalize(), 0
            out, fa = run.paths.out, run.paths.final_adapter / "adapter_config.json"
            res = SimpleNamespace(run=run, card=card, code=code, stderr=err.getvalue(), t_pack=t_pack, hard=run.hard_stop(),
                                  cfg=json.loads((out / "train-config.json").read_text()),
                                  rows=_csv_rows(out / "train-log.csv"), vrows=_csv_rows(out / "val-log.csv"),
                                  tar=(out / "weights" / "adapter.tar.gz").is_file(),
                                  model_card=(out / "model-card.json").is_file(),
                                  installed=json.loads(fa.read_text()) if fa.is_file() else None,
                                  last_gen_end=max(run.generate_ends, default=0.0),
                                  weights=[(Path(e["dir"]) / "adapter_model.safetensors").is_file() for e in run.evals])
        return res

    def test_normal_run_validates_every_epoch(self):
        # GPU-like: 2 s/step (53 steps/epoch) · validation ≈ 39 s
        r = self.simulate(val_loss=lambda k: 0.5 / (k + 1))
        self.assertEqual(r.cfg["stop_reason"], "completed")
        self.assertEqual((len(r.rows), [v["epoch"] for v in r.vrows]), (265, ["1", "2", "3", "4", "5"]))
        self.assertTrue(all(e["complete"] for e in r.run.evals))
        self.assertEqual((r.cfg["selected_checkpoint"], r.cfg["selection_basis"], r.cfg["val_complete"]),
                         ("epoch-5", "validation", True))
        self.assertLess(r.t_pack, 800.0)
        self.assertTrue(r.tar)
        self.assertEqual(r.card["selected_checkpoint"], "epoch-5")

    def test_slow_validation_keeps_room_for_a_full_pass(self):
        # generate() 202 s per call (first pass ≈ 1014 s ≫ the 180 s guess): it starts early, so it completes,
        # and its measured cost stops training before the next pass would not fit
        r = self.simulate(token_s=2.0, val_loss=lambda k: 0.5 / (k + 1))
        self.assertEqual([e["complete"] for e in r.run.evals], [True, True])
        self.assertEqual((r.cfg["stop_reason"], r.cfg["selected_checkpoint"]), ("time_budget", "epoch-2"))
        self.assertLessEqual(r.t_pack, r.hard)

    def test_slow_machine_with_slow_prefill_keeps_room_for_a_full_pass(self):
        # review r2 (#1 + #2): 50 s/step, so epoch 1 alone would end at 2722.5 s · val_loss 14 s per batch ·
        # generate() prefill 100 s per call — slower per invoice than training. Before r3 the 1st call started at
        # 2904.5 s and the packaging at ≈ 3004.6 s, with the epoch-1 checkpoint packaged unvalidated.
        # Now, until a pass is measured, 1.25 × (13 × 50 + 5 × 142.5) = 1703.1 s is kept for one: after step 22
        # (1160 s) the current weights are validated (complete, 707 s), training resumes while the measured
        # pass (883.75 s) still fits, and steps 23–25 are validated again (2017 → 2724 s).
        r = self.simulate(micro_s=12.5, loss_s=14.0, prefill_s=100.0, val_loss=lambda k: 0.5 / (k + 1))
        self.assertEqual(_r(r.t_pack), 2724.0)
        self.assertLess(r.t_pack, 2910.0)  # the packaging starts before 2910 s
        self.assertLessEqual(r.last_gen_end, r.hard)
        self.assertEqual([(e["step"], e["complete"], e["not_generated"]) for e in r.run.evals], [(22, True, 0), (25, True, 0)])
        self.assertEqual(r.run.generate_starts[0], 1342.0)  # 1160 + 13 val_loss batches × 14 s
        self.assertEqual(len(r.rows), 25)
        self.assertEqual([(v["step"], v["val_metric"]) for v in r.vrows], [("22", "100.0"), ("25", "100.0")])
        self.assertEqual((r.cfg["status"], r.cfg["stop_reason"], r.cfg["selection_basis"], r.cfg["val_complete"]),
                         ("done", "time_budget", "validation", True))
        self.assertEqual((r.cfg["selected_checkpoint"], r.card["validation"]["val_loss"]), ("epoch-0.4717", 0.25))
        self.assertTrue(r.tar and r.model_card and r.installed["inference_mode"])

    def test_without_a_fully_validated_checkpoint_nothing_is_packaged(self):
        # review r2 #1: generate() turns out pathologically slow (1500 s per call): epoch 1's pass is cut after its
        # 1st call and no pass can ever cover the 50 invoices → `train` exits 3, packages and installs nothing
        r = self.simulate(fails=True, prefill_s=1500.0)
        self.assertEqual(r.code, T.EXIT_NOT_VALIDATED)
        (ev,) = r.run.evals
        self.assertEqual((ev["complete"], ev["cut"], ev["not_generated"], ev["val_loss"]), (False, "generate", 40, 0.5))
        self.assertEqual((len(r.rows), _r(r.t_pack)), (53, 1675.4))
        self.assertIn("FAILED (exit 3): no checkpoint was validated on all 50", r.stderr)
        self.assertLessEqual(r.t_pack, r.hard)
        self.assertEqual((r.vrows, r.weights), ([], [False]))
        self.assertEqual((r.cfg["status"], r.cfg["stop_reason"], r.cfg["selected_checkpoint"], r.cfg["selection_basis"],
                          r.cfg["val_loss"], r.cfg["val_acc_all"]), ("failed", "time_budget", None, None, None, None))
        self.assertIn("no checkpoint was validated on all 50 validation invoices", r.cfg["error"])
        self.assertEqual((r.tar, r.model_card, r.installed), (False, False, None))

    def test_later_cut_pass_is_never_selected(self):
        # review r1: epoch 1 is validated fully (all answers wrong, val_loss 0.5); epoch 2's validation hits the
        # line in its first generate() call (5 s/token from then on) → nothing generated, val_loss 0.3.
        # Sorting all passes by (acc_all, val_loss) would pick epoch 2; only epoch 1 may be selected.
        r = self.simulate(micro_s=5.5, token_s=lambda k: 0.05 if k == 0 else 5.0, answer_ok=False,
                          val_loss=lambda k: 0.5 if k == 0 else 0.3)
        e1, e2 = r.run.evals
        self.assertEqual((e1["complete"], e1["acc_all"], e1["not_generated"]), (True, 0.0, 0))
        self.assertEqual((e2["complete"], e2["not_generated"], round(e2["val_loss"], 6)), (False, 50, 0.3))
        self.assertEqual((r.cfg["selected_checkpoint"], r.cfg["selection_basis"]), ("epoch-1", "validation"))
        self.assertEqual(r.card["validation"]["val_loss"], 0.5)
        self.assertEqual(r.cfg["stop_reason"], "time_budget")
        self.assertGreater(r.t_pack, r.hard)  # the cut call ends on the first token at/after the line …
        self.assertLess(r.t_pack, r.hard + 5.0)  # … i.e. less than one decoding step (5 s here) past it
        self.assertEqual([v["epoch"] for v in r.vrows], ["1"])  # the cut epoch-2 pass gets no val-log row
        self.assertEqual(r.weights, [True, False])

    def test_cut_pass_ends_training(self):
        # epoch 2's answers get slow (302 s per call): after its 1st call the 2nd one no longer fits before
        # 2910 s, so that pass is cut at 2737 s — training must stop there, not start epoch 3
        r = self.simulate(micro_s=5.5, token_s=lambda k: 0.05 if k == 0 else 3.0)
        e1, e2 = r.run.evals
        self.assertEqual((e2["complete"], e2["cut"], e2["not_generated"]), (False, "generate", 40))
        self.assertEqual((len(r.rows), r.cfg["stop_reason"], r.cfg["selected_checkpoint"]), (106, "time_budget", "epoch-1"))
        self.assertLess(r.t_pack, 2750.0)

    def test_signal_stops_and_validates_the_current_weights(self):
        def on_micro(run):
            if run.global_step == 9:
                T.STOP["requested"] = True  # as if SIGTERM arrived during step 10

        r = self.simulate(on_micro=on_micro)
        self.assertEqual((len(r.rows), r.cfg["stop_reason"]), (10, "signal"))
        self.assertEqual([e["name"] for e in r.run.evals], [f"epoch-{round(10 / 53, 4):g}"])
        self.assertEqual((r.cfg["selection_basis"], r.cfg["val_complete"]), ("validation", True))


class K6Record(unittest.TestCase):
    """`prepare` records its hidden-manifest check; `train` reuses it only for the same split."""

    def build(self, d: str, salt: str = "", manifest: Path | None = None, allow: bool = False) -> dict:
        from unittest import mock

        def fake_read(key, _paths, _limit):
            n = D.SPLITS[key][2]
            return [{"id": D.make_id(key, i), "split": key, "index": i, "source": "", "image": b"",
                     "sha256": hashlib.sha256(f"{key}{i}{salt}".encode()).hexdigest(),
                     "ground_truth": json.dumps(NESTED)} for i in range(n)]

        shard = [{"repo_file": "x", "path": "-", "sha256": "0" * 64, "bytes": 1}]
        args = T.argparse.Namespace(smoke=False, out=str(Path(d) / "out"), work_dir=str(Path(d) / "work"),
                                    adapter_dir=None, no_install=True, dataset_revision=D.DATASET_REVISION,
                                    limit_train=None, limit_val=None, hidden_manifest=None,
                                    allow_missing_manifest=allow)
        with mock.patch.object(D, "split_files", return_value={}), \
                mock.patch.object(D, "download_split", return_value=shard), \
                mock.patch.object(D, "read_records", side_effect=fake_read), \
                mock.patch.object(T, "find_manifest", return_value=manifest):
            return T.build_data(args, T.Paths(args))

    def test_reuse_only_for_the_same_split(self):
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "manifest.csv"
            m.write_text("id,sha256\n" + "".join(f"h{i},{hashlib.sha256(f'hidden{i}'.encode()).hexdigest()}\n"
                                                 for i in range(26)))
            first = self.build(d, manifest=m)
            self.assertTrue(first["overlap"]["manifest_checked"])
            rec = json.loads((Path(d) / "work" / "k6_check.json").read_text())
            self.assertEqual((rec["manifest_rows"], rec["hidden_overlap"], rec["train"], rec["val"]), (26, 0, 425, 50))
            again = self.build(d)  # manifest not found this time
            self.assertTrue(again["overlap"]["manifest_checked"])
            self.assertEqual((again["overlap"]["manifest_rows"], again["manifest_path"]), (26, str(m)))
            with self.assertRaises(SystemExit):
                self.build(d, salt="other")  # different images → the old check does not cover them
            loose = self.build(d, salt="other", allow=True)
            self.assertFalse(loose["overlap"]["manifest_checked"])

    def test_overlap_still_refuses(self):
        with tempfile.TemporaryDirectory() as d:
            m = Path(d) / "manifest.csv"
            m.write_text("id,sha256\nh0," + hashlib.sha256(b"val7").hexdigest() + "\n")
            with self.assertRaises(SystemExit):
                self.build(d, manifest=m)
            self.assertFalse((Path(d) / "work" / "k6_check.json").exists())


if __name__ == "__main__":
    unittest.main()
