"""Run with python -m unittest discover -s mock-ai after installing requirements."""

import json
import math
import re
import unittest
from unittest.mock import AsyncMock, patch

import main


class MockTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.delay = patch.object(main, "DELAY_SECONDS", 0)
        self.delay.start()
        self.addCleanup(self.delay.stop)

    def test_filename(self):
        default = {
            "invoice_no": "MOCK", "invoice_date": "MOCK", "seller": "MOCK",
            "client": "MOCK", "net": "$ 100,00", "vat": "$ 7,00", "gross": "$ 107,00",
        }
        for name in ("", "scan.jpg", "other_n1_v1_g2_m1.png"):
            self.assertEqual(main.invoice(name), default)
        for m in range(5):
            fields = main.invoice(f"n934579_v65421_g1000000_m{m}_a.png")
            self.assertEqual(list(fields), list(default))
            self.assertEqual(list(fields.values()), [None] * m + ["MOCK"] * (4 - m)
                             + ["$ 9 345,79", "$ 654,21", "$ 10 000,00"])
        self.assertIsNone(main.invoice("n0_v0_g0_m0.jpg")["gross"])
        self.assertEqual(main.invoice("n1_v0_g1_m1.jpg")["net"], "$ 0,01")

    async def test_completion_and_gross_byte_range(self):
        for filename in ("scan.jpg", "n0_v0_g0_m4.jpg", "n1000000_v0_g1000000_m0.jpg"):
            result = await main.complete({"model": "base"}, filename, 1)
            self.assertEqual(result["model"], "base")
            choice = result["choices"][0]
            text = choice["message"]["content"]
            self.assertEqual(json.loads(text), main.invoice(filename))
            tokens = choice["logprobs"]["content"]
            self.assertEqual(result["usage"]["completion_tokens"], len(tokens))
            self.assertEqual(b"".join(bytes(t["bytes"]) for t in tokens), text.encode())
            match = re.search(rb'"gross":\s*(?:"([^"]+)"|(null))', text.encode())
            start, end = match.span(1 if match[1] else 2)
            gross_logs = []
            offset = 0
            for token in tokens:
                self.assertEqual(token["token"].encode(), bytes(token["bytes"]))
                next_offset = offset + len(token["bytes"])
                if offset < end and next_offset > start:
                    gross_logs.append(token["logprob"])
                else:
                    self.assertEqual(token["logprob"], -0.01)
                offset = next_offset
            self.assertAlmostEqual(sum(gross_logs), math.log(0.905))
            self.assertEqual(math.floor(math.exp(sum(gross_logs)) * 100), 90)

    async def test_retry_and_delay(self):
        with patch.object(main, "DELAY_SECONDS", 0.25), patch.object(
            main.asyncio, "sleep", new_callable=AsyncMock
        ) as sleep:
            for attempt in (1, 2, 3):
                error = await main.complete({"stream": True}, "poison.jpg", attempt)
                self.assertEqual(error.status_code, 500)
                result = await main.complete({}, "n1_v0_g2_m0_fail2.jpg", attempt)
                if attempt <= 2:
                    self.assertEqual(result.status_code, 500)
                else:
                    text = result["choices"][0]["message"]["content"]
                    self.assertEqual(json.loads(text)["gross"], "$ 0,02")
            self.assertEqual(sleep.await_count, 6)
            sleep.assert_awaited_with(0.25)

    async def test_stream_matches_non_stream(self):
        filename = "n10000_v700_g10702_m2.jpg"
        expected = await main.complete({}, filename, 1)
        response = await main.complete({"stream": True}, filename, 1)
        self.assertEqual(response.media_type, "text/event-stream")
        events = [data async for data in response.body_iterator]
        self.assertEqual(events.pop(), "data: [DONE]\n\n")
        for event in events:
            self.assertTrue(event.startswith("data: ") and event.endswith("\n\n"))
        chunks = [json.loads(event[6:]) for event in events]
        self.assertEqual(len({chunk["id"] for chunk in chunks}), 1)
        self.assertEqual(chunks[-1]["choices"], [])
        self.assertEqual(chunks[-1]["usage"], expected["usage"])
        self.assertEqual(chunks[-2]["choices"][0]["finish_reason"], "stop")
        choices = [chunk["choices"][0] for chunk in chunks[:-2]]
        text = "".join(choice["delta"]["content"] for choice in choices)
        tokens = [token for choice in choices for token in choice["logprobs"]["content"]]
        self.assertEqual(text, expected["choices"][0]["message"]["content"])
        self.assertEqual(tokens, expected["choices"][0]["logprobs"]["content"])
