"""Convert a model reply into `raw` + `answer` (DESIGN §5.4) and score predictions (problem §6).

Python twin of web/lib/answer.ts: every function here gives the same result as its
TypeScript counterpart (JS String()/trim()/JSON.parse semantics are reproduced on purpose).
Standard library only.

    from answer import parse_completion, answer_from_raw, to_cents, score, truth_from_gt
"""
from __future__ import annotations

import json
import math
import re
from decimal import Decimal
from typing import Any, Iterable, Mapping

__all__ = [
    "BadJson", "TEXT_FIELDS", "AMOUNT_FIELDS", "ANSWER_KEYS",
    "to_cents", "text_field", "strip_fence", "parse_fields", "missing_count", "diff_cents",
    "gross_span", "gross_logprobs", "conf_pct", "answer_from_raw", "parse_completion",
    "truth_from_gt", "pct1", "score",
]

TEXT_FIELDS = ("invoice_no", "invoice_date", "seller", "client")
AMOUNT_FIELDS = ("net", "vat", "gross")
ANSWER_KEYS = TEXT_FIELDS + AMOUNT_FIELDS

MAX_SAFE = 9007199254740991  # Number.MAX_SAFE_INTEGER
NO_LOGPROB = -9999.0  # what vLLM reports for -inf; used when a token has no numeric logprob

# Whitespace of JS String.prototype.trim() and regex \s (Python's str.strip()/\s differ slightly).
_WS = "\t\n\v\f\r   " + "".join(chr(c) for c in range(0x2000, 0x200B)) + "    　﻿"
_STRIP_AMOUNT = re.compile("[$" + re.escape(_WS) + "]")
_AMOUNT_RE = re.compile(r"(-?)([0-9]+)(?:\.([0-9]+))?")
_FENCE_RE = re.compile(r"```[A-Za-z0-9_-]*[ \t]*\n?(.*?)(?:```|\Z)", re.S)


class BadJson(ValueError):
    """Model reply is not a JSON object with all 7 keys (error = bad_json → G5 retry)."""

    def __init__(self, message: str, raw: dict | None = None):
        super().__init__(message)
        self.raw = raw


def _trim(s: str) -> str:
    return s.strip(_WS)


def _js_num(x: float) -> str:
    """JS Number.prototype.toString() for a double."""
    if x != x:
        return "NaN"
    if x == 0:
        return "0"
    if x < 0:
        return "-" + _js_num(-x)
    if math.isinf(x):
        return "Infinity"
    _, digits, exp = Decimal(repr(x)).as_tuple()
    ds = list(digits)
    while len(ds) > 1 and ds[-1] == 0:
        ds.pop()
        exp += 1
    s = "".join(map(str, ds))
    k = len(s)
    n = exp + k
    if k <= n <= 21:
        return s + "0" * (n - k)
    if 0 < n <= 21:
        return s[:n] + "." + s[n:]
    if -6 < n <= 0:
        return "0." + "0" * (-n) + s
    e = n - 1
    return (s if k == 1 else s[0] + "." + s[1:]) + "e" + ("+" if e >= 0 else "-") + str(abs(e))


def _to_float(v: int | float) -> float:
    try:
        return float(v)
    except OverflowError:
        return math.inf if v > 0 else -math.inf


def _js_str(v: Any) -> str:
    """JS String(v) for values produced by JSON.parse."""
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, str):
        return v
    if isinstance(v, (int, float)):
        return _js_num(_to_float(v))
    if isinstance(v, list):
        return ",".join("" if e is None else _js_str(e) for e in v)
    if isinstance(v, dict):
        return "[object Object]"
    return str(v)


def to_cents(v: Any) -> int | None:
    """Amount text → integer cents with string arithmetic (round half up on the 3rd decimal) · else None."""
    if isinstance(v, bool):
        return None
    if isinstance(v, str):
        s = v
    elif isinstance(v, (int, float)):
        s = _js_num(_to_float(v))
    else:
        return None
    s = _STRIP_AMOUNT.sub("", s).replace(",", ".")
    m = _AMOUNT_RE.fullmatch(s)
    if not m:
        return None
    frac = m.group(3) or ""
    cents = int(m.group(2)) * 100 + int((frac + "00")[:2])
    if len(frac) >= 3 and frac[2] >= "5":
        cents += 1
    if cents > MAX_SAFE:
        return None
    return -cents if m.group(1) == "-" and cents != 0 else cents


