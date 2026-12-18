"""Unit tests of the daily report in ai/common/rules.py (G9 · G10 · G11 · TEST-DATA §3.1).

Every §3.1 row is rebuilt from its data column: the files staff1 (U1) sends on one day go through
mock reply → answer.py → rules.py, poison files end as ERROR (G5), then the reviewer overrides apply.
Mirror of web/test/unit/report.test.ts.

Run:  python3 -m unittest discover -s ai/common -p 'test_*.py'   (or: pytest ai/common)
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from answer import parse_completion  # noqa: E402
from rules import (  # noqa: E402
    CSV_HEADER, UNITS, alert_of, build_report, count_statuses, format_rate, ok_rate10, report_row,
    status_of_answer, to_csv,
)
from test_answer import mock_completion  # noqa: E402

F_OK = "n10000_v700_g10700_m0.jpg"          # OK
F_WARN = "n10000_v700_g10700_m1.jpg"        # WARN (M 1)
F_ALERT = "n10000_v700_g10702_m0.jpg"       # ALERT (D 2)
F_INVALID = "n0_v0_g0_m0.jpg"               # INVALID (gross null)
F_POISON = "poison_n10000_v700_g10700_m0.jpg"  # HTTP 500 every attempt → ERROR

G10_1 = [(F_OK, 107), (F_WARN, 27)]
G10_2 = [(F_OK, 4), (F_ALERT, 1)]
G9_1 = G10_2 + [(F_INVALID, 3), (F_POISON, 2)]

# (TD id, sends, overrides, (OK, WARN, ALERT, INVALID, ERROR), data-ok-rate, data-alert, data-total)
TD31 = [
    ("TD-G10-1", G10_1, [], (107, 27, 0, 0, 0), "79.9", "red", 134),
    ("TD-G10-2", G10_2, [], (4, 0, 1, 0, 0), "80.0", "none", 5),
    ("TD-G10-3", [(F_OK, 109), (F_WARN, 27)], [], (109, 27, 0, 0, 0), "80.1", "none", 136),
    ("TD-G9-1", G9_1, [], (4, 0, 1, 3, 2), "80.0", "none", 10),
    ("TD-G9-2", [(F_INVALID, 2)], [], (0, 0, 0, 2, 0), "NA", "none", 2),
    ("TD-G9-3", [(F_OK, 7), (F_WARN, 9)], [], (7, 9, 0, 0, 0), "43.8", "red", 16),
    ("TD-G9-4", G10_2, [("ALERT", "WARN")], (4, 1, 0, 0, 0), "80.0", "none", 5),
    ("TD-G9-5", G10_1, [("WARN", "OK")], (108, 26, 0, 0, 0), "80.6", "none", 134),
    ("TD-G9-6", G10_2, [("OK", "ALERT")], (3, 0, 2, 0, 0), "60.0", "red", 5),
]

TD_G11_1_CSV = ("date,unit,total,ok,warn,alert,invalid,error,ok_rate\n"
                "<date>,U1,10,4,0,1,3,2,80.0\n"
                "<date>,U2,0,0,0,0,0,0,NA\n")


def final_status(file: str) -> str:
    if "poison" in file:
        return "ERROR"
    return status_of_answer(parse_completion(mock_completion(file))["answer"])


def day_statuses(sends, overrides=()):
    """Statuses of the day after sending and applying overrides (each to the first row with status `from`)."""
    out = [final_status(f) for f, n in sends for _ in range(n)]
    for frm, to in overrides:
        out[out.index(frm)] = to
    return out


def counts_tuple(row):
    return (row["ok"], row["warn"], row["alert"], row["invalid"], row["error"])


class TestReport(unittest.TestCase):
    def test_td31_every_row(self):
        for tid, sends, overrides, counts, rate, alert, total in TD31:
            row = report_row("2026-12-18", "U1", count_statuses(day_statuses(sends, overrides)))
            self.assertEqual(counts_tuple(row), counts, f"{tid} counts")
            self.assertEqual(row["ok_rate"], rate, f"{tid} data-ok-rate")
            self.assertEqual(row["alert_flag"], alert, f"{tid} data-alert")
            self.assertEqual(row["total"], total, f"{tid} data-total")

    def test_g9_4_keeps_denominator(self):
        before = count_statuses(day_statuses(G10_2))
        after = count_statuses(day_statuses(G10_2, [("ALERT", "WARN")]))
        self.assertEqual(ok_rate10(before), ok_rate10(after))
        self.assertEqual(ok_rate10(after), 800)

    def test_td_g11_1_csv(self):
        rows = build_report("2026-12-18", {"U1": count_statuses(day_statuses(G9_1))})
        self.assertEqual(to_csv(rows), TD_G11_1_CSV.replace("<date>", "2026-12-18"))
        self.assertEqual(CSV_HEADER, "date,unit,total,ok,warn,alert,invalid,error,ok_rate")
        self.assertEqual([r["unit"] for r in rows], list(UNITS))
        self.assertEqual([(r["unit"], r["total"], r["ok_rate"], r["alert_flag"]) for r in rows],
                         [("U1", 10, "80.0", "none"), ("U2", 0, "NA", "none")])

    def test_g9_rounding_with_integers(self):
        def rate(ok, d):
            return format_rate(ok_rate10({"ok": ok, "warn": d - ok, "alert": 0}))
        for (ok, d), want in {(1, 16): "6.3", (7, 16): "43.8", (21, 26): "80.8", (107, 134): "79.9", (109, 136): "80.1",
                              (0, 3): "0.0", (5, 5): "100.0", (1, 3): "33.3", (2, 3): "66.7"}.items():
            self.assertEqual(rate(ok, d), want, f"{ok}/{d}")
        self.assertIsNone(ok_rate10({"ok": 0, "warn": 0, "alert": 0}))
        self.assertEqual(format_rate(None), "NA")
        for d in range(1, 201):  # exact rational rounding half up: 2·d·r10 ≤ 2000·ok + d < 2·d·(r10 + 1)
            for ok in range(d + 1):
                r10 = ok_rate10({"ok": ok, "warn": d - ok, "alert": 0})
                self.assertTrue(2 * d * r10 <= 2000 * ok + d < 2 * d * (r10 + 1), f"{ok}/{d}")

    def test_g10_red_below_80(self):
        self.assertEqual(alert_of(799), "red")
        self.assertEqual(alert_of(800), "none")
        self.assertEqual(alert_of(801), "none")
        self.assertEqual(alert_of(None), "none")
        self.assertEqual(alert_of(0), "red")

    def test_count_statuses_final_only(self):
        self.assertEqual(count_statuses(["OK", "OK", "WARN", "ALERT", "INVALID", "ERROR", "QUEUED", "PROCESSING"]),
                         {"ok": 2, "warn": 1, "alert": 1, "invalid": 1, "error": 1})


if __name__ == "__main__":
    unittest.main()
