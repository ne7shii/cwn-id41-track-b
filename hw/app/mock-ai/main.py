"""Deterministic OpenAI-compatible invoice replica for local testing."""

import asyncio
import json
import math
import os
import re
import time
import uuid
from pathlib import Path

from fastapi import FastAPI, Header
from fastapi.responses import JSONResponse, StreamingResponse

app = FastAPI()
DELAY_SECONDS = max(0, int(os.getenv("MOCK_DELAY_MS", "200"))) / 1000
FILENAME = re.compile(r"^n(\d+)_v(\d+)_g(\d+)_m(\d)")
TEXT_FIELDS = ("invoice_no", "invoice_date", "seller", "client")


def amount(cents: int) -> str:
    whole, fraction = divmod(cents, 100)
    return f"$ {whole:,}".replace(",", " ") + f",{fraction:02d}"


def invoice(filename: str) -> dict[str, str | None]:
    match = FILENAME.match(Path(filename).stem)
    net, vat, gross, missing = (
        map(int, match.groups()) if match else (10000, 700, 10700, 0)
    )
    fields = {key: None if i < missing else "MOCK" for i, key in enumerate(TEXT_FIELDS)}
    fields.update(net=amount(net), vat=amount(vat), gross=amount(gross) if gross else None)
    return fields


def tokenize(fields: dict[str, str | None]) -> list[dict]:
    # Keep each value in its own token, excluding JSON quotes, even for null.
    tokens = []
    for i, (key, value) in enumerate(fields.items()):
        prefix = ("{" if i == 0 else ", ") + json.dumps(key) + ": "
        quote = '"' if value is not None else ""
        encoded = json.dumps(value)
        content = encoded[1:-1] if quote else encoded
        tokens.append((prefix + quote, -0.01))
        tokens.append((content, math.log(0.905) if key == "gross" else -0.01))
        if quote:
            tokens.append((quote, -0.01))
    tokens.append(("}", -0.01))

    result = []
    for token, logprob in tokens:
        entry = {"token": token, "logprob": logprob, "bytes": list(token.encode())}
        result.append({**entry, "top_logprobs": [entry]})
    return result


async def stream_completion(metadata: dict, tokens: list[dict], usage: dict):
    def event(choices, **extra):
        chunk = {**metadata, "object": "chat.completion.chunk", "choices": choices, **extra}
        return f"data: {json.dumps(chunk)}\n\n"

    for i, token in enumerate(tokens):
        delta = {"content": token["token"]}
        if i == 0:
            delta["role"] = "assistant"
        yield event([{"index": 0, "delta": delta, "finish_reason": None,
                      "logprobs": {"content": [token]}}])
    yield event([{"index": 0, "delta": {}, "finish_reason": "stop"}])
    yield event([], usage=usage)
    yield "data: [DONE]\n\n"


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/v1/models")
async def models():
    return {"object": "list", "data": [
        {"id": name, "object": "model", "created": 0, "owned_by": "mock-ai"}
        for name in ("base", "trained")
    ]}


@app.post("/v1/chat/completions")
async def complete(
    body: dict,
    x_item_filename: str = Header(default=""),
    x_attempt: int = Header(default=1),
):
    await asyncio.sleep(DELAY_SECONDS)
    if "poison" in x_item_filename or ("fail2" in x_item_filename and x_attempt <= 2):
        return JSONResponse(status_code=500, content={
            "error": {"type": "server_error", "message": "Simulated inference failure"}
        })

    tokens = tokenize(invoice(x_item_filename))
    metadata = {
        "id": f"chatcmpl-{uuid.uuid4().hex}",
        "created": int(time.time()),
        "model": body.get("model", "trained"),
    }
    usage = {"prompt_tokens": 1012, "completion_tokens": len(tokens),
             "total_tokens": 1012 + len(tokens)}
    if body.get("stream"):
        return StreamingResponse(
            stream_completion(metadata, tokens, usage), media_type="text/event-stream"
        )
    text = "".join(token["token"] for token in tokens)
    return {
        **metadata,
        "object": "chat.completion",
        "choices": [{
            "index": 0,
            "message": {"role": "assistant", "content": text},
            "finish_reason": "stop",
            "logprobs": {"content": tokens},
        }],
        "usage": usage,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "8001")))
