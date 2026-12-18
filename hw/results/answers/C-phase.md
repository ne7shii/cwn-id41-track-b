# คำตอบของ AI · ระยะ C (InvoiceFlow)

| ขั้น | ไฟล์ | สรุป |
|---|---|---|
| C1 | `results/deploy/E2E.md` · `evidence/gif/gpu-e2e.gif` | เว็บบนเครื่องเรา (`AI_MODE=gpu` · stamp `bc10208` · `vast:66541320`) → tunnel → NGINX · 10 รายการแรกของ ORDER: OK 7 · WARN 2 · ALERT 1 · `request_id` พบใน `nginx_access.log` 10/10 · กระจาย 2 replica |
| C2 | `results/quality/baseline_predictions.jsonl` · `predictions.jsonl` · `manifest.csv` | 26/26 ทั้ง 2 โมเดล · error 0 · คำตอบ 3 ช่องตรงกันทุกใบ · คาด `acc_all` ≈ 96.2 ทั้งคู่ (ดูด้วยตา) → ผ่าน ≥ 80 แต่ไม่ถึง +5.0 เหนือ Baseline |
| C3 | `results/serving/summary.json` · `loadgen_raw.jsonl` · `evidence/gif/gpu-load.gif` | ความจุ c1 **4** · c2 **256** · c3 **512** · c2÷c1 64.0 · c3÷c2 2.0 · error 0 ทุกระดับ |
| C4 | `failover_timeline.json` · `evidence/gif/gpu-failover.gif` | N_f 256 · kill PGID ของ :8002 ที่วินาที 30 · error [40,90) = **0** → ผ่าน · [30,40) 128 (stream ที่ค้างบน :8002) |
| C5 | `results/serving/SERVING.md` | ค่าที่ตั้งจริง · คอขวด c1 = คิว (ttft 239→6,745 ms ขณะ speed คงที่ ~136) · c2 = compute GPU เดียว (rps อิ่มที่ ~31.6 · util 92 %) · c3 ขยาย 1.92 เท่า |