def text_field(v: Any) -> str | None:
    """Header field: String(v).trim() · None or empty → None."""
    if v is None:
        return None
    s = _trim(_js_str(v))
    return s or None


def strip_fence(text: str) -> str:
    """Remove a ``` / ```json fence (closing fence optional) and surrounding whitespace."""
    t = _trim(text)
    m = _FENCE_RE.search(t)
    return _trim(m.group(1)) if m else t


def _reject_constant(name: str):
    raise ValueError(f"invalid JSON constant {name}")


def parse_fields(text: str) -> dict:
    """Model text → the 7 converted fields · raises BadJson if not an object with all 7 keys."""
    try:
        obj = json.loads(strip_fence(text), parse_int=float, parse_constant=_reject_constant)
    except Exception:  # JSONDecodeError, RecursionError, ...
        raise BadJson("bad_json: not JSON") from None
    if not isinstance(obj, dict):
        raise BadJson("bad_json: not an object")
    for k in ANSWER_KEYS:
        if k not in obj:
            raise BadJson(f"bad_json: missing {k}")
    return {
        "invoice_no": text_field(obj["invoice_no"]),
        "invoice_date": text_field(obj["invoice_date"]),
        "seller": text_field(obj["seller"]),
        "client": text_field(obj["client"]),
        "net_c": to_cents(obj["net"]),
        "vat_c": to_cents(obj["vat"]),
        "gross_c": to_cents(obj["gross"]),
    }


def missing_count(a: Mapping) -> int:
    """M = number of None header fields (0–4)."""
    return sum(1 for k in TEXT_FIELDS if a.get(k) is None)


def diff_cents(a: Mapping) -> int | None:
    """D = |net_c + vat_c − gross_c| when all three are known, else None."""
    n, v, g = a.get("net_c"), a.get("vat_c"), a.get("gross_c")
    if n is None or v is None or g is None:
        return None
    return abs(n + v - g)


def _u8(x: Any) -> int:
    # JS Uint8Array.from() element conversion (ToUint8)
    if x is True:
        return 1
    if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x):
        return int(x) & 0xFF
    return 0


def _token_bytes(t: Mapping) -> bytes:
    b = t.get("bytes")
    if isinstance(b, list):
        return bytes(_u8(x) for x in b)
    tok = t.get("token")
    return (tok if isinstance(tok, str) else "").encode("utf-8", "surrogatepass")


