อ่าน board, Compose และ DESIGN §5/§7.3 แล้ว เตรียม dependencies ใน .tmp-B06 และกำลังทำ mock กับ nginx และชุดทดสอบ
สร้าง mock และ nginx แล้ว ทดสอบ nginx -t และ /v1/models ผ่าน Docker ชั่วคราวสำเร็จ กำลังทดสอบ SSE, logprobs, 500, failover
unit tests 4/4 ผ่าน ทดสอบผ่าน nginx 30 คำขอรวม SSE 15 ครั้ง ครบทั้ง 2 port และ log ตรง request ID, failover 20/20 ผ่าน กำลังตรวจ recovery
B06 เสร็จสมบูรณ์ recovery หลัง fail_timeout ผ่าน ยุติ containers และลบ .tmp-B06 แล้ว
