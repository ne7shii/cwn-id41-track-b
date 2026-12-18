"""Unit tests of ai/common/rules.py (R1–R4 · G7 · TEST-DATA §2) through answer.py.

Run:  python3 -m unittest discover -s ai/common -p 'test_*.py'   (or: pytest ai/common)
"""
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from answer import parse_completion, parse_fields  # noqa: E402
from rules import D_ALERT_ABOVE, GROSS_WARN_MIN, QUEUE_CAP, URGENT_MAX, max_status, status_of, status_of_answer  # noqa: E402
from test_answer import mock_completion  # noqa: E402

# (TD id, file, D, expected status) · TEST-DATA §2
TD2_FILES = [
    ("TD-R1-1", "n10000_v700_g10700_m0.jpg", 0, "OK"),
    ("TD-R1-2", "n10000_v700_g10701_m0.jpg", 1, "OK"),
    ("TD-R1-3", "n10000_v700_g10702_m0.jpg", 2, "ALERT"),
    ("TD-R1-4", "n10000_v700_g10698_m0.jpg", 2, "ALERT"),
    ("TD-R1-5", "n10000_v700_g10699_m0.jpg", 1, "OK"),
    ("TD-R2-1", "n934579_v65420_g999999_m0.jpg", 0, "OK"),
    ("TD-R2-2", "n934579_v65421_g1000000_m0.jpg", 0, "WARN"),
    ("TD-R2-3", "n934579_v65422_g1000001_m0.jpg", 0, "WARN"),
    ("TD-R3-1", "n10000_v700_g10700_m0.jpg", 0, "OK"),
    ("TD-R3-2", "n10000_v700_g10700_m1.jpg", 0, "WARN"),
    ("TD-R3-3", "n10000_v700_g10700_m2.jpg", 0, "ALERT"),
    ("TD-R3-4", "n10000_v700_g10700_m3.jpg", 0, "ALERT"),
    ("TD-R3-5", "n10000_v700_g10700_m4.jpg", 0, "ALERT"),
    ("TD-R4-1", "n0_v0_g0_m0.jpg", None, "INVALID"),
    ("TD-R4-2", "n1_v0_g1_m0.jpg", 0, "OK"),
    ("TD-R4-3", "n2_v0_g2_m0.jpg", 0, "OK"),
    ("TD-PRI-1", "n934579_v65421_g1000000_m2.jpg", 0, "ALERT"),
    ("TD-PRI-2", "n10000_v700_g0_m2.jpg", None, "INVALID"),
    ("TD-PRI-3", "n934579_v65421_g1000000_m1.jpg", 0, "WARN"),
    ("TD-PRI-4", "n934579_v65421_g1000002_m0.jpg", 2, "ALERT"),
    ("TD-PRI-5", "n10000_v700_g10702_m1.jpg", 2, "ALERT"),
    ("TD-MOCK-1", "scan.jpg", 0, "OK"),
    ("TD-MOCK-2", "n10000_v700_g10702_m0_a.jpg", 2, "ALERT"),
    ("TD-MOCK-3", "n10000_v700_g10700_m1.png", 0, "WARN"),
]


class TestRules(unittest.TestCase):
    def test_constants_never_use_bug_mode(self):
        old = os.environ.get("BUG_MODE")
        os.environ["BUG_MODE"] = "1"
        try:
            import importlib
            import rules
            importlib.reload(rules)
            self.assertEqual((rules.D_ALERT_ABOVE, rules.GROSS_WARN_MIN, rules.QUEUE_CAP), (1, 1_000_000, 200))
        finally:
            if old is None:
                os.environ.pop("BUG_MODE", None)
            else:
                os.environ["BUG_MODE"] = old
        self.assertEqual((D_ALERT_ABOVE, GROSS_WARN_MIN, URGENT_MAX, QUEUE_CAP), (1, 1_000_000, 5, 200))

    def test_td2_files(self):
        for tid, file, d, status in TD2_FILES:
            p = parse_completion(mock_completion(file))
            self.assertEqual(p["d"], d, f"{tid} D")
            self.assertEqual(status_of({**p["answer"], "m": p["m"]}), status, f"{tid} {file}")
            self.assertEqual(status_of_answer(p["answer"]), status, f"{tid} {file}")
            self.assertEqual(p["answer"]["conf_pct"], 90, tid)

    def test_r4_zero_and_negative(self):
        def f(gross):
            return parse_fields(json.dumps({"invoice_no": "1", "invoice_date": "2", "seller": "s", "client": "c",
                                            "net": "$ 0,00", "vat": "$ 0,00", "gross": gross}))
        zero = f("$ 0,00")
        self.assertEqual(zero["gross_c"], 0)
        self.assertEqual(status_of_answer(zero), "INVALID")   # TD-R4-4
        neg = f("$ -5,00")
        self.assertEqual(neg["gross_c"], -500)
        self.assertEqual(status_of_answer(neg), "INVALID")    # TD-R4-5

    def test_r1_skipped_and_g7(self):
        self.assertEqual(status_of({"net_c": None, "vat_c": 700, "gross_c": 99999, "m": 0}), "OK")
        self.assertEqual(status_of({"net_c": 1, "vat_c": None, "gross_c": 99999, "m": 0}), "OK")
        self.assertEqual(status_of({"net_c": None, "vat_c": None, "gross_c": None, "m": 4}), "INVALID")
        self.assertEqual(status_of({"net_c": 0, "vat_c": 0, "gross_c": 2_000_000, "m": 1}), "ALERT")
        self.assertEqual(max_status("WARN", "OK"), "WARN")
        self.assertEqual(max_status("ALERT", "INVALID"), "INVALID")
        self.assertEqual(max_status("ALERT", "WARN"), "ALERT")


if __name__ == "__main__":
    unittest.main()
