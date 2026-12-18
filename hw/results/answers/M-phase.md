# คำตอบของ AI · ระยะ M (InvoiceFlow · instance 66541320 · 2 × RTX 3090)

| ขั้น | ไฟล์ | สรุป |
|---|---|---|
| M1 | `results/train/split.json` · `DATA-CARD.md` | train 425 · validation 50 (split ของ Dataset @ `d2cde298`) · K6 ซ้ำกับ manifest ชุดลับ 0 · recorder เริ่มก่อนงาน (heartbeat 850 บรรทัด · `final_push=ok`) |
| M2 | `train-config.json` · `train-log.csv` · `val-log.csv` · `curves.png` · `model-card.json` | LoRA r16 บน Qwen3-VL-2B · 5 epoch · 265 step · **21.3 นาที** (04:30:14Z–04:51:33Z · ต่ำกว่า 60 นาที) · เลือก `epoch-5` จาก validation · adapter sha256 `cf284e27…` (Release) · โฮสต์แก้ patch-embed ของ vision เป็น matmul ก่อนเทรน (Conv3d ช้า 24 s/ภาพบน cuDNN 9.10) |
| M3 | `val_predictions.jsonl` | ผ่าน NGINX ทั้ง 2 โมเดล · 100 บรรทัด · `acc_all` Baseline 100.0 · เทรน 100.0 (คำนวณซ้ำด้วย `eval.py score`) · รอบแรกเฉลย null 2 ใบ → แก้ `truth_from_gt` แล้วรันใหม่ |
| M4 | `results/train/COMPARE.md` | ไม่พบ Overfitting (val_loss ลดทุก epoch 0.0284 → 0.0187 · ช่องว่างกับ train_loss 0.0026) · ดูภาพชุดลับ 26 ใบด้วยตา: พบผิด 1 id (`7e2aa337` invoice_no ขาดเลข 6) · ระบุได้ไม่ถึง 3 id จึงไม่เติมเพื่อให้ครบ |
