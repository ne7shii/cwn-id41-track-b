"""End-to-end `train.py train --smoke` on a TINY random Qwen3-VL (2 text layers · 1 vision block).

The 2B weights are never loaded: only the real Qwen3-VL processor and config.json (small files from
the HF cache) are used, so the chat template, image tokens, answer-only labels, generation + acc_all
(ai/common/answer.py), the logs, checkpoint selection, PEFT save, the vLLM adapter check and
adapter.tar.gz all go through the same code as the real job. Runs on CPU in well under a minute.
Skipped when torch / transformers / peft or the processor files are not available.

  python3 -m unittest discover -s ai/train -p 'test_*.py'
"""
from __future__ import annotations

import csv
import importlib.util
import io
import json
import math
import os
import signal
import sys
import tarfile
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import invoice_data as D  # noqa: E402
import train as T  # noqa: E402

HAS_STACK = all(importlib.util.find_spec(m) is not None for m in ("torch", "transformers", "peft", "PIL"))


def _invoice_jpeg(i: int) -> bytes:
    from PIL import Image, ImageDraw

    im = Image.new("RGB", (300, 400), "white")
    d = ImageDraw.Draw(im)
    for k, line in enumerate([f"Invoice no: {40378170 + i}", f"Date of issue: 10/{10 + i % 9}/2012",
                              "Seller: Patel LLC", "Client: Jackson Ltd", f"Total $ {110 + i},00"]):
        d.text((20, 20 + 30 * k), line, fill="black")
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=95)
    return buf.getvalue()


def _records(split_key: str, n: int) -> list[dict]:
    recs = []
    for i in range(n):
        j = i + (100 if split_key == "val" else 0)
        gt = {"gt_parse": {"header": {"invoice_no": f"{40378170 + j}", "invoice_date": f"10/{10 + j % 9}/2012",
                                      "seller": "Patel LLC", "client": "Jackson Ltd"},
                           "items": [],
                           "summary": {"total_net_worth": f"$ {100 + j},00", "total_vat": "$ 10,00",
                                       "total_gross_worth": f"$ {110 + j},00"}}}
        img = _invoice_jpeg(j)
        recs.append({"id": D.make_id(split_key, i), "split": split_key, "index": i, "source": "",
                     "sha256": D.sha256_bytes(img), "image": img, "ground_truth": json.dumps(gt)})
    return D.annotate(recs)


def fake_build_data(args, paths) -> dict:
    """Stands in for the HF download: 4 synthetic train + 2 validation invoices (no network)."""
    train, val = _records("train", 4), _records("val", 2)
    shard = lambda s: [{"repo_file": f"data/{s}-00000-of-00001.parquet", "path": "-", "sha256": "0" * 64, "bytes": 1}]
    return {"train": train, "val": val, "shards": {"train": shard("train"), "val": shard("validation")},
            "overlap": D.overlap_report(train, val, None), "manifest_path": None}


def read_rows(path: Path) -> tuple[list[str], list[dict]]:
    with open(path, newline="", encoding="utf-8") as f:
        r = csv.DictReader(f)
        return list(r.fieldnames or []), list(r)


