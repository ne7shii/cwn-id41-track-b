"""Unit tests of ai/common/answer.py (DESIGN §5.4 · TEST-DATA §2.1 · TD-ANS-1 · problem §6).

Run:  python3 -m unittest discover -s ai/common -p 'test_*.py'   (or: pytest ai/common)
"""
import json
import math
import os
import re
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from answer import (  # noqa: E402
    BadJson, answer_from_raw, conf_pct, diff_cents, gross_logprobs, missing_count, parse_completion,
    parse_fields, pct1, score, strip_fence, text_field, to_cents, truth_from_gt,
)

TD21_AMOUNTS = [
    ("$ 192,81", 19281),
    ("$ 8 825,67", 882567),
    ("$ 10 000,00", 1000000),
    ("$ 9 999,99", 999999),
    ("$ 0,00", 0),
    ("$ 1,005", 101),
    ("abc", None),
    ("", None),
    (None, None),
]

MOCK_GROSS_LOGPROB = math.log(0.905)


def dollars(c: int) -> str:
    s = str(c).rjust(3, "0")
    head = s[:-2]
    parts = []
    while len(head) > 3:
        parts.insert(0, head[-3:])
        head = head[:-3]
    parts.insert(0, head)
    return "$ " + " ".join(parts) + "," + s[-2:]


def _tok(token, logprob):
    b = list(token.encode("utf-8"))
    return {"token": token, "logprob": logprob, "bytes": b, "top_logprobs": [{"token": token, "logprob": logprob, "bytes": b}]}


def _chunks(s):
    return [s[i:i + 3] for i in range(0, len(s), 3)]


def mock_values(file):
    stem = re.sub(r"\.[^.]*$", "", file)
    m = re.match(r"n(\d+)_v(\d+)_g(\d+)_m(\d)", stem)
    g = m.groups() if m else ("10000", "700", "10700", "0")
    return {"net": int(g[0]), "vat": int(g[1]), "gross": int(g[2]), "m": int(g[3])}


def mock_completion(file, fence=False):
    """Same reply format as mock-ai (DESIGN §7.3) · mirror of web/test/unit/fixtures.ts."""
    v = mock_values(file)
    keys = ["invoice_no", "invoice_date", "seller", "client"]
    head = [(k, None if i < v["m"] else "MOCK") for i, k in enumerate(keys)]
    gross_val = None if v["gross"] == 0 else dollars(v["gross"])
    pre = ("{" + ", ".join(f'"{k}": {json.dumps(x)}' for k, x in head)
           + f', "net": {json.dumps(dollars(v["net"]))}, "vat": {json.dumps(dollars(v["vat"]))}, "gross": ')
    gross = "null" if gross_val is None else json.dumps(gross_val)
    opn, cls = ("```json\n", "\n```") if fence else ("", "")
    toks = [_tok(c, -0.01) for c in _chunks(opn + pre)]
    inner = ["null"] if gross_val is None else ['"', *_chunks(gross_val), '"']
    value_toks = inner if gross_val is None else inner[1:-1]
    each = MOCK_GROSS_LOGPROB / len(value_toks)
    for c in inner:
        toks.append(_tok(c, -0.01 if (c == '"' and gross_val is not None) else each))
    toks += [_tok(c, -0.01) for c in _chunks("}" + cls)]
    content = opn + pre + gross + "}" + cls
    return {"choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "logprobs": {"content": toks}}],
            "usage": {"prompt_tokens": 1012, "completion_tokens": len(toks)}}


def completion_of(content, logprob=-0.01):
    return {"choices": [{"message": {"content": content}, "logprobs": {"content": [_tok(c, logprob) for c in _chunks(content)]}}],
            "usage": {"completion_tokens": 1}}


def full(**o):
    base = {"invoice_no": "1", "invoice_date": "2", "seller": "s", "client": "c", "net": "$ 1,00", "vat": "$ 0,00", "gross": "$ 1,00"}
    base.update(o)
    return json.dumps(base, ensure_ascii=False)


