import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { BASE_URL, TMP_DIR, RUN_DIR, RUN_LABEL } from './lib/env';

// InvoiceFlow D4 · ทุก TC ใน test/TEST-PLAN.md · black-box (อ่านเฉพาะเอกสารใน ref/)
// workers 1 · ไม่ขนาน: seq · P (G6) · สถิติ upstream เป็นสถานะร่วมทั้งระบบ (TEST-PLAN §2.1)
export default defineConfig({
  testDir: './specs',
  globalSetup: './global-setup.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000, // TEST-PLAN §2.1 · TC ที่ต้องรอนานกว่ากำหนดเองด้วย test.setTimeout (TC-FO-2 150 s)
  expect: { timeout: 10_000 },
  outputDir: path.join(TMP_DIR, 'test-results', RUN_LABEL),
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(RUN_DIR, `results-${RUN_LABEL}.json`) }],
  ],
  use: {
    baseURL: BASE_URL,
    channel: 'chrome',
    launchOptions: { chromiumSandbox: false },
    headless: true,
    viewport: { width: 1280, height: 760 },
    video: { mode: 'on', size: { width: 1280, height: 760 } },
    screenshot: 'off',
    trace: 'off',
    acceptDownloads: true,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
  },
});
