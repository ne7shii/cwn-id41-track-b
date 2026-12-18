import fs from 'node:fs';
import { LOG_PATH } from './env';

export type LogLine = {
  line: string;
  fields: string[];
  requestId: string;
  msec: string;
  upstream: string;
  upstreamTime: string;
  requestTime: string;
  status: string;
  method: string;
  uri: string;
  tag: string;
};

/** จำขนาดไฟล์ก่อนเริ่ม TC (TEST-PLAN §2.1: อ่านเฉพาะบรรทัดที่เพิ่มหลังเริ่ม TC) */
export function logMark(): number {
  try {
    return fs.statSync(LOG_PATH).size;
  } catch {
    return 0;
  }
}

export function logSince(mark: number): LogLine[] {
  let buf: Buffer;
  try {
    buf = fs.readFileSync(LOG_PATH);
  } catch {
    return [];
  }
  return buf
    .subarray(mark)
    .toString('utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((line) => {
      const f = line.split('|');
      return {
        line,
        fields: f,
        requestId: f[0] ?? '',
        msec: f[1] ?? '',
        upstream: f[2] ?? '',
        upstreamTime: f[3] ?? '',
        requestTime: f[4] ?? '',
        status: f[5] ?? '',
        method: f[6] ?? '',
        uri: f[7] ?? '',
        tag: f[f.length - 1] ?? '',
      };
    });
}

/** รอให้ NGINX เขียนบรรทัดที่ต้องการลงล็อก (เขียนหลังส่งคำตอบ) */
export async function waitLog(mark: number, pred: (l: LogLine[]) => boolean, timeoutMs = 5000): Promise<LogLine[]> {
  const end = Date.now() + timeoutMs;
  let lines = logSince(mark);
  while (!pred(lines) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 200));
    lines = logSince(mark);
  }
  return lines;
}
