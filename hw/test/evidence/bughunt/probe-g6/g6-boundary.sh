#!/usr/bin/env bash
# D06 · probe ขอบ G6 แบบ black-box (API เท่านั้น) · BUG_MODE=1 · ใช้ภาพ base.jpg จาก .tmp-D05/fixtures
# ผลคาดตาม BR-G6: รับเมื่อ P + n ≤ 200 · เกิน → 429 + Retry-After = max(60, ceil((P+n-200)/8)*60)
set -u
B=${BASE_URL:-http://127.0.0.1:3432}; K=${TEST_KEY:-hw-test-key}
APP=$(cd "$(dirname "$0")/../../../.." && pwd); IMG=$APP/.tmp-D05/fixtures/base.jpg
W=$(mktemp -d); trap 'rm -rf "$W"; curl -s -o /dev/null -X POST -H "X-Test-Key: $K" -H "Content-Type: application/json" -d "{\"paused\":false}" $B/api/test/dispatcher' EXIT
J=$W/cj
curl -s -o /dev/null -X POST -H "X-Test-Key: $K" $B/api/test/reset
curl -s -o /dev/null -X POST -H "X-Test-Key: $K" -H "Content-Type: application/json" -d '{"paused":true}' $B/api/test/dispatcher
curl -s -o /dev/null -c $J -H "Content-Type: application/json" -d '{"username":"staff1","password":"Hw-test-pass"}' $B/api/auth/login
send() { # $1 = n · $2 = tag
  local args=(); for i in $(seq 1 $1); do cp "$IMG" "$W/n10000_v700_g10700_m0_$2$i.jpg"; args+=(-F "files=@$W/n10000_v700_g10700_m0_$2$i.jpg;type=image/jpeg"); done
  curl -s -b $J -o $W/body -D $W/hdr -w '%{http_code}' "${args[@]}" $B/api/batches
}
ra() { grep -i '^retry-after:' $W/hdr | tr -d '\r' | awk '{print $2}'; }
P=0
for b in 1 2 3 4 5 6; do s=$(send 30 f$b); P=$((P+30)); done
s=$(send 19 g); P=$((P+19)); echo "fill: P=$P (last status $s)"
for n in 2 1 1 2 6; do  # ผลคาดคำนวณจากสูตร BR-G6 ด้วย P ที่ระบบรับจริง (ไม่ hardcode)
  t=$((P+n)); if [ $t -le 200 ]; then es=201; er=-; else es=429; er=$(( ( (t-200+7)/8 )*60 )); [ $er -lt 60 ] && er=60; fi
  s=$(send $n x$P$n); r=$(ra); [ -z "$r" ] && r=-
  ok=$([ "$s" = "$es" ] && [ "$r" = "$er" ] && echo ok || echo BUG)
  echo "P=$P + n=$n (P+n=$t) → status=$s Retry-After=$r · คาดตาม BR-G6 $es / $er · $ok"
  [ "$s" = 201 ] && P=$((P+n))
done
