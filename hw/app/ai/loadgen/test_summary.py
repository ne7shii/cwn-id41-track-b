"""Unit tests for summary.py — the hw_checker definitions (standard library only).

    python3 -m unittest discover -s ai/loadgen -p 'test_*.py'
"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "eval"))
import summary as sm  # noqa: E402
from hwclient import iso_ms  # noqa: E402

T0 = 1_797_000_000.0  # level start (Unix s)


def row(start_s, ttft_s=0.5, dur_s=5.0, ct=101, n=4, run=1, config="c3", status=200,
        broken=False, error=None, level=T0, end=True):
    t_start = level + start_s
    t_first = t_start + ttft_s
    t_end = t_first + dur_s
    return {
        "tag": "hw-41b-ra2vua", "config": config, "n": n, "run": run, "user": 0, "item_id": "x",
        "level_start": iso_ms(level), "t_start": iso_ms(t_start),
        "t_first": iso_ms(t_first) if status == 200 else None,
        "t_end": iso_ms(t_end) if end else None,
        "status": status, "request_id": "a" * 32, "x_upstream": "127.0.0.1:8001",
        "completion_tokens": ct, "stream_broken": broken, "error": error,
    }


class NearestRank(unittest.TestCase):
    def test_readme_example_20_values(self):
        xs = list(range(1, 21))
        self.assertEqual(sm.nearest_rank(xs, 0.95), 19)
        self.assertEqual(sm.nearest_rank(xs, 0.05), 1)

    def test_unsorted_and_small(self):
        self.assertEqual(sm.nearest_rank([5, 1, 3], 0.95), 5)
        self.assertEqual(sm.nearest_rank([7], 0.05), 7)
        self.assertIsNone(sm.nearest_rank([], 0.5))

    def test_literal_formula(self):
        xs = list(range(100))
        self.assertEqual(sm.nearest_rank(xs, 0.95), 94)  # ceil(95) - 1
        self.assertEqual(sm.nearest_rank(xs, 0.05), 4)   # ceil(5) - 1


class Window(unittest.TestCase):
    def test_boundaries(self):
        rows = [row(9.999), row(10.0), row(69.999), row(70.0), row(3.0)]
        lv = sm.level_stats(rows)
        self.assertEqual(lv["requests"], 2)
        self.assertEqual(lv["sent_total"], 5)

    def test_late_end_still_counted(self):
        lv = sm.level_stats([row(69.5, dur_s=50.0)])
        self.assertEqual(lv["requests"], 1)
        self.assertEqual(lv["errors"], 0)


class Metrics(unittest.TestCase):
    def test_ttft_speed_tokens(self):
        rows = [row(10 + i, ttft_s=0.25, dur_s=2.0, ct=41) for i in range(20)]
        lv = sm.level_stats(rows)
        self.assertEqual(lv["ttft_p95_ms"], 250)
        self.assertAlmostEqual(lv["speed_p5_tps"], 20.0)  # (41 - 1) / 2 s
        self.assertAlmostEqual(lv["throughput_rps"], 20 / 60, places=4)
        self.assertAlmostEqual(lv["tokens_per_s"], 20 * 41 / 60, places=3)
        self.assertTrue(lv["pass"])

    def test_speed_uses_min_dt(self):
        lv = sm.level_stats([row(10, dur_s=0.0, ct=3)])
        self.assertAlmostEqual(lv["speed_p5_tps"], 2 / 0.001)

    def test_ttft_slo_edge(self):
        self.assertTrue(sm.level_stats([row(10, ttft_s=3.0)])["pass"])
        self.assertFalse(sm.level_stats([row(10, ttft_s=3.001)])["pass"])

    def test_speed_slo_edge(self):
        self.assertTrue(sm.level_stats([row(10, dur_s=2.0, ct=31)])["pass"])        # 15.0
        self.assertFalse(sm.level_stats([row(10, dur_s=2.001, ct=31)])["pass"])     # 14.99

    def test_error_rate_strictly_below_1pct(self):
        ok = [row(10 + i * 0.5) for i in range(99)]
        lv = sm.level_stats(ok + [row(60, status=500, error="http_500")])
        self.assertEqual((lv["requests"], lv["errors"]), (100, 1))
        self.assertEqual(lv["error_rate_pct"], 1.0)
        self.assertFalse(lv["pass"])
        lv = sm.level_stats(ok + [row(60.1)] + [row(60, status=500, error="http_500")])
        self.assertTrue(lv["pass"])  # 1 / 101

    def test_error_kinds(self):
        self.assertTrue(sm.is_error(row(10, ct=1)))
        self.assertTrue(sm.is_error(row(10, ct=None)))
        self.assertTrue(sm.is_error(row(10, broken=True)))
        self.assertTrue(sm.is_error(row(10, status=0, end=False)))
        self.assertTrue(sm.is_error(row(10, status=502)))
        self.assertFalse(sm.is_error(row(10, ct=2)))

    def test_errors_excluded_from_percentiles(self):
        rows = [row(10, ttft_s=0.1), row(11, ttft_s=9.0, ct=1)]
        lv = sm.level_stats(rows)
        self.assertEqual(lv["ttft_p95_ms"], 100)
        self.assertEqual(lv["errors"], 1)

    def test_no_success_fails(self):
        lv = sm.level_stats([row(10, status=0, end=False, error="timeout")])
        self.assertFalse(lv["pass"])
        self.assertIsNone(lv["ttft_p95_ms"])


class Capacity(unittest.TestCase):
    def test_run1_decides(self):
        rows = []
        for n, ttft in ((1, 0.2), (2, 0.2), (4, 5.0), (8, 0.2)):
            rows += [row(10, ttft_s=ttft, n=n, level=T0 + n * 100)]
        rows += [row(10, n=4, run=2, level=T0 + 1000)]          # rerun passes, ignored
        rows += [row(10, n=16, run=2, level=T0 + 2000)]         # run 2 only, ignored
        s = sm.config_summary(rows, "c3")
        self.assertEqual(s["capacity"], 8)
        self.assertEqual([(lv["n"], lv["run"]) for lv in s["levels"]],
                         [(1, 1), (2, 1), (4, 1), (4, 2), (8, 1), (16, 2)])

    def test_none_pass(self):
        self.assertEqual(sm.config_summary([row(10, ttft_s=9, config="c1")], "c1")["capacity"], 0)
        self.assertEqual(sm.config_summary([], "c2"), {"capacity": 0, "levels": []})


class Failover(unittest.TestCase):
    def fo(self, start_s, **kw):
        return row(start_s, config="failover", n=4, **kw)

    def test_buckets(self):
        stop = T0 + 30.4
        rows = [
            self.fo(5, status=500, error="http_500"),                       # 0_30 error
            self.fo(29, ttft_s=0.1, dur_s=0.2),                             # finished before stop → 0_30
            self.fo(29.5, dur_s=2.0, broken=True, error="stream_broken"),   # ends after stop → 30_40
            self.fo(25, status=0, end=False, error="timeout"),              # never ended → 30_40
            self.fo(35, status=502, error="http_502"),                      # 30_40
            self.fo(45),                                                    # 40_90 ok
            self.fo(95),                                                    # outside 90 s → ignored
        ]
        tl = {"t0_utc": iso_ms(T0), "stop_utc": iso_ms(stop), "n_users": 4}
        s = sm.failover_stats(rows, tl)
        self.assertEqual((s["errors_0_30"], s["errors_30_40"], s["errors_40_90"]), (1, 3, 0))
        self.assertEqual((s["stream_broken_0_30"], s["stream_broken_30_40"], s["stream_broken_40_90"]), (0, 1, 0))
        self.assertEqual((s["requests_0_30"], s["requests_30_40"], s["requests_40_90"]), (2, 3, 1))
        self.assertTrue(s["pass"])
        s = sm.failover_stats(rows + [self.fo(50, ct=1)], tl)
        self.assertEqual(s["errors_40_90"], 1)
        self.assertFalse(s["pass"])

    def test_build_summary_keys(self):
        rows = [row(10, config="c1", n=1), self.fo(1)]
        s = sm.build_summary(rows, {"t0_utc": iso_ms(T0), "stop_utc": iso_ms(T0 + 30)}, "hw-41b-ra2vua")
        self.assertEqual(set(s), {"tag", "slo", "c1", "c2", "c3", "failover"})
        lv = s["c1"]["levels"][0]
        for k in ("n", "run", "requests", "error_rate_pct", "throughput_rps", "pass",
                  "ttft_p95_ms", "speed_p5_tps", "tokens_per_s"):
            self.assertIn(k, lv)
        for k in ("n_users", "errors_0_30", "errors_30_40", "errors_40_90", "pass",
                  "stream_broken_0_30", "stream_broken_30_40", "stream_broken_40_90"):
            self.assertIn(k, s["failover"])


if __name__ == "__main__":
    unittest.main()
