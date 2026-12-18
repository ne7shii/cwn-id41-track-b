# DATA-CARD · katanaml-org/invoices-donut-data-v1 · hw-41b-ra2vua

| เรื่อง | ค่า |
|---|---|
| Dataset | [`katanaml-org/invoices-donut-data-v1`](https://huggingface.co/datasets/katanaml-org/invoices-donut-data-v1) @ `d2cde298e79c94fb05bc320999deb4b7889b0464` · สัญญาอนุญาต MIT |
| ไฟล์ที่ดาวน์โหลด | `data/train-00000-of-00001-a5c51039eab2980a.parquet` (167,160,443 ไบต์ · sha256 `2c2bf65b7fcb9c21…`) · `data/validation-00000-of-00001-b8a5c4a6237baf25.parquet` (19,910,632 ไบต์ · sha256 `dcc1d76abc7a779c…`) |
| split `test` (26 ใบ) | ไม่ดาวน์โหลด ไม่อ่าน ไม่ใช้ (สคริปต์ขอเฉพาะไฟล์ของ split `train` และ `validation`) |
| จำนวน | train **425** · validation **50** · รวม 475 (ตรงกับโจทย์ §2: 425 / 50) |
| id | `train_000`…`train_424` · `val_000`…`val_049` ตามลำดับแถวของ Dataset · `split.json` เก็บ `id` + sha256 ของไฟล์ภาพต้นฉบับ |
| ภาพต้นฉบับ | 2481×3508: 425 (train) · 393,497–736,959 ไบต์ |
| ภาพที่ป้อนโมเดล | ย่อด้านยาว = `image_size` 1024 (Lanczos รักษาสัดส่วน) → JPEG quality 90 → 724×1024 · กติกาเดียวกับเว็บ วัดผล และ loadgen |
| K6 | ตรวจแล้ว: sha256 ของภาพ 475 ใบไม่ตรงกับ `manifest.csv` ของชุดวัดผลลับ (26 แถว) · ซ้ำ 0 |
| ภาพซ้ำภายใน/ระหว่าง train–validation | 0 ใบ |
| seed | 3739948387 (แบ่งข้อมูลตาม split ของ Dataset · seed ใช้สลับลำดับและสุ่มค่าเริ่ม LoRA) |

## จำนวนตามช่อง (ช่องที่มีค่าในเฉลย)

| ช่อง (`answer`) | แหล่งใน `gt_parse` | train | validation |
|---|---|---|---|
| invoice_no | header.invoice_no | 424 | 50 |
| invoice_date | header.invoice_date | 425 | 50 |
| seller | header.seller | 423 | 50 |
| client | header.client | 424 | 50 |
| net | summary.total_net_worth | 423 | 50 |
| vat | summary.total_vat | 423 | 50 |
| gross | summary.total_gross_worth | 424 | 50 |
| ครบ 3 ช่องของ `acc_all` | invoice_no · invoice_date · gross | 420 | 50 |

## จำนวนตามสถานะของเฉลย (R1–R4 · G7 จาก `ai/common/rules.py`)

| สถานะ | train | validation |
|---|---|---|
| OK | 346 | 42 |
| WARN | 75 | 8 |
| ALERT | 0 | 0 |
| INVALID | 4 | 0 |
| รวม | 425 | 50 |

M (ช่องหัวใบที่ว่างในเฉลย): train M=0: 421 · M=1: 4 · validation M=0: 50 · D > 1 (R1): train 0 · validation 0

## ยอดรวม `gross`

| ช่วง | train | validation |
|---|---|---|
| < $1,000 | 232 | 29 |
| $1,000 – $9,999.99 | 117 | 13 |
| ≥ $10,000 (R2) | 72 | 8 |
| null | 4 | 0 |

รูปแบบที่พิมพ์ (ตัวเลขแทนด้วย 9) ที่พบบ่อยใน train: `$ 999,99` 161 · `$9999,99` 116 · `$99999,99` 24 · `$ 99,99` 24 · `$ 99 999,99` 23 · `$99,99` 21

## ปีของ `invoice_date`

| ช่วงปี | train | validation |
|---|---|---|
| 2010s | 365 | 43 |
| 2020s | 60 | 7 |

## รูปแบบของ `gt_parse` ที่พบ (แปลงด้วย `normalize_gt` ใน `ai/train/invoice_data.py`)

| รูปแบบ | train | validation |
|---|---|---|
| `None-wrapped` | 1 | 1 |
| `flat` | 7 | 1 |
| `nested` | 415 | 48 |
| `nested+None-extra` | 1 | 0 |
| `nested+summary.item_gross_worth` | 1 | 0 |

`nested` = `{header, items, summary}` · `flat` = ทุกช่องอยู่ชั้นเดียว · `None-wrapped` = ห่อด้วยคีย์ `"None"` · `None-extra` = ยอดรวมอยู่ในคีย์ `"None"` แยกจาก summary · `summary.item_gross_worth` = summary ใช้ชื่อคีย์ผิดแทน `total_gross_worth` · ช่องที่เฉลยไม่มีค่า เป้าหมายเป็น `null`

## เป้าหมายของการเทรน

คำตอบของ assistant = JSON 1 ก้อน 7 ช่องเรียงตาม prompt (ข้อความหัวใบตัดช่องว่างหัวท้าย · ยอดเงินตามที่พิมพ์) ตามด้วย `<|im_end|>` · loss คิดเฉพาะ token ของคำตอบ · ทุกเป้าหมายแปลงกลับด้วย `parse_fields` ของ `ai/common/answer.py` ได้ค่าเท่ากับเฉลย (ตรวจทุกแถวก่อนเทรน)

ตัวอย่าง (`val_000`):

```json
{"invoice_no": "65321852", "invoice_date": "04/11/2021", "seller": "Kaufman, Cooper and Young 33451 Johnson Lake New Ann, NE 54138", "client": "Wells-Carlson 148 Carroll Village Suite 393 South Allisonstad, TX 72090", "net": "$ 194,76", "vat": "$ 19,48", "gross": "$ 214,24"}
```
