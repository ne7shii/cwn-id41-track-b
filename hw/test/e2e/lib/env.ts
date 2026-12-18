import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const E2E_DIR = path.resolve(here, '..');
export const APP_DIR = path.resolve(E2E_DIR, '../..');

function readDotEnv(): Record<string, string> {
  try {
    const out: Record<string, string> = {};
    for (const line of fs.readFileSync(path.join(APP_DIR, '.env'), 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
    return out;
  } catch {
    return {};
  }
}
export const DOTENV = readDotEnv();

/** ค่าตั้งต้นตามเกณฑ์ของบล็อก · เครื่องนี้ต่อ host.docker.internal ไม่ได้ ให้รันด้วย BASE_URL=http://127.0.0.1:3432 (EXPLORATION §6-1) */
export const BASE_URL = (process.env.BASE_URL || 'http://host.docker.internal:3432').replace(/\/$/, '');
export const NGINX_URL = (process.env.NGINX_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
export const AI_API_KEY = process.env.AI_API_KEY || DOTENV.AI_API_KEY || 'mock-key-not-secret';
export const TEST_KEY = process.env.TEST_KEY || DOTENV.TEST_KEY || 'hw-test-key';
export const STUDENT_TAG = process.env.STUDENT_TAG || DOTENV.STUDENT_TAG || 'hw-41b-ra2vua';
export const BUG_MODE = DOTENV.BUG_MODE ?? '';
export const COMPOSE = process.env.COMPOSE || 'docker compose -p ifd -f docker-compose.yml -f test/compose.d.yml';
export const LOG_PATH = process.env.NGINX_LOG || path.join(APP_DIR, 'logs', 'nginx_access.log');
/** ไฟล์ผลจากเครื่อง GPU · ค่าตั้งต้น ../results (เทียบกับโฟลเดอร์ app ตามโครง hw/app · hw/results) */
export const RESULTS_DIR = path.resolve(APP_DIR, process.env.RESULTS_DIR || '../results');
export const TMP_DIR = path.join(APP_DIR, '.tmp-D05');
export const FIX_DIR = path.join(TMP_DIR, 'fixtures');
export const RUN_DIR = path.resolve(APP_DIR, process.env.RUN_DIR || 'test/evidence/run');
export const RUN_LABEL = process.env.RUN_LABEL || 'run1';
/** TC-BUG-1: 0 = คาดว่าไม่มีบั๊ก (0/8 กติกาผิด) · 1 = รอบ BUG_MODE=1 (คาด ≥ 3/8) */
export const EXPECT_BUGS = process.env.EXPECT_BUGS === '1';
export const PASSWORD = 'Hw-test-pass';
export const SECRETS = [AI_API_KEY, TEST_KEY].filter(Boolean);