class TestCents(unittest.TestCase):
    def test_td21_amounts(self):
        for text, cents in TD21_AMOUNTS:
            self.assertEqual(to_cents(text), cents, text)

    def test_string_arithmetic(self):
        cases = {"$ 1,005": 101, "$ 1,004": 100, "$ 1,0049999": 100, "$ 0,995": 100, "$ 99,999": 10000,
                 "$ 8 825,6": 882560, "$ 107": 10700, "$ 1 234,50": 123450, "$ 0,29": 29,
                 "$ 1 234 567 890 123,45": 123456789012345, "90071992547409,91": 9007199254740991,
                 "90071992547409,92": None}
        for text, cents in cases.items():
            self.assertEqual(to_cents(text), cents, text)

    def test_negative_and_malformed(self):
        self.assertEqual(to_cents("$ -5,00"), -500)
        self.assertEqual(to_cents("-1,005"), -101)
        self.assertEqual(to_cents("-0,00"), 0)
        for bad in ["1,2,3", "$", "-", ",5", "5,", "1e3", "12a", "NaN", "Infinity", "+5,00", "١٢٣", "1.234,56"]:
            self.assertIsNone(to_cents(bad), bad)
        self.assertEqual(to_cents("12\n"), 1200)  # every whitespace is removed (JS \s set)
        self.assertIsNone(to_cents(True))
        self.assertIsNone(to_cents({}))
        self.assertIsNone(to_cents(["1"]))
        self.assertEqual(to_cents(107), 10700)
        self.assertEqual(to_cents(107.0), 10700)
        self.assertEqual(to_cents(107.5), 10750)

    def test_dollars_round_trip(self):
        for c in [0, 1, 2, 29, 700, 10698, 10700, 10702, 65420, 999999, 1000000, 1000001, 1000002, 882567]:
            self.assertEqual(to_cents(dollars(c)), c, dollars(c))


class TestFields(unittest.TestCase):
    def test_text_field(self):
        self.assertIsNone(text_field("   "))
        self.assertIsNone(text_field(""))
        self.assertIsNone(text_field(None))
        self.assertEqual(text_field("  40378170 "), "40378170")
        self.assertEqual(text_field(40378170.0), "40378170")
        self.assertEqual(text_field(False), "false")
        self.assertEqual(text_field(["a", None, 1.0]), "a,,1")
        self.assertEqual(text_field({"a": 1}), "[object Object]")
        f = parse_fields(full(invoice_no="   "))
        self.assertIsNone(f["invoice_no"])
        self.assertEqual(missing_count(f), 1)

    def test_bad_json(self):
        no_gross = json.dumps({"invoice_no": "1", "invoice_date": "2", "seller": "s", "client": "c", "net": "1", "vat": "1"})
        for t in ["not json", "", "{", "[1,2]", "null", '"text"', no_gross, full().replace('"gross"', '"Gross"'),
                  "{'invoice_no': 1}", full(gross=1).replace("1}", "NaN}")]:
            with self.assertRaises(BadJson, msg=t):
                parse_fields(t)
        with self.assertRaises(BadJson):
            parse_completion({"choices": []})
        with self.assertRaises(BadJson):
            parse_completion(None)
        with self.assertRaises(BadJson) as cm:
            parse_completion(completion_of("Sorry, I cannot read this invoice."))
        self.assertEqual(cm.exception.raw["text"], "Sorry, I cannot read this invoice.")

    def test_fence(self):
        body = full(gross="$ 8 825,67")
        for t in ["```json\n" + body + "\n```", "```\n" + body + "\n```", "  ```json " + body + "```  ", "```json\n" + body]:
            self.assertEqual(strip_fence(t), body)
            self.assertEqual(parse_fields(t)["gross_c"], 882567)
        self.assertEqual(strip_fence("  " + body + "\n"), body)

    def test_m_and_d(self):
        f = parse_fields(json.dumps({"invoice_no": None, "invoice_date": " ", "seller": "x", "client": "",
                                     "net": "$ 100,00", "vat": "$ 7,00", "gross": "$ 107,02"}))
        self.assertEqual(missing_count(f), 3)
        self.assertEqual(diff_cents(f), 2)
        self.assertEqual(diff_cents({"net_c": 10000, "vat_c": 700, "gross_c": 10698}), 2)
        self.assertIsNone(diff_cents({"net_c": None, "vat_c": 700, "gross_c": 10698}))


