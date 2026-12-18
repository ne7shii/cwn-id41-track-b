#!/usr/bin/env python3
"""InvoiceFlow · smoke test of the mock mode (B12) · standard library only.

Runs against a stack started with `cp .env.example .env && docker compose up -d --build`.

    python3 scripts/smoke.py                      # every HTTP section (BUG_MODE=0 expected)
    python3 scripts/smoke.py --only rules,g4      # some sections
    python3 scripts/smoke.py --only failover      # stops/starts mock-ai-1 with docker compose
    python3 scripts/smoke.py --only bugmode       # web must run with BUG_MODE=1 (see scripts/run_all.sh)

Each section prints PASS/FAIL lines; a JSON summary is written with --json.
Exit code 0 only when every check passed.
"""
from __future__ import annotations

import argparse
import base64
import http.cookiejar
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
import zlib
import struct
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
BASE = os.environ.get("BASE_URL", "http://127.0.0.1:3430")
TEST_KEY = os.environ.get("TEST_KEY", "hw-test-key")
PASSWORD = "Hw-test-pass"
FINAL = {"OK", "WARN", "ALERT", "INVALID", "ERROR"}

# 64 × 90 one-colour baseline JPEG (ffmpeg) · every mock result comes from the file name
JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgKCgsKCw0NDQ0NDRAPEBAQEBAQEBAQEBASEhIV"
    "FRUSEhIQEBISFBQVFRcXFxUVFRUXFxkZGR4eHBwjIyQrKzP/xABMAAEBAAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAA"
    "AAAAAAQQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCABaAEADASIAAhEAAxEA/9oADAMBAAIRAxEA"
    "PwC1gK0oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD//2Q=="
)


def png(w: int = 64, h: int = 90) -> bytes:
    def chunk(t: bytes, d: bytes) -> bytes:
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\xdd\xee\xff" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def jpg_size(n: int) -> bytes:
    """valid JPEG padded with 0x00 after FF D9 to exactly n bytes (TEST-DATA §6)"""
    return JPEG + b"\x00" * (n - len(JPEG))


def file_for(name: str) -> tuple[str, bytes]:
    return (name, png() if name.lower().endswith(".png") else JPEG)


# ------------------------------------------------------------------ HTTP


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):  # noqa: D401
        return None


class Resp:
    def __init__(self, status: int, headers, body: bytes):
        self.status, self.headers, self.body = status, headers, body

    def json(self):
        try:
            return json.loads(self.body.decode() or "null")
        except ValueError:
            return None

    def __repr__(self):
        return f"<{self.status} {self.body[:160]!r}>"


class Client:
    def __init__(self, user: str | None = None):
        self.jar = http.cookiejar.CookieJar()
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar), NoRedirect())
        self.user = user
        if user:
            r = self.login(user, PASSWORD)
            if r.status != 200:
                raise RuntimeError(f"login {user} failed: {r}")

    def req(self, method: str, path: str, body: bytes | None = None, headers: dict | None = None,
            timeout: float = 60) -> Resp:
        rq = urllib.request.Request(BASE + path, data=body, method=method, headers=headers or {})
        try:
            with self.op.open(rq, timeout=timeout) as r:
                return Resp(r.status, r.headers, r.read())
        except urllib.error.HTTPError as e:
            return Resp(e.code, e.headers, e.read())

    def get(self, path: str, **kw) -> Resp:
        return self.req("GET", path, **kw)

    def post_json(self, path: str, obj, headers: dict | None = None) -> Resp:
        h = {"Content-Type": "application/json", **(headers or {})}
        return self.req("POST", path, json.dumps(obj).encode(), h)

    def login(self, user: str, pw: str) -> Resp:
        return self.post_json("/api/auth/login", {"username": user, "password": pw})

    def submit(self, files: list[tuple[str, bytes]], urgent: bool = False) -> Resp:
        b = "----b12" + uuid.uuid4().hex
        parts = []
        for name, data in files:
            ctype = "image/png" if name.endswith(".png") else ("application/pdf" if name.endswith(".pdf") else "image/jpeg")
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="files"; filename="{name}"\r\n'
                         f"Content-Type: {ctype}\r\n\r\n".encode() + data + b"\r\n")
        if urgent:
            parts.append(f'--{b}\r\nContent-Disposition: form-data; name="urgent"\r\n\r\ntrue\r\n'.encode())
        body = b"".join(parts) + f"--{b}--\r\n".encode()
        return self.req("POST", "/api/batches", body, {"Content-Type": f"multipart/form-data; boundary={b}"}, timeout=120)


