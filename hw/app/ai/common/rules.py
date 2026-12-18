"""R1–R4 + G7 (status of one invoice) and the daily report G9–G11.

Python twin of web/lib/rules.ts (status) and web/lib/report.ts (report rows · CSV): same results.
The evaluation side never reads BUG_MODE: thresholds are always the correct ones.
"""
from __future__ import annotations

from typing import Iterable, Mapping, Sequence

D_ALERT_ABOVE = 1           # R1: D > 1 → ALERT
GROSS_WARN_MIN = 1_000_000  # R2: gross_c ≥ 1,000,000 → at least WARN
URGENT_MAX = 5
QUEUE_CAP = 200

RANK = {"OK": 0, "WARN": 1, "ALERT": 2, "INVALID": 3}
RULE_STATUSES = ("OK", "WARN", "ALERT", "INVALID")
FINAL_STATUSES = ("OK", "WARN", "ALERT", "INVALID", "ERROR")
TEXT_FIELDS = ("invoice_no", "invoice_date", "seller", "client")


def max_status(a: str, b: str) -> str:
    """G7 order INVALID > ALERT > WARN > OK."""
    return b if RANK[b] > RANK[a] else a


def status_of(a: Mapping) -> str:
    """a = {"net_c", "vat_c", "gross_c", "m"} → OK / WARN / ALERT / INVALID."""
    net, vat, gross, m = a.get("net_c"), a.get("vat_c"), a.get("gross_c"), a["m"]
    if gross is None or gross <= 0:                                      # R4
        return "INVALID"
    s = "OK"
    if net is not None and vat is not None and abs(net + vat - gross) > D_ALERT_ABOVE:
        s = max_status(s, "ALERT")                                       # R1
    if gross >= GROSS_WARN_MIN:
        s = max_status(s, "WARN")                                        # R2
    if m == 1:
        s = max_status(s, "WARN")                                        # R3
    elif m >= 2:
        s = max_status(s, "ALERT")
    return s                                                             # G7


def status_of_answer(ans: Mapping) -> str:
    """Status of a converted answer (M counted from the 4 header fields)."""
    m = sum(1 for k in TEXT_FIELDS if ans.get(k) is None)
    return status_of({"net_c": ans.get("net_c"), "vat_c": ans.get("vat_c"), "gross_c": ans.get("gross_c"), "m": m})


# ---- daily report per unit: G9 (ok rate) · G10 (red) · G11 (CSV) · twin of web/lib/report.ts ----

UNITS = ("U1", "U2")
CSV_HEADER = "date,unit,total,ok,warn,alert,invalid,error,ok_rate"
RED_BELOW_R10 = 800  # G10: red when the rate × 10 is below 800 (below 80.0)
COUNT_KEYS = ("ok", "warn", "alert", "invalid", "error")


def empty_counts() -> dict:
    return {k: 0 for k in COUNT_KEYS}


def count_statuses(statuses: Iterable[str]) -> dict:
    """Count final statuses (after overrides) · QUEUED / PROCESSING / unknown values are ignored."""
    c = empty_counts()
    for s in statuses:
        if s in FINAL_STATUSES:
            c[s.lower()] += 1
    return c


def ok_rate10(c: Mapping) -> int | None:
    """G9: d = ok + warn + alert · d = 0 → None · r10 = floor((2000 × ok + d) / (2 × d)) (integers only)."""
    d = c["ok"] + c["warn"] + c["alert"]
    if d == 0:
        return None
    return (2000 * c["ok"] + d) // (2 * d)


def format_rate(r10: int | None) -> str:
    """r10 → "79.9" · None → "NA"."""
    if r10 is None:
        return "NA"
    return f"{r10 // 10}.{r10 % 10}"


def alert_of(r10: int | None) -> str:
    """G10: "red" when the rate is below 80.0 · NA → "none"."""
    return "red" if r10 is not None and r10 < RED_BELOW_R10 else "none"


def report_row(date: str, unit: str, counts: Mapping) -> dict:
    """Same keys and values as buildRow() in web/lib/report.ts."""
    c = {**empty_counts(), **{k: counts[k] for k in COUNT_KEYS if k in counts}}
    r10 = ok_rate10(c)
    return {
        "date": date,
        "unit": unit,
        "total": sum(c[k] for k in COUNT_KEYS),
        **c,
        "ok_rate10": r10,
        "ok_rate": format_rate(r10),
        "alert_flag": alert_of(r10),
    }


def build_report(date: str, counts_by_unit: Mapping[str, Mapping]) -> list[dict]:
    """One row per unit (U1, U2 — always both, zeros when nothing was sent)."""
    return [report_row(date, u, counts_by_unit.get(u) or {}) for u in UNITS]


def to_csv(rows: Sequence[Mapping]) -> str:
    """G11 CSV: header + one line per row, "\\n" line ends."""
    lines = [",".join(str(r[k]) for k in ("date", "unit", "total", *COUNT_KEYS, "ok_rate")) for r in rows]
    return "\n".join([CSV_HEADER, *lines]) + "\n"