class TestLogprobs(unittest.TestCase):
    def test_td_ans_1(self):
        p = parse_completion(mock_completion("n10000_v700_g10700_m0.jpg"))
        self.assertEqual("".join(t["token"] for t in p["raw"]["logprobs"]), "$ 107,00")
        self.assertEqual(p["answer"], {"invoice_no": "MOCK", "invoice_date": "MOCK", "seller": "MOCK", "client": "MOCK",
                                       "net_c": 10000, "vat_c": 700, "gross_c": 10700, "conf_pct": 90})
        self.assertEqual(list(p["answer"].keys()), ["invoice_no", "invoice_date", "seller", "client", "net_c", "vat_c", "gross_c", "conf_pct"])
        self.assertEqual(list(p["raw"].keys()), ["text", "logprobs", "completion_tokens"])
        self.assertEqual((p["m"], p["d"]), (0, 0))
        self.assertEqual(answer_from_raw(p["raw"]), p["answer"])
        f = parse_completion(mock_completion("n10000_v700_g10700_m0.jpg", fence=True))
        self.assertEqual("".join(t["token"] for t in f["raw"]["logprobs"]), "$ 107,00")
        self.assertEqual(f["answer"]["conf_pct"], 90)
        n = parse_completion(mock_completion("n10000_v700_g0_m2.jpg"))
        self.assertEqual("".join(t["token"] for t in n["raw"]["logprobs"]), "null")
        self.assertIsNone(n["answer"]["gross_c"])
        self.assertEqual(n["answer"]["conf_pct"], 90)

    def test_byte_positions(self):
        content = [_tok('{"seller": "บริษัท', -0.5), _tok(' จำกัด", ', -0.5), _tok('"gross', -0.5), _tok('": "', -0.5),
                   _tok("$ 1", math.log(0.5)), _tok("0,00", math.log(0.5)), _tok('"}', -0.5)]
        self.assertEqual(gross_logprobs(content), [{"token": "$ 1", "logprob": math.log(0.5)}, {"token": "0,00", "logprob": math.log(0.5)}])
        merged = [_tok('{"gross":', -1), _tok(' "$', -0.1), _tok(" 5,00", -0.2), _tok('"', -3), _tok("}", -4)]
        self.assertEqual([t["token"] for t in gross_logprobs(merged)], [' "$', " 5,00"])
        num = [_tok('{"gross": ', -1), _tok("107", -0.25), _tok(".5", -0.25), _tok("}", -1)]
        self.assertEqual([t["token"] for t in gross_logprobs(num)], ["107", ".5"])
        esc = [_tok('{"seller": "x \\"gross\\": y", "gross": "', -1), _tok("$ 2,00", -0.1), _tok('"}', -1)]
        self.assertEqual([t["token"] for t in gross_logprobs(esc)], ["$ 2,00"])
        self.assertEqual(gross_logprobs([{"token": '{"gross": "'}, {"token": "$ 3,00", "logprob": -0.1}, {"token": '"}'}]),
                         [{"token": "$ 3,00", "logprob": -0.1}])
        self.assertEqual(gross_logprobs([_tok('{"net": "$ 1,00"}', -1)]), [])
        self.assertEqual(gross_logprobs(None), [])
        self.assertEqual(gross_logprobs([]), [])

    def test_empty_gross_has_no_tokens(self):
        """"gross": "" → no gross tokens → conf_pct 0 (also when both quotes are one token)."""
        content = json.dumps({"invoice_no": "1", "invoice_date": "2", "seller": "s", "client": "c",
                              "net": "$ 1,00", "vat": "$ 0,00", "gross": ""}, separators=(",", ":"))
        head = content[:content.index('"gross":') + len('"gross":')]
        lp = math.log(0.905)
        variants = [
            [_tok(head, -0.01), _tok('""', lp), _tok("}", -0.01)],      # quotes merged into one token
            [_tok(head, -0.01), _tok('""}', lp)],                       # quotes + closing brace
            [_tok(head[:-3], -0.01), _tok('s":""}', lp)],               # key end, colon and quotes in one token
            [_tok(head, -0.01), _tok('"', lp), _tok('"', lp), _tok("}", -0.01)],  # separate quotes
        ]
        for toks in variants:
            self.assertEqual("".join(t["token"] for t in toks), content)
            p = parse_completion({"choices": [{"message": {"content": content}, "logprobs": {"content": toks}}],
                                  "usage": {"completion_tokens": len(toks)}})
            self.assertEqual(p["raw"]["logprobs"], [], [t["token"] for t in toks])
            self.assertEqual(p["answer"]["conf_pct"], 0)
            self.assertIsNone(p["answer"]["gross_c"])
        self.assertEqual(gross_logprobs([_tok('{"gross": "', lp)]), [])  # cut right after the opening quote
        self.assertEqual([t["token"] for t in gross_logprobs([_tok('{"gross": ', -1), _tok('"5"', lp), _tok("}", -1)])], ['"5"'])

    def test_conf_pct(self):
        self.assertEqual(conf_pct([]), 0)
        self.assertEqual(conf_pct(None), 0)
        self.assertEqual(conf_pct([{"logprob": 0}]), 100)
        self.assertEqual(conf_pct([{"logprob": math.log(0.905)}]), 90)
        self.assertEqual(conf_pct([{"logprob": math.log(0.5)}, {"logprob": math.log(0.5)}]), 25)
        self.assertEqual(conf_pct([{"logprob": math.log(0.0099)}]), 0)
        self.assertEqual(conf_pct([{"logprob": -9999}]), 0)
        self.assertEqual(conf_pct([{"logprob": 5}]), 100)
        self.assertEqual(conf_pct([{"logprob": 1000}]), 100)
        self.assertEqual(conf_pct([{"logprob": -0.0001}]), 99)