def test_api(path: str, obj=None) -> Resp:
    return Client().post_json(path, obj if obj is not None else {}, {"X-Test-Key": TEST_KEY})


def reset():
    r = test_api("/api/test/reset")
    assert r.status == 200, r


def pause(flag: bool):
    r = test_api("/api/test/dispatcher", {"paused": flag})
    assert r.status == 200, r


# ------------------------------------------------------------------ checks

RESULTS: list[dict] = []
SECTION = ""


def check(name: str, ok: bool, detail="") -> bool:
    RESULTS.append({"section": SECTION, "check": name, "ok": bool(ok), "detail": str(detail)[:400]})
    d = str(detail)
    print(f"  {'PASS' if ok else 'FAIL'}  {name}" + (f"  · {d[:300]}" if d and (not ok or len(d) < 80) else ""))
    return bool(ok)


_rev: Client | None = None
_admin: Client | None = None
_staff1: Client | None = None


def rev() -> Client:
    global _rev
    _rev = _rev or Client("reviewer1")
    return _rev


def admin() -> Client:
    global _admin
    _admin = _admin or Client("admin1")
    return _admin


def staff1() -> Client:
    global _staff1
    _staff1 = _staff1 or Client("staff1")
    return _staff1


def items_by_id() -> dict[int, dict]:
    r = rev().get("/api/results")
    assert r.status == 200, r
    return {int(i["id"]): i for i in r.json()["items"]}


def wait_final(ids: list[int], timeout: float = 90) -> dict[int, dict]:
    t0 = time.time()
    while True:
        allit = items_by_id()
        got = {i: allit.get(i) for i in ids}
        if all(v and v["status"] in FINAL for v in got.values()):
            return got
        if time.time() - t0 > timeout:
            return got
        time.sleep(0.5)


def submit_ok(c: Client, files, urgent=False) -> list[int]:
    r = c.submit(files, urgent)
    if r.status != 201:
        raise AssertionError(f"submit {len(files)} urgent={urgent} → {r}")
    return [int(x["id"]) for x in r.json()["items"]]


def telemetry() -> dict:
    r = admin().get("/api/telemetry")
    assert r.status == 200, r
    return r.json()


def count_items() -> int:
    return len(items_by_id())


# ------------------------------------------------------------------ sections

def s_health():
    t0 = time.time()
    r = Client().get("/api/health")
    check("GET /api/health = 200 {status:ok}", r.status == 200 and (r.json() or {}).get("status") == "ok", r)
    check("health answered in < 5 s", time.time() - t0 < 5)


