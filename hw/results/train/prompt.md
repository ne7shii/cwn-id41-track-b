# prompt.md · hw-41b-ra2vua

system prompt และรูปแบบข้อความชุดเดียว ใช้ทั้ง **Baseline** (`base`) · **โมเดลที่เทรน** (`trained`) · **Serving benchmark** และตอนเทรน

ที่มา: `ai/common/prompt.json` (sha256 `ce776e8463ecb1d94117527b01305c92dba8be79c9599e6b2dbe3f468362a6ee`) — สคริปต์เทรน (`ai/train/train.py`) สคริปต์วัดผล loadgen และเว็บอ่านไฟล์เดียวกันนี้

| ค่า |  |
|---|---|
| `image_size` | 1024 (ย่อด้านยาว · Lanczos · รักษาสัดส่วน · JPEG quality 90) |
| `max_tokens` | 256 |
| `temperature` | 0 |
| logprobs | `logprobs: true` · `top_logprobs: 1` (ช่องคำตอบหลัก `gross` ใช้คิด `conf_pct`) |
| base model | `Qwen/Qwen3-VL-2B-Instruct` · Baseline = ไม่ใส่ adapter · โมเดลที่เทรน = LoRA `trained` |

## System prompt

```text
You are an invoice extraction assistant. Transcribe only visible invoice data. Return valid JSON without commentary or markdown.
```

## User prompt (ภาพ 1 ภาพนำหน้าข้อความนี้ในข้อความ user เดียวกัน)

```text
Read this invoice and return one JSON object with exactly these keys in this order:
{"invoice_no": ..., "invoice_date": ..., "seller": ..., "client": ..., "net": ..., "vat": ..., "gross": ...}
Use the text exactly as printed. Amounts: copy the summary totals as printed (e.g. "$ 8 825,67").
Use null for any field you cannot read. Output only the JSON.
```

## คำขอ `POST /v1/chat/completions`

```json
{
 "model": "trained | base",
 "messages": [
  {
   "role": "system",
   "content": "<system prompt>"
  },
  {
   "role": "user",
   "content": [
    {
     "type": "image_url",
     "image_url": {
      "url": "data:image/jpeg;base64,<ภาพที่ย่อแล้ว>"
     }
    },
    {
     "type": "text",
     "text": "<user prompt>"
    }
   ]
  }
 ],
 "temperature": 0,
 "max_tokens": 256,
 "logprobs": true,
 "top_logprobs": 1,
 "stream": false
}
```

## ข้อความที่โมเดลเห็นจริง (chat template ของ Qwen3-VL-2B-Instruct ทั้งตอนเทรนและตอน serving)

```text
<|im_start|>system
You are an invoice extraction assistant. Transcribe only visible invoice data. Return valid JSON without commentary or markdown.<|im_end|>
<|im_start|>user
<|vision_start|><|image_pad|><|vision_end|>Read this invoice and return one JSON object with exactly these keys in this order:
{"invoice_no": ..., "invoice_date": ..., "seller": ..., "client": ..., "net": ..., "vat": ..., "gross": ...}
Use the text exactly as printed. Amounts: copy the summary totals as printed (e.g. "$ 8 825,67").
Use null for any field you cannot read. Output only the JSON.<|im_end|>
<|im_start|>assistant
```

`<|image_pad|>` ถูกขยายเป็น 736 token สำหรับภาพใบแจ้งหนี้ที่ย่อแล้ว · ตอนเทรนต่อท้ายด้วยคำตอบ และ `<|im_end|>` (คิด loss เฉพาะส่วนนี้)

## รูปแบบคำตอบที่เทรนให้ตอบ

```json
{"invoice_no": "65321852", "invoice_date": "04/11/2021", "seller": "Kaufman, Cooper and Young 33451 Johnson Lake New Ann, NE 54138", "client": "Wells-Carlson 148 Carroll Village Suite 393 South Allisonstad, TX 72090", "net": "$ 194,76", "vat": "$ 19,48", "gross": "$ 214,24"}
```
