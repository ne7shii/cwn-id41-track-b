"""Tests for hwclient.py, eval.py record building and loadgen.stream_once.

    python3 -m unittest discover -s ai/eval -p 'test_*.py'

The stream tests start a local aiohttp server and are skipped when aiohttp is missing.
"""
import asyncio
import hashlib
import importlib.util
import json
import math
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "loadgen"))
import hwclient as hc  # noqa: E402

_spec = importlib.util.spec_from_file_location("eval_script", HERE / "eval.py")
ev = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ev)

HAS_AIOHTTP = importlib.util.find_spec("aiohttp") is not None


def mock_tokens(gross="$ 107,00"):
    toks = [('{"invoice_no": "', -0.01), ("MOCK", -0.01), ('", "invoice_date": "', -0.01), ("MOCK", -0.01),
            ('", "seller": "', -0.01), ("MOCK", -0.01), ('", "client": "', -0.01), ("MOCK", -0.01),
            ('", "net": "', -0.01), ("$ 100,00", -0.01), ('", "vat": "', -0.01), ("$ 7,00", -0.01),
            ('", "gross": "', -0.01), (gross, math.log(0.905)), ('"}', -0.01)]
    return [{"token": t, "logprob": lp, "bytes": list(t.encode())} for t, lp in toks]


def completion(tokens):
    return {"choices": [{"message": {"role": "assistant", "content": "".join(t["token"] for t in tokens)},
                         "logprobs": {"content": tokens}}],
            "usage": {"prompt_tokens": 10, "completion_tokens": len(tokens)}}


class Identity(unittest.TestCase):
    def test_order_and_seed_formula(self):
        nonce, ids = "ra2vuaabc123", ["b", "a", "c", "d"]
        want = sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())
        self.assertEqual(hc.order_of(nonce, ids), want)
        self.assertEqual(hc.seed_of(nonce), int(hashlib.sha256(nonce.encode()).hexdigest()[:8], 16))

    def test_nonce_must_match_tag(self):
        self.assertEqual(hc.nonce_from_env("ra2vua000001", "hw-41b-ra2vua"), "ra2vua000001")
        with self.assertRaises(SystemExit):
            hc.nonce_from_env("k7m2qx9d4tza", "hw-41b-ra2vua")
        with self.assertRaises(SystemExit):
            hc.nonce_from_env("ra2vua", "hw-41b-ra2vua")