class TestScore(unittest.TestCase):
    def test_truth_from_gt(self):
        gt = json.dumps({"gt_parse": {"header": {"invoice_no": "40378170", "invoice_date": "10/15/2012",
                                                 "seller": "Patel, Thompson and Montgomery ", "client": "Jackson, Odonnell and Jackson"},
                                      "summary": {"total_net_worth": "$ 8 250,00", "total_vat": "$ 575,67", "total_gross_worth": "$ 8 825,67"}}})
        self.assertEqual(truth_from_gt(gt), {"invoice_no": "40378170", "invoice_date": "10/15/2012",
                                             "seller": "Patel, Thompson and Montgomery", "client": "Jackson, Odonnell and Jackson",
                                             "net_c": 825000, "vat_c": 57567, "gross_c": 882567})

    def test_problem_6_worked_example(self):
        t = {"invoice_no": "1", "invoice_date": "d", "gross_c": 100}
        rows = [
            (dict(t), t),
            (dict(t), t),
            ({**t, "invoice_no": "x"}, t),
            ({**t, "invoice_date": "x"}, t),
            ({**t, "gross_c": 99}, t),
        ]
        self.assertEqual(score(rows), {"n": 5, "acc_invoice_no": 80.0, "acc_invoice_date": 80.0, "acc_gross": 80.0, "acc_all": 40.0})

    def test_null_answer_is_wrong_everywhere(self):
        t = {"invoice_no": "1", "invoice_date": "d", "gross_c": 100}
        self.assertEqual(score([(None, t), (dict(t), t)])["acc_all"], 50.0)
        self.assertEqual(pct1(7, 16), 43.8)
        self.assertEqual(pct1(1, 16), 6.3)
        self.assertEqual(pct1(21, 26), 80.8)
        self.assertIsNone(pct1(0, 0))


if __name__ == "__main__":
    unittest.main()