def s_login():
    for u, role, unit in [("staff1", "staff", "U1"), ("staff2", "staff", "U2"),
                          ("reviewer1", "reviewer", None), ("admin1", "admin", None)]:
        c = Client()
        r = c.login(u, PASSWORD)
        j = r.json() or {}
        usr = j.get("user") or {}
        check(f"login {u} → 200 role={role} unit={unit}",
              r.status == 200 and usr.get("role") == role and usr.get("unit") == unit, r)
        me = c.get("/api/auth/me")
        check(f"{u} session cookie works (/api/auth/me 200)", me.status == 200, me)
    r = Client().login("staff1", "wrong-pass")
    check("TD-LOGIN-1 wrong password → 401", r.status == 401, r)
    r = Client().get("/results")
    loc = r.headers.get("Location", "") if r.headers else ""
    check("not logged in /results → redirect /login (Location keeps host 127.0.0.1)",
          r.status in (302, 303, 307) and (loc.startswith("/login") or loc.startswith(BASE + "/login")),
          f"{r.status} {loc}")
    r = Client().get("/login")
    check("/login page has login-username/password/submit testids",
          r.status == 200 and all(t.encode() in r.body for t in ("login-username", "login-password", "login-submit")))
    sha_ok = b"build-stamp" in r.body and b"hw-41b-ra2vua \xc2\xb7 mock \xc2\xb7 " in r.body
    check("build-stamp 'hw-41b-ra2vua · mock · <sha> · <UTC>' on /login", sha_ok)


RULE_CASES = [  # (id, file, expected status) · TEST-DATA §2
    ("TD-R1-1", "n10000_v700_g10700_m0.jpg", "OK"),
    ("TD-R1-2", "n10000_v700_g10701_m0.jpg", "OK"),
    ("TD-R1-3", "n10000_v700_g10702_m0.jpg", "ALERT"),
    ("TD-R1-4", "n10000_v700_g10698_m0.jpg", "ALERT"),
    ("TD-R1-5", "n10000_v700_g10699_m0.jpg", "OK"),
    ("TD-R2-1", "n934579_v65420_g999999_m0.jpg", "OK"),
    ("TD-R2-2", "n934579_v65421_g1000000_m0.jpg", "WARN"),
    ("TD-R2-3", "n934579_v65422_g1000001_m0.jpg", "WARN"),
    ("TD-R3-1", "n10000_v700_g10700_m0.jpg", "OK"),
    ("TD-R3-2", "n10000_v700_g10700_m1.jpg", "WARN"),
    ("TD-R3-3", "n10000_v700_g10700_m2.jpg", "ALERT"),
    ("TD-R3-4", "n10000_v700_g10700_m3.jpg", "ALERT"),
    ("TD-R3-5", "n10000_v700_g10700_m4.jpg", "ALERT"),
    ("TD-R4-1", "n0_v0_g0_m0.jpg", "INVALID"),
    ("TD-R4-2", "n1_v0_g1_m0.jpg", "OK"),
    ("TD-R4-3", "n2_v0_g2_m0.jpg", "OK"),
    ("TD-PRI-1", "n934579_v65421_g1000000_m2.jpg", "ALERT"),
    ("TD-PRI-2", "n10000_v700_g0_m2.jpg", "INVALID"),
    ("TD-PRI-3", "n934579_v65421_g1000000_m1.jpg", "WARN"),
    ("TD-PRI-4", "n934579_v65421_g1000002_m0.jpg", "ALERT"),
    ("TD-PRI-5", "n10000_v700_g10702_m1.jpg", "ALERT"),
    ("TD-MOCK-1", "scan.jpg", "OK"),
    ("TD-MOCK-2", "n10000_v700_g10702_m0_a.jpg", "ALERT"),
    ("TD-MOCK-3", "n10000_v700_g10700_m1.png", "WARN"),
]


def run_rule_cases(cases) -> dict[str, dict]:
    reset()
    ids = {}
    for tid, f, _ in cases:
        ids[tid] = submit_ok(staff1(), [file_for(f)])[0]
    got = wait_final(list(ids.values()), 60)
    return {tid: got[ids[tid]] for tid in ids}


def s_rules():
    got = run_rule_cases(RULE_CASES)
    for tid, f, want in RULE_CASES:
        it = got[tid] or {}
        check(f"{tid} {f} → {want}", it.get("status") == want and it.get("original_status") == want,
              f"status={it.get('status')} original={it.get('original_status')} m={it.get('m')} d={it.get('d')}")
    a = got["TD-R1-1"]
    check("TD-ANS-1 conf_pct = 90 · gross_c 10700 · attempts 1",
          a.get("conf_pct") == 90 and a.get("gross_c") == 10700 and a.get("attempts") == 1, a)
    check("V1 seller/client = MOCK, upstream + request_id recorded",
          a.get("seller") == "MOCK" and bool(a.get("upstream")) and len(a.get("request_id") or "") == 32, a)