_JSON_WS = b" \t\n\r"
_LITERAL = frozenset(b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz+-.")
_KEY = b'"gross"'


def gross_span(b: bytes) -> tuple[int, int] | None:
    """Byte span [start, end) of the value of "gross": text inside the quotes, or the bare word (null / number)."""
    i = b.find(_KEY)
    while i != -1:
        nxt = b.find(_KEY, i + 1)
        if i > 0 and b[i - 1] == 0x5C:  # \"gross\" inside another string
            i = nxt
            continue
        p = i + len(_KEY)
        while p < len(b) and b[p] in _JSON_WS:
            p += 1
        if p >= len(b) or b[p] != 0x3A:  # ":"
            i = nxt
            continue
        p += 1
        while p < len(b) and b[p] in _JSON_WS:
            p += 1
        if p >= len(b):
            return None
        if b[p] == 0x22:
            start = q = p + 1
            while q < len(b) and b[q] != 0x22:
                q += 2 if b[q] == 0x5C else 1
            return (start, min(q, len(b)))
        q = p
        while q < len(b) and b[q] in _LITERAL:
            q += 1
        return (p, q) if q > p else None
    return None


def gross_logprobs(content: Any) -> list[dict]:
    """Tokens (in order) whose byte range overlaps the value of "gross" → [{"token", "logprob"}]."""
    if not isinstance(content, list) or not content:
        return []
    toks = [t if isinstance(t, dict) else {} for t in content]
    parts = [_token_bytes(t) for t in toks]
    span = gross_span(b"".join(parts))
    # No value bytes (e.g. "gross": "" where both quotes are one token '""') → no tokens → conf_pct 0.
    if span is None or span[0] >= span[1]:
        return []
    out = []
    pos = 0
    for t, p in zip(toks, parts):
        s, e = pos, pos + len(p)
        pos = e
        if s < span[1] and e > span[0]:
            lp = t.get("logprob")
            tok = t.get("token")
            out.append({
                "token": tok if isinstance(tok, str) else "",
                "logprob": lp if isinstance(lp, (int, float)) and not isinstance(lp, bool) else NO_LOGPROB,
            })
    return out


def conf_pct(lps: Iterable[Mapping] | None) -> int:
    """⌊exp(Σ logprob) × 100⌋ clamped to 0–100 · no tokens → 0."""
    lps = list(lps or [])
    if not lps:
        return 0
    s = 0.0
    for t in lps:  # left-to-right like JS (Python ≥3.12 sum() is compensated → may differ)
        s += t["logprob"]
    try:
        x = math.exp(s) * 100
    except OverflowError:
        return 100
    if x != x or x <= 0:
        return 0
    if x >= 100:
        return 100
    return math.floor(x)


def answer_from_raw(raw: Mapping) -> dict:
    """Recompute `answer` from a stored `raw` ({text, logprobs, ...}) · raises BadJson."""
    return {**parse_fields(raw["text"]), "conf_pct": conf_pct(raw.get("logprobs"))}


def _int_or_none(x: Any) -> int | None:
    # JS: typeof x === "number" && Number.isInteger(x)
    if isinstance(x, bool):
        return None
    if isinstance(x, int):
        return x
    if isinstance(x, float) and x.is_integer():
        return int(x)
    return None


def parse_completion(resp: Any) -> dict:
    """Non-stream /v1/chat/completions body → {"raw", "answer", "m", "d"} · raises BadJson (with .raw)."""
    r = resp if isinstance(resp, dict) else {}
    choices = r.get("choices")
    choice = choices[0] if isinstance(choices, list) and choices and isinstance(choices[0], dict) else {}
    msg = choice.get("message") if isinstance(choice.get("message"), dict) else {}
    text = msg.get("content")
    lp = choice.get("logprobs") if isinstance(choice.get("logprobs"), dict) else {}
    usage = r.get("usage") if isinstance(r.get("usage"), dict) else {}
    ct = usage.get("completion_tokens")
    raw = {
        "text": text if isinstance(text, str) else "",
        "logprobs": gross_logprobs(lp.get("content")),
        "completion_tokens": _int_or_none(ct),
    }
    if not isinstance(text, str):
        raise BadJson("bad_json: no message content", raw)
    try:
        ans = answer_from_raw(raw)
    except BadJson as e:
        raise BadJson(str(e), raw) from None
    return {"raw": raw, "answer": ans, "m": missing_count(ans), "d": diff_cents(ans)}


# ---- ground truth and scoring (problem §2, §6) ----

def truth_from_gt(gt: Any) -> dict:
    """Dataset `ground_truth` (JSON text or dict, with or without `gt_parse`) → the 7 answer fields."""
    if isinstance(gt, str):
        gt = json.loads(gt)
    if isinstance(gt, dict) and isinstance(gt.get("gt_parse"), dict):
        gt = gt["gt_parse"]
    h = gt.get("header") or {}
    s = gt.get("summary") or {}
    return {
        "invoice_no": text_field(h.get("invoice_no")),
        "invoice_date": text_field(h.get("invoice_date")),
        "seller": text_field(h.get("seller")),
        "client": text_field(h.get("client")),
        "net_c": to_cents(s.get("total_net_worth")),
        "vat_c": to_cents(s.get("total_vat")),
        "gross_c": to_cents(s.get("total_gross_worth")),
    }


def pct1(count: int, n: int) -> float | None:
    """count ÷ n × 100 rounded half up to 1 decimal with integers · n = 0 → None."""
    if n <= 0:
        return None
    return ((2000 * count + n) // (2 * n)) / 10


def score(rows: Iterable[tuple[Mapping | None, Mapping]]) -> dict:
    """rows = (answer or None, truth) per invoice · answer None = wrong on every field.

    Returns {"n", "acc_invoice_no", "acc_invoice_date", "acc_gross", "acc_all"} (1 decimal).
    """
    n = c_no = c_date = c_gross = c_all = 0
    for ans, truth in rows:
        n += 1
        if ans is None:
            continue
        ok_no = ans.get("invoice_no") == truth.get("invoice_no")
        ok_date = ans.get("invoice_date") == truth.get("invoice_date")
        ok_gross = ans.get("gross_c") == truth.get("gross_c")
        c_no += ok_no
        c_date += ok_date
        c_gross += ok_gross
        c_all += ok_no and ok_date and ok_gross
    return {
        "n": n,
        "acc_invoice_no": pct1(c_no, n),
        "acc_invoice_date": pct1(c_date, n),
        "acc_gross": pct1(c_gross, n),
        "acc_all": pct1(c_all, n),
    }