@unittest.skipUnless(HAS_STACK, "needs torch + transformers + peft + Pillow")
class TinyModelRun(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import torch
        from transformers import AutoProcessor, Qwen3VLConfig, Qwen3VLForConditionalGeneration

        try:
            proc = AutoProcessor.from_pretrained(T.BASE_MODEL)
            cfg = Qwen3VLConfig.from_pretrained(T.BASE_MODEL)
        except Exception as e:  # no network and nothing cached
            raise unittest.SkipTest(f"Qwen3-VL processor/config not available: {type(e).__name__}: {e}")
        v, t = cfg.vision_config, cfg.text_config
        v.depth, v.hidden_size, v.intermediate_size, v.num_heads, v.out_hidden_size = 1, 32, 64, 2, 64
        v.deepstack_visual_indexes = [0]
        t.hidden_size, t.intermediate_size, t.num_hidden_layers = 64, 128, 2
        t.num_attention_heads, t.num_key_value_heads, t.head_dim = 4, 2, 16
        t.rope_scaling = {**(t.rope_scaling or {}), "mrope_section": [4, 2, 2]}
        torch.manual_seed(0)
        model = Qwen3VLForConditionalGeneration(cfg).to(torch.bfloat16)
        cls.tmp = tempfile.TemporaryDirectory(prefix="b08-tiny-")
        cls.model_dir = Path(cls.tmp.name) / "tiny-qwen3-vl"
        model.save_pretrained(cls.model_dir)
        proc.save_pretrained(cls.model_dir)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def setUp(self):
        self.saved = {s: signal.getsignal(s) for s in (signal.SIGINT, signal.SIGTERM)}
        self.saved_stop = dict(T.STOP)

    def tearDown(self):
        for s, h in self.saved.items():
            signal.signal(s, h)
        T.STOP.clear()
        T.STOP.update(self.saved_stop)

    def run_train(self, name: str, *extra: str) -> Path:
        root = Path(self.tmp.name) / name
        argv = ["train", "--smoke", "--model", str(self.model_dir), "--image-size", "64",
                "--out", str(root / "results" / "train"), "--work-dir", str(root / "work"),
                "--adapter-dir", str(root / "adapter"), "--device", "cpu", "--epochs", "2",
                "--batch-size", "2", "--micro-batch-size", "1", "--warmup-steps", "1",
                "--eval-batch-size", "2", "--gen-batch-size", "2", "--image-workers", "2", *extra]
        with mock.patch.object(T, "build_data", fake_build_data), \
                mock.patch.dict(os.environ, {"HW_DIR": str(root / "hw")}):
            self.assertEqual(T.main(argv), 0)
        return root

    def test_full_smoke_pipeline(self):
        root = self.run_train("full")
        out = root / "results" / "train"
        for name in ("split.json", "DATA-CARD.md", "prompt.md", "train-config.json", "model-card.json",
                     "train-log.csv", "val-log.csv", "weights/adapter.tar.gz"):
            self.assertTrue((out / name).is_file(), name)

        # train-log.csv: one row per optimizer step (4 samples / batch 2 = 2 steps × 2 epochs)
        head, rows = read_rows(out / "train-log.csv")
        self.assertEqual(head, T.TRAIN_LOG_HEADER)
        self.assertEqual([int(r["step"]) for r in rows], [1, 2, 3, 4])
        self.assertEqual([float(r["epoch"]) for r in rows], [0.5, 1.0, 1.5, 2.0])
        self.assertTrue(all(r["tag"] == T.DEFAULT_TAG for r in rows))
        self.assertTrue(all(math.isfinite(float(r["train_loss"])) for r in rows))
        self.assertAlmostEqual(float(rows[0]["lr"]), 1e-4)  # warmup_steps 1 → full lr on step 1
        self.assertLess(float(rows[-1]["lr"]), 1e-4)        # cosine decay afterwards

        # val-log.csv: one row per epoch with val_loss and acc_all (val_metric) on validation
        head, vrows = read_rows(out / "val-log.csv")
        self.assertEqual(head, T.VAL_LOG_HEADER)
        self.assertEqual([(r["epoch"], int(r["step"])) for r in vrows], [("1", 2), ("2", 4)])
        for r in vrows:
            self.assertTrue(math.isfinite(float(r["val_loss"])))
            self.assertTrue(0.0 <= float(r["val_metric"]) <= 100.0)

        # selection from validation only: best acc_all, then lowest val_loss
        cfg = json.loads((out / "train-config.json").read_text())
        best = sorted(vrows, key=lambda r: (-float(r["val_metric"]), float(r["val_loss"]), float(r["epoch"])))[0]
        self.assertEqual(cfg["selected_checkpoint"], f"epoch-{best['epoch']}")
        self.assertEqual((cfg["seed"], cfg["lora_rank"], cfg["learning_rate"], cfg["warmup_steps"], cfg["method"]),
                         (T.DEFAULT_SEED, 16, 1e-4, 1, "lora"))
        self.assertEqual((cfg["status"], cfg["stop_reason"], cfg["image_size"], cfg["optimizer_steps"]),
                         ("done", "completed", 64, 4))
        self.assertEqual((cfg["train_examples"], cfg["val_examples"]), (4, 2))
        self.assertEqual((cfg["selection_basis"], cfg["val_complete"]), ("validation", True))

        # model-card.json: README-hw fields + sha256 of the Release asset
        card = json.loads((out / "model-card.json").read_text())
        for k in ("tag", "base_model", "train_seconds", "best_epoch", "files"):
            self.assertIn(k, card)
        tar_path = out / "weights" / "adapter.tar.gz"
        self.assertEqual(card["files"], [{"name": "adapter.tar.gz", "sha256": D.sha256_file(tar_path),
                                          "bytes": tar_path.stat().st_size}])
        self.assertEqual(card["best_epoch"], float(best["epoch"]))
        self.assertEqual([(e["name"], e["complete"], e["not_generated"]) for e in card["epochs"]],
                         [("epoch-1", True, 0), ("epoch-2", True, 0)])

        # split.json ids + sha256
        split = json.loads((out / "split.json").read_text())
        self.assertEqual([x["id"] for x in split["train"]], ["train_000", "train_001", "train_002", "train_003"])
        self.assertEqual(len(split["val"]), 2)

        # adapter.tar.gz = PEFT folder that vLLM accepts and PEFT loads back onto the base model
        with tarfile.open(tar_path) as tar:
            names = sorted(tar.getnames())
        self.assertEqual(names, ["adapter", "adapter/README.md", "adapter/adapter_config.json",
                                 "adapter/adapter_model.safetensors"])
        info = T.check_adapter(root / "adapter")
        self.assertEqual((info["rank"], info["layers"]), (16, 2))
        self.assertEqual(info["modules"], sorted(m for m in T.LORA_TARGETS))
        acfg = json.loads((root / "adapter" / "adapter_config.json").read_text())
        self.assertEqual((acfg["peft_type"], acfg["r"], acfg["inference_mode"]), ("LORA", 16, True))
        from peft import PeftModel
        from transformers import Qwen3VLForConditionalGeneration

        base = Qwen3VLForConditionalGeneration.from_pretrained(self.model_dir)
        pm = PeftModel.from_pretrained(base, str(root / "adapter"))
        self.assertTrue(any("lora_A" in n for n, _ in pm.named_parameters()))

        # validation generations kept per checkpoint (for COMPARE.md / debugging)
        gens = (root / "work" / "ckpt" / f"epoch-{best['epoch']}" / "val_generations.jsonl").read_text().splitlines()
        self.assertEqual(len(gens), 2)

    def test_time_budget_stops_and_keeps_partial_epoch(self):
        """Out of time after step 3: stop, validate the half epoch, still package the best checkpoint."""
        with mock.patch.object(T.Run, "out_of_time", lambda self: self.global_step >= 3):
            root = self.run_train("budget")
        out = root / "results" / "train"
        _, rows = read_rows(out / "train-log.csv")
        _, vrows = read_rows(out / "val-log.csv")
        self.assertEqual(len(rows), 3)
        self.assertEqual([r["epoch"] for r in vrows], ["1", "1.5"])
        cfg = json.loads((out / "train-config.json").read_text())
        self.assertEqual((cfg["stop_reason"], cfg["optimizer_steps"], cfg["epochs_completed"]), ("time_budget", 3, 1.5))
        card = json.loads((out / "model-card.json").read_text())
        self.assertEqual(card["stop_reason"], "time_budget")
        self.assertTrue((out / "weights" / "adapter.tar.gz").is_file())

    def test_validation_cut_by_time_stops_training(self):
        """Epoch 2's validation has no time left to generate: no epoch 3, rows still logged, still packaged."""
        orig, calls = T.Run.evaluate, []

        def evaluate(run, epoch_value):
            calls.append(epoch_value)
            if len(calls) == 2:
                run.gen_batch_s = 1e9  # the next generate() cannot finish before deadline − reserve
            return orig(run, epoch_value)

        with mock.patch.object(T.Run, "evaluate", evaluate):
            root = self.run_train("cut", "--epochs", "3")
        out = root / "results" / "train"
        _, rows = read_rows(out / "train-log.csv")
        _, vrows = read_rows(out / "val-log.csv")
        self.assertEqual(len(rows), 4)  # 2 steps × 2 epochs · epoch 3 never started
        self.assertEqual([r["epoch"] for r in vrows], ["1"])  # the cut epoch-2 pass is not logged as done
        cfg = json.loads((out / "train-config.json").read_text())
        self.assertEqual((cfg["stop_reason"], cfg["epochs"], cfg["epochs_completed"]), ("time_budget", 3, 2.0))
        card = json.loads((out / "model-card.json").read_text())
        self.assertEqual([(e["not_generated"], e["complete"]) for e in card["epochs"]], [(0, True), (2, False)])
        gens = [json.loads(x) for x in (root / "work" / "ckpt" / "epoch-2" / "val_generations.jsonl").read_text().splitlines()]
        self.assertEqual([g["error"] for g in gens], ["not_generated:time_budget"] * 2)
        self.assertTrue((out / "weights" / "adapter.tar.gz").is_file())
        # the cut pass is never selected, whatever its numbers: only epoch 1 was validated on every invoice
        self.assertEqual((cfg["selected_checkpoint"], cfg["selection_basis"]), ("epoch-1", "validation"))
        self.assertEqual(card["validation"]["complete"], True)

    def test_deadline_stops_a_real_generate_call(self):
        """transformers honours DeadlineStop: a call whose line has already passed ends after its first token."""
        orig, seen = T.Run.evaluate, {}

        def evaluate(run, epoch_value):
            if not seen:
                real_generate, lengths = run.model.generate, []

                def spy(**kw):
                    out = real_generate(**kw)
                    lengths.append(out.shape[1] - kw["input_ids"].shape[1])
                    return out

                run.model.eval()  # as inside evaluate(): eval mode (KV cache on) + no_grad
                with mock.patch.object(run.model, "generate", side_effect=spy), run.torch.no_grad():
                    seen["cut"] = run._generate_chunk(run.val_items, time.time() - 1.0)
                    seen["free"] = run._generate_chunk(run.val_items, time.time() + 3600.0)
                run.model.train()
                seen["lengths"] = lengths
            return orig(run, epoch_value)

        with mock.patch.object(T.Run, "evaluate", evaluate):
            self.run_train("deadline")
        self.assertEqual(seen["cut"], [None, None])
        self.assertEqual(seen["lengths"][0], 1)
        self.assertTrue(all(isinstance(t, str) for t in seen["free"]))
        self.assertGreater(seen["lengths"][1], 1)

    def test_no_validated_checkpoint_exits_3_and_packages_nothing(self):
        """No validation pass can finish in time: no fallback — `train` exits 3 and packages/installs nothing."""
        orig = T.Run.evaluate

        def evaluate(run, epoch_value):
            run.deadline = time.time() + run.args.finalize_reserve_s  # only the packaging reserve is left
            return orig(run, epoch_value)

        root = Path(self.tmp.name) / "unvalidated"
        with mock.patch.object(T.Run, "evaluate", evaluate), self.assertRaises(SystemExit) as cm:
            self.run_train("unvalidated")
        self.assertEqual(cm.exception.code, T.EXIT_NOT_VALIDATED)
        out = root / "results" / "train"
        _, rows = read_rows(out / "train-log.csv")
        head, vrows = read_rows(out / "val-log.csv")
        self.assertEqual((len(rows), head, vrows), (2, T.VAL_LOG_HEADER, []))  # epoch 1 trained, nothing validated
        cfg = json.loads((out / "train-config.json").read_text())
        self.assertEqual((cfg["status"], cfg["selected_checkpoint"], cfg["val_loss"], cfg["stop_reason"]),
                         ("failed", None, None, "time_budget"))
        self.assertIn("nothing packaged", cfg["error"])
        self.assertFalse((out / "weights" / "adapter.tar.gz").exists())
        self.assertFalse((out / "model-card.json").exists())
        self.assertFalse((root / "adapter").exists())
        self.assertFalse((root / "work" / "ckpt" / "epoch-1" / "adapter_model.safetensors").exists())


if __name__ == "__main__":
    unittest.main()
