import fs from 'node:fs';
import path from 'node:path';
import { FIX_DIR } from './env';

export type FP = { name: string; mimeType: string; buffer: Buffer };

const cache = new Map<string, Buffer>();
function fixture(name: string): Buffer {
  if (!cache.has(name)) cache.set(name, fs.readFileSync(path.join(FIX_DIR, name)));
  return cache.get(name)!;
}

/** ภาพ JPG จริง 64×90 ตั้งชื่อตาม TEST-DATA §1 (ชื่อขึ้นต้น n<net>_v… · ส่วนต่อท้าย _NN อยู่ท้ายชื่อ) */
export const jpg = (name: string): FP => ({ name, mimeType: 'image/jpeg', buffer: fixture('base.jpg') });
export const png = (name: string): FP => ({ name, mimeType: 'image/png', buffer: fixture('base.png') });
export const fromFixture = (name: string, mimeType = 'image/jpeg'): FP => ({ name, mimeType, buffer: fixture(name) });
export const pdf = (): FP => ({ name: 'invoice.pdf', mimeType: 'application/pdf', buffer: fixture('invoice.pdf') });
export const fakeJpg = (): FP => ({ name: 'fake.jpg', mimeType: 'image/jpeg', buffer: fixture('fake.jpg') });
export const scan = (): FP => ({ name: 'scan.jpg', mimeType: 'image/jpeg', buffer: fixture('scan.jpg') });

export const pad = (i: number, w = 2) => String(i).padStart(w, '0');

// ย่อชื่อตาม TEST-PLAN §2.2
export const OKf = (s: string) => jpg(`n10000_v700_g10700_m0_${s}.jpg`);
export const WARNf = (s: string) => jpg(`n10000_v700_g10700_m1_${s}.jpg`);
export const ALERTf = (s: string) => jpg(`n10000_v700_g10702_m0_${s}.jpg`);
export const INVf = (s: string) => jpg(`n0_v0_g0_m0_${s}.jpg`);
export const ERRf = (s: string) => jpg(`poison_${s}.jpg`);

/** สร้าง n ไฟล์ด้วยตัวสร้างชื่อ fn(prefix + เลข) */
export function many(fn: (s: string) => FP, n: number, prefix = '', width = 2, start = 1): FP[] {
  return Array.from({ length: n }, (_, i) => fn(prefix + pad(i + start, width)));
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