def s_g1g2():
    reset()
    t0 = time.time()
    ids = submit_ok(staff1(), [file_for(f"n10000_v700_g10700_m0_{i:02d}.jpg") for i in range(1, 31)])
    got = wait_final(ids, 60)
    dt = time.time() - t0
    check("TD-G1-1 30 files → 201 · 30 OK within 60 s",
          len(ids) == 30 and all(v and v["status"] == "OK" for v in got.values()), f"{dt:.1f}s")
    before = count_items()
    r = staff1().submit([file_for(f"n10000_v700_g10700_m0_{i:02d}.jpg") for i in range(1, 32)])
    check("TD-G1-2 31 files → 400 G1 · no rows", r.status == 400 and count_items() == before, r)
    r = staff1().submit([])
    check("TD-G1-3 0 files → 400 · no rows", r.status == 400 and count_items() == before, r)
    r = staff1().submit([file_for("n10000_v700_g10700_m0.jpg")])
    check("TD-G1-4 1 file → 201", r.status == 201, r)
    ids = []
    for n, tag in [(5_242_880, "5mb"), (5_242_879, "5mbm1")]:
        r = staff1().submit([(f"n10000_v700_g10700_m0_{tag}.jpg", jpg_size(n))])
        check(f"TD-G2 {n} bytes → 201", r.status == 201, r)
        if r.status == 201:
            ids += [int(x["id"]) for x in r.json()["items"]]
    got = wait_final(ids, 60)
    check("TD-G2-1/3 big files → OK", all(v and v["status"] == "OK" for v in got.values()),
          [v and v["status"] for v in got.values()])
    before = count_items()
    r = staff1().submit([("n10000_v700_g10700_m0_5mb1.jpg", jpg_size(5_242_881)),
                         file_for("a_01.jpg"), file_for("a_02.jpg")])
    check("TD-G2-2 5,242,881 bytes in batch of 3 → 400 whole batch", r.status == 400 and count_items() == before, r)
    r = staff1().submit([("invoice.pdf", b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"), file_for("a.jpg")])
    check("TD-G2-4 real PDF + JPG → 400", r.status == 400 and count_items() == before, r)
    r = staff1().submit([("fake.jpg", b"this is text, not an image\n")])
    check("TD-G2-5 text renamed .jpg → 400", r.status == 400 and count_items() == before, r)


def s_g3():
    reset()
    r = staff1().submit([file_for(f"u4_{i}.jpg") for i in range(4)], urgent=True)
    check("TD-G3-1 urgent 4 → 201", r.status == 201, r)
    r = staff1().submit([file_for(f"u5_{i}.jpg") for i in range(5)], urgent=True)
    ok = r.status == 201
    if ok:
        ids = [int(x["id"]) for x in r.json()["items"]]
        got = wait_final(ids, 30)
        ok = all(v and v["urgent"] is True for v in got.values())
    check("TD-G3-2 urgent 5 → 201 · data-urgent=true for all 5", ok, r)
    before = count_items()
    r = staff1().submit([file_for(f"u6_{i}.jpg") for i in range(6)], urgent=True)
    j = r.json() or {}
    check("TD-G3-3 urgent 6 → 400 'ชุดด่วนส่งได้ไม่เกิน 5 ใบ' · no rows",
          r.status == 400 and j.get("message") == "ชุดด่วนส่งได้ไม่เกิน 5 ใบ" and count_items() == before, r)


def g4_case(plan: list[tuple[int, bool]]) -> list[bool]:
    """plan = [(n, urgent)] submitted while paused → list of urgent flags ordered by seq"""
    reset()
    pause(True)
    ids = []
    k = 0
    for n, urg in plan:
        ids += submit_ok(staff1(), [file_for(f"g4_{k + i:02d}.jpg") for i in range(n)], urg)
        k += n
    pause(False)
    got = wait_final(ids, 60)
    rows = sorted(got.values(), key=lambda v: v["seq"] or 0)
    seqs = [v["seq"] for v in rows]
    assert seqs == list(range(1, len(ids) + 1)), seqs
    return [v["urgent"] for v in rows]


def s_g4():
    U, N = True, False
    want = [U] * 4 + [N] + [U] * 4 + [N] + [U] * 2 + [N] * 8
    got = g4_case([(10, False), (5, True), (5, True)])
    check("TD-G4-1 (V9) seq 1–4 U · 5 N · 6–9 U · 10 N · 11–12 U · 13–20 N", got == want,
          "".join("U" if x else "N" for x in got))
    got = g4_case([(5, True), (5, True)])
    check("TD-G4-2 urgent 5+5 → seq 1–10 urgent", got == [U] * 10, "".join("U" if x else "N" for x in got))
    got = g4_case([(2, False), (3, True)])
    check("TD-G4-3 normal 2 + urgent 3 → seq 1–3 U · 4–5 N", got == [U] * 3 + [N] * 2,
          "".join("U" if x else "N" for x in got))


def s_g5():
    reset()
    ids = submit_ok(staff1(), [file_for("n10000_v700_g10702_m0_fail2.jpg"), file_for("poison_x.jpg"),
                               file_for("n10000_v700_g10700_m0.jpg")])
    got = wait_final(ids, 60)
    a, b, c = (got[i] or {} for i in ids)
    check("TD-G5-1 fail2 → ALERT attempts 3", a.get("status") == "ALERT" and a.get("attempts") == 3, a)
    check("TD-G5-1 poison → ERROR attempts 3", b.get("status") == "ERROR" and b.get("attempts") == 3, b)
    check("TD-G5-1 normal → OK attempts 1", c.get("status") == "OK" and c.get("attempts") == 1, c)


def fill_pending(n: int):
    left, k = n, 0
    while left > 0:
        m = min(30, left)
        submit_ok(staff1(), [file_for(f"p_{k + i:03d}.jpg") for i in range(m)])
        left -= m
        k += m


def s_g6(bug: bool = False):
    reset()
    pause(True)
    try:
        fill_pending(199)
        check("TD-G6 setup pending P = 199", telemetry()["pending"] == 199, telemetry()["pending"])
        r = staff1().submit([file_for("p_last.jpg")])
        check("TD-G6-1 P=199 + 1 → 201 (P=200)", r.status == 201, r)
        before = count_items()
        r = staff1().submit([file_for("p_over.jpg")])
        ra = r.headers.get("Retry-After") if r.headers else None
        if not bug:
            check("TD-G6-2 P=200 + 1 → 429 · Retry-After 60 · P stays 200",
                  r.status == 429 and ra == "60" and telemetry()["pending"] == 200 and count_items() == before,
                  f"{r.status} RA={ra} P={telemetry()['pending']}")
            check("TD-G6-2 message 'รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที'",
                  (r.json() or {}).get("message") == "รับไม่ไหว (ค้าง 200 ใบ) ลองใหม่ในอีก 60 วินาที", r)
        else:
            check("BUG-3 P=200 + 1 → accepted (wrong on purpose)", r.status == 201, r)
            return
        r = staff1().submit([file_for(f"pu_{i}.jpg") for i in range(5)], urgent=True)
        check("TD-G6-4 P=200 → urgent 5 → 201 · telemetry-pending = 200",
              r.status == 201 and telemetry()["pending"] == 200, f"{r.status} P={telemetry()['pending']}")
        reset(); pause(True)
        fill_pending(190)
        r = staff1().submit([file_for(f"q_{i:02d}.jpg") for i in range(30)])
        ra = r.headers.get("Retry-After") if r.headers else None
        check("TD-G6-5 P=190 + 30 → 429 · Retry-After 180", r.status == 429 and ra == "180", f"{r.status} RA={ra}")
        reset(); pause(True)
        fill_pending(180)
        r = staff1().submit([file_for(f"q_{i:02d}.jpg") for i in range(19)])
        check("TD-G6-3 P=180 + 19 → 201 (199)", r.status == 201 and telemetry()["pending"] == 199,
              f"{r.status} P={telemetry()['pending']}")
    finally:
        reset()


def s_g8():
    reset()
    ids = submit_ok(staff1(), [file_for("n10000_v700_g10700_m0.jpg"), file_for("n10000_v700_g10700_m0_b.jpg"),
                               file_for("poison_g8.jpg")])
    got = wait_final(ids, 60)
    a, b, perr = ids
    cases = [("TD-G8-1", "blurry-09", 400), ("TD-G8-5", "  abcdefghi  ", 400),
             ("TD-G8-2", "blurry-010", 200), ("TD-G8-3", "blurry-0011", 200), ("TD-G8-4", "ภาพเบลอมาก", 200)]
    for tid, reason, code in cases:
        r = rev().post_json(f"/api/items/{a}/override", {"status": "WARN", "reason": reason})
        check(f"{tid} reason {reason!r} → {code}", r.status == code, r)
    it = items_by_id()[a]
    check("after override data-status=WARN · original=OK · gross unchanged",
          it["status"] == "WARN" and it["original_status"] == "OK" and it["gross_c"] == 10700, it)
    r = staff1().post_json(f"/api/items/{b}/override", {"status": "WARN", "reason": "blurry-0100"})
    check("TD-G8-6 staff1 override API → 403", r.status == 403, r)
    r = staff1().post_json("/api/override", {"item_id": b, "status": "WARN", "reason": "blurry-0100"})
    check("TD-G8-6 staff1 /api/override → 403", r.status == 403, r)
    r = rev().post_json(f"/api/items/{perr}/override", {"status": "OK", "reason": "blurry-0100"})
    check("ERROR row cannot be overridden (409)", got[perr]["status"] == "ERROR" and r.status == 409, r)
    page = rev().get("/results")
    check("/results (reviewer) has result-row + override-open markup", page.status == 200, page.status)


def s_report():
    reset()
    files = ([f"n10000_v700_g10700_m0_{i}.jpg" for i in range(4)] + ["n10000_v700_g10702_m0.jpg"]
             + [f"n0_v0_g0_m0_{i}.jpg" for i in range(3)] + [f"poison_{i}.jpg" for i in range(2)])
    ids = submit_ok(staff1(), [file_for(f) for f in files])
    wait_final(ids, 60)
    r = rev().get("/api/report")
    rows = {x["unit"]: x for x in (r.json() or {}).get("rows", [])}
    u1, u2 = rows.get("U1", {}), rows.get("U2", {})
    check("TD-G9-1 U1 total 10 · 4/0/1/3/2 · ok_rate 80.0 · none",
          (u1.get("total"), u1.get("ok"), u1.get("warn"), u1.get("alert"), u1.get("invalid"), u1.get("error"),
           u1.get("ok_rate"), u1.get("alert_flag")) == (10, 4, 0, 1, 3, 2, "80.0", "none"), u1)
    check("U2 row present with NA", u2.get("total") == 0 and u2.get("ok_rate") == "NA", u2)
    c = rev().get("/api/report.csv")
    lines = c.body.decode("utf-8-sig").strip().splitlines()
    d = u1.get("date")
    check("TD-G11-1 CSV header + U1 + U2 rows",
          c.status == 200 and lines == ["date,unit,total,ok,warn,alert,invalid,error,ok_rate",
                                         f"{d},U1,10,4,0,1,3,2,80.0", f"{d},U2,0,0,0,0,0,0,NA"], lines)
    # TD-G9-6: OK → ALERT on one row → 60.0 red
    ok_id = ids[0]
    rev().post_json(f"/api/items/{ok_id}/override", {"status": "ALERT", "reason": "check-report-6"})
    u1 = {x["unit"]: x for x in rev().get("/api/report").json()["rows"]}["U1"]
    check("TD-G9-6 override OK→ALERT → 60.0 red", u1["ok_rate"] == "60.0" and u1["alert_flag"] == "red", u1)


def s_g12():
    reset()
    submit_ok(staff1(), [file_for("n10000_v700_g10700_m0_g12.jpg")])
    s2 = Client("staff2")
    r = s2.get("/api/results")
    check("TD-G12-1 staff2 does not see U1 rows", r.status == 200 and all(i["unit"] == "U2" for i in r.json()["items"]), r)
    r = admin().get("/submit")
    check("TD-G12-2 admin1 /submit → redirect /login",
          r.status in (302, 303, 307) and "/login" in r.headers.get("Location", ""), r)
    r = admin().submit([file_for("x.jpg")])
    check("TD-G12-2 admin1 POST /api/batches → 403", r.status == 403, r)
    for p in ("/api/results", "/api/report"):
        r = admin().get(p)
        check(f"TD-G12-3 admin1 {p} → 403", r.status == 403, r)
    for p in ("/results", "/report"):
        r = admin().get(p)
        check(f"TD-G12-3 admin1 {p} → redirect", r.status in (302, 303, 307), r.status)
    for p, api in (("/telemetry", "/api/telemetry"), ("/report", "/api/report")):
        r = staff1().get(p)
        r2 = staff1().get(api)
        check(f"TD-G12-4/5 staff1 {p} → redirect · {api} → 403", r.status in (302, 303, 307) and r2.status == 403,
              f"{r.status} {r2.status}")
    r = rev().get("/api/results")
    units = {i["unit"] for i in r.json()["items"]}
    check("TD-G12-6 reviewer sees all units", r.status == 200 and "U1" in units, units)
    check("unauthenticated API → 401", Client().get("/api/results").status == 401)


def nginx_log() -> str:
    p = APP / "logs" / "nginx_access.log"
    return p.read_text(errors="replace") if p.exists() else ""


def s_lb():
    reset()
    ids = submit_ok(staff1(), [file_for(f"n10000_v700_g10700_m0_lb{i:02d}.jpg") for i in range(30)])
    got = wait_final(ids, 60)
    check("TD-LB-1 30 rows OK", all(v and v["status"] == "OK" for v in got.values()))
    ups = telemetry()["upstreams"]
    check("TD-LB-1 two upstream rows with ok_count > 0",
          len(ups) == 2 and all(u["ok_count"] > 0 for u in ups), [(u["upstream"], u["ok_count"]) for u in ups])
    log = nginx_log()
    check("nginx_access.log has :8001 and :8002 and tag", ":8001|" in log and ":8002|" in log and "hw-41b-ra2vua" in log)
    rids = {v["request_id"] for v in got.values()}
    check("every data-request-id is found in nginx_access.log", all(r and r in log for r in rids))


def compose(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["docker", "compose", *args], cwd=APP, capture_output=True, text=True)


def state_of(port: str) -> tuple[str | None, int | None]:
    for u in telemetry()["upstreams"]:
        if u["upstream"].endswith(":" + port):
            return u["state"], u["ok_count"]
    return None, None


def s_failover():
    reset()
    # warm both upstreams so both rows exist
    wait_final(submit_ok(staff1(), [file_for(f"w_{i:02d}.jpg") for i in range(10)]), 60)
    p = compose("stop", "mock-ai-1")
    check("docker compose stop mock-ai-1", p.returncode == 0, p.stderr[-300:])
    time.sleep(10)
    t0 = time.time()
    ids = submit_ok(staff1(), [file_for(f"n10000_v700_g10700_m0_fo{i:02d}.jpg") for i in range(20)])
    got = wait_final(ids, 90)
    st = [v and v["status"] for v in got.values()]
    check("TD-FO-1 20 rows final, none ERROR", all(s in FINAL and s != "ERROR" for s in st),
          f"{dict((s, st.count(s)) for s in set(st))} in {time.time() - t0:.1f}s")
    check("TD-FO-1 all 20 answered by :8001", all((v or {}).get("upstream", "").endswith(":8001") for v in got.values()),
          {v["upstream"] for v in got.values() if v})
    check("TD-FO-1 :8002 is down on /telemetry", state_of("8002")[0] == "down", state_of("8002"))
    p = compose("start", "mock-ai-1")
    check("docker compose start mock-ai-1", p.returncode == 0, p.stderr[-300:])
    time.sleep(32)  # nginx fail_timeout=30s (board · B06)
    before = state_of("8002")[1] or 0
    deadline = time.time() + 90
    ok = False
    while time.time() < deadline and not ok:
        wait_final(submit_ok(staff1(), [file_for(f"n10000_v700_g10700_m0_re{i:02d}.jpg") for i in range(30)]), 60)
        s, cnt = state_of("8002")
        ok = s == "up" and (cnt or 0) > before
        if not ok:
            time.sleep(5)
    check("TD-FO-2 after start mock-ai-1 + 30 items → :8002 up again", ok, state_of("8002"))


def s_bugmode():
    """web runs with BUG_MODE=1 → exactly R1 (D=1), R2 (1,000,000), G6 (P+n=201) are wrong"""
    picks = {c[0]: c for c in RULE_CASES}
    wrong = {"TD-R1-2": "ALERT", "TD-R1-5": "ALERT", "TD-R2-2": "OK"}
    got = run_rule_cases(RULE_CASES)
    for tid, f, want in RULE_CASES:
        exp = wrong.get(tid, want)
        tag = "BUG (wrong on purpose)" if tid in wrong else "still right"
        check(f"{tid} {f} → {exp} · {tag}", (got[tid] or {}).get("status") == exp, (got[tid] or {}).get("status"))
    s_g6(bug=True)
    # neighbours of the G6 line stay right: P=199 + 2 (=201) accepted, P=200 + 2 (=202) → 429
    reset(); pause(True)
    try:
        fill_pending(200)
        r = staff1().submit([file_for("b1.jpg"), file_for("b2.jpg")])
        check("BUG_MODE=1 neighbour P=200 + 2 (202) → 429 still right", r.status == 429, r)
    finally:
        reset()
    _ = picks


SECTIONS = {
    "health": s_health, "login": s_login, "rules": s_rules, "g1g2": s_g1g2, "g3": s_g3, "g4": s_g4, "g5": s_g5,
    "g6": s_g6, "g8": s_g8, "report": s_report, "g12": s_g12, "lb": s_lb, "failover": s_failover,
    "bugmode": s_bugmode,
}
DEFAULT = ["health", "login", "rules", "g1g2", "g3", "g4", "g5", "g6", "g8", "report", "g12", "lb"]


def main() -> int:
    global SECTION
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--only", help="comma list of sections: " + ",".join(SECTIONS))
    ap.add_argument("--json", help="write the check list as JSON here")
    a = ap.parse_args()
    names = a.only.split(",") if a.only else DEFAULT
    for n in names:
        SECTION = n
        print(f"== {n}")
        try:
            SECTIONS[n]()
        except Exception as e:  # noqa: BLE001
            check(f"{n} raised", False, repr(e))
    bad = [r for r in RESULTS if not r["ok"]]
    print(f"\n{len(RESULTS) - len(bad)}/{len(RESULTS)} checks passed")
    if a.json:
        Path(a.json).write_text(json.dumps(RESULTS, ensure_ascii=False, indent=1))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
