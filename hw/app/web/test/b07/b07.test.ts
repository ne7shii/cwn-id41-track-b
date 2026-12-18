/**
 * B07 unit tests (ไม่ต้องใช้ฐานข้อมูล): npx tsx --test test/b07/b07.test.ts
 *   ยอดดอลลาร์ · เหตุผลแก้ผล G8 (9 → ปฏิเสธ · 10 · 11 → รับ) · build-stamp · สถานะที่แก้ได้
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { canOverride, dollars, isOverrideStatus, reasonLength, reasonOk } from "../../components/format";
import { NO_SHA, buildStampText, utcStamp } from "../../components/buildStamp";

test("dollars: cents → $ with thousands separators", () => {
  assert.equal(dollars(10700), "$107.00");
  assert.equal(dollars(1000000), "$10,000.00");
  assert.equal(dollars(999999), "$9,999.99");
  assert.equal(dollars(1), "$0.01");
  assert.equal(dollars(0), "$0.00");
  assert.equal(dollars(-500), "-$5.00");
  assert.equal(dollars(123456789), "$1,234,567.89");
  assert.equal(dollars(null), "—");
  assert.equal(dollars(undefined), "—");
});

test("G8 reason: [...reason.trim()].length >= 10", () => {
  assert.equal(reasonOk("123456789"), false); // 9
  assert.equal(reasonOk("1234567890"), true); // 10
  assert.equal(reasonOk("12345678901"), true); // 11
  assert.equal(reasonOk("   123456789   "), false); // 9 หลังตัดช่องว่าง
  assert.equal(reasonOk("\n\t1234567890 \n"), true);
  assert.equal(reasonOk("ยอดไม่ตรงกับต้นฉบับ"), true);
  assert.equal(reasonLength("😀😀😀😀😀😀😀😀😀"), 9); // code point ไม่ใช่ UTF-16 unit
  assert.equal(reasonOk("😀😀😀😀😀😀😀😀😀"), false);
  assert.equal(reasonOk("😀😀😀😀😀😀😀😀😀😀"), true);
  assert.equal(reasonOk(undefined), false);
  assert.equal(reasonOk(1234567890), false);
});

test("override statuses", () => {
  for (const s of ["OK", "WARN", "ALERT", "INVALID"]) {
    assert.equal(isOverrideStatus(s), true);
    assert.equal(canOverride(s), true);
  }
  for (const s of ["ERROR", "QUEUED", "PROCESSING", "ok", ""]) {
    assert.equal(canOverride(s), false);
  }
});

test("build-stamp format", () => {
  const now = new Date("2026-12-18T08:30:12.345Z");
  assert.equal(utcStamp(now), "2026-12-18T08:30:12Z");
  assert.equal(
    buildStampText({ STUDENT_TAG: "hw-41b-ra2vua", AI_MODE: "mock" }, "abc1234", now),
    "hw-41b-ra2vua · mock · abc1234 · 2026-12-18T08:30:12Z",
  );
  assert.equal(buildStampText({}, "abc1234", now), "hw-41b-ra2vua · mock · abc1234 · 2026-12-18T08:30:12Z");
  assert.equal(
    buildStampText({ AI_MODE: "gpu", VAST_INSTANCE_ID: "12345678" }, "abc1234", now),
    "hw-41b-ra2vua · gpu · abc1234 · 2026-12-18T08:30:12Z · vast:12345678",
  );
  assert.match(
    buildStampText({ GIT_SHA: "0123456789abcdef0123456789abcdef01234567" }, undefined, now),
    /^hw-41b-ra2vua · mock · 0123456 · 2026-12-18T08:30:12Z$/,
  );
  assert.equal(NO_SHA.length, 7);
});