class Time(unittest.TestCase):
    def test_iso_format_and_roundtrip(self):
        t = 1797000000.1239
        s = hc.iso_ms(t)
        self.assertRegex(s, r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")
        self.assertEqual(hc.parse_ms(s), 1797000000123)

    def test_truncation_never_rolls_the_second(self):
        s = hc.iso_ms(1797000059.9999996)
        self.assertTrue(s.endswith(":59.999Z") or s.endswith(":00.000Z"))
        self.assertEqual(hc.parse_ms(s) // 1000, int(hc.parse_ms(s) / 1000))
        self.assertEqual(hc.parse_ms(hc.iso_ms(1797000059.9999996)), int(1797000059.9999996 * 1000))

    def test_parse_variants(self):
        self.assertEqual(hc.parse_ms("1970-01-01T00:00:01.5Z"), 1500)
        self.assertEqual(hc.parse_ms("1970-01-01T00:00:01.500+00:00"), 1500)
        self.assertIsNone(hc.parse_ms(None))


class Body(unittest.TestCase):
    def test_chat_body(self):
        p = {"system": "S", "user": "U", "image_size": 1024, "max_tokens": 256, "temperature": 0}
        b = hc.chat_body(p, "trained", "data:image/jpeg;base64,AAA", stream=True)
        self.assertEqual(b["messages"][0], {"role": "system", "content": "S"})
        self.assertEqual(b["messages"][1]["content"][0]["type"], "image_url")
        self.assertEqual(b["messages"][1]["content"][1], {"type": "text", "text": "U"})
        self.assertEqual((b["temperature"], b["max_tokens"], b["logprobs"], b["top_logprobs"]), (0, 256, True, 1))
        self.assertEqual(b["stream_options"], {"include_usage": True})
        self.assertNotIn("stream_options", hc.chat_body(p, "base", "x", stream=False))

    def test_prompt_json_has_keys(self):
        p = hc.load_prompt()
        self.assertEqual(p["max_tokens"], 256)
        self.assertEqual(p["temperature"], 0)

    @unittest.skipUnless(importlib.util.find_spec("PIL"), "Pillow not installed")
    def test_prepare_image_long_side(self):
        import io
        import tempfile

        from PIL import Image
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "x.png"
            Image.new("RGBA", (2481, 3508), (255, 255, 255, 255)).save(p)
            out = Image.open(io.BytesIO(hc.prepare_image(p, 1024)))
            self.assertEqual((out.format, out.size), ("JPEG", (724, 1024)))


class Record(unittest.TestCase):
    def st(self, status=200, body=None, error=None):
        return {"status": status, "request_id": "f" * 32, "x_upstream": "127.0.0.1:8001",
                "body": body, "error": error, "t_send": 1797000000.0, "t_recv": 1797000000.25}

    def test_ok(self):
        rec = ev.to_record(self.st(body=json.dumps(completion(mock_tokens())).encode()), "hw-41b-ra2vua", "id1", "trained")
        self.assertIsNone(rec["error"])
        self.assertEqual(rec["answer"]["gross_c"], 10700)
        self.assertEqual(rec["answer"]["conf_pct"], 90)
        self.assertEqual(rec["raw"]["logprobs"], [{"token": "$ 107,00", "logprob": math.log(0.905)}])
        self.assertEqual(rec["raw"]["completion_tokens"], 15)
        self.assertEqual(set(rec), {"tag", "id", "model", "request_id", "x_upstream", "t_send", "t_recv",
                                    "status", "raw", "answer", "error"})
        self.assertEqual(rec["t_send"], "2026-12-11T14:40:00.000Z")

    def test_http_error(self):
        rec = ev.to_record(self.st(status=500, body=b'{"error":"x"}'), "t", "id1", "baseline")
        self.assertIsNone(rec["answer"])
        self.assertTrue(rec["error"].startswith("http_500"))
        self.assertEqual(rec["raw"], {"text": "", "logprobs": [], "completion_tokens": None})

    def test_timeout_and_bad_json(self):
        rec = ev.to_record(self.st(status=0, error="timeout: x"), "t", "id1", "trained")
        self.assertEqual((rec["status"], rec["answer"]), (0, None))
        resp = completion([{"token": "not json", "logprob": -1.0, "bytes": list(b"not json")}])
        rec = ev.to_record(self.st(body=json.dumps(resp).encode()), "t", "id1", "trained")
        self.assertIsNone(rec["answer"])
        self.assertTrue(rec["error"].startswith("bad_json"))
        self.assertEqual(rec["raw"]["text"], "not json")


@unittest.skipUnless(HAS_AIOHTTP, "aiohttp not installed")
class Stream(unittest.TestCase):
    """loadgen.stream_once against a local server: ok · broken · 500 · timeout · ct<2 · empty first chunk."""

    def test_stream_cases(self):
        asyncio.run(self._run())

    async def _run(self):
        import logging

        import aiohttp
        logging.getLogger("aiohttp.server").setLevel(logging.CRITICAL)  # the "broken" case is on purpose
        from aiohttp import web

        import loadgen as lg

        def chunk(obj):
            return f"data: {json.dumps(obj)}\n\n".encode()

        async def handler(request):
            mode = request.headers.get("X-Item-Filename")
            if mode == "e500":
                return web.json_response({"error": "boom"}, status=500)
            resp = web.StreamResponse(headers={"X-Request-Id": "a" * 32, "X-Upstream": "127.0.0.1:8002"})
            await resp.prepare(request)
            await resp.write(chunk({"choices": [{"delta": {"role": "assistant", "content": ""}}]}))
            await asyncio.sleep(0.05)
            if mode == "slow":
                await asyncio.sleep(2)
            await resp.write(chunk({"choices": [{"delta": {"content": "{"}}]}))
            if mode == "broken":
                request.transport.close()
                return resp
            await resp.write(chunk({"choices": [{"delta": {"content": "}"}}]}))
            ct = 1 if mode == "short" else 5
            await resp.write(chunk({"choices": [], "usage": {"completion_tokens": ct}}))
            if mode != "nodone":
                await resp.write(b"data: [DONE]\n\n")
            await resp.write_eof()
            return resp

        app = web.Application()
        app.router.add_post("/v1/chat/completions", handler)
        runner = web.AppRunner(app)
        await runner.setup()
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]
        url = f"http://127.0.0.1:{port}/v1/chat/completions"
        try:
            async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(force_close=True)) as s:
                async def go(mode, timeout=5.0):
                    return await lg.stream_once(s, url, b"{}", {"X-Item-Filename": mode}, timeout)

                ok = await go("ok")
                self.assertIsNone(ok["error"])
                self.assertEqual((ok["status"], ok["completion_tokens"], ok["stream_broken"]), (200, 5, False))
                self.assertGreaterEqual(ok["t_first"] - ok["t_start"], 0.04)  # empty opening chunk skipped
                self.assertGreaterEqual(ok["t_end"], ok["t_first"])
                self.assertEqual((ok["request_id"], ok["x_upstream"]), ("a" * 32, "127.0.0.1:8002"))

                br = await go("broken")
                self.assertTrue(br["stream_broken"])
                self.assertTrue(br["error"].startswith("stream_broken"))
                self.assertEqual(br["status"], 200)

                nd = await go("nodone")
                self.assertTrue(nd["stream_broken"])

                e5 = await go("e500")
                self.assertEqual(e5["status"], 500)
                self.assertFalse(e5["stream_broken"])
                self.assertTrue(e5["error"].startswith("http_500"))

                to = await go("slow", timeout=0.5)
                self.assertEqual((to["status"], to["t_end"], to["stream_broken"]), (0, None, False))
                self.assertTrue(to["error"].startswith("timeout"))

                sh = await go("short")
                self.assertFalse(sh["stream_broken"])
                self.assertTrue(sh["error"].startswith("completion_tokens<2"))

                cf = await lg.stream_once(s, "http://127.0.0.1:1/v1/chat/completions", b"{}", {}, 2.0)
                self.assertEqual((cf["status"], cf["stream_broken"]), (0, False))
                self.assertTrue(cf["error"].startswith("connect"))
        finally:
            await runner.cleanup()


if __name__ == "__main__":
    unittest.main()
