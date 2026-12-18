import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { BASE_URL, FIX_DIR, RUN_DIR, RUN_LABEL, BUG_MODE, NGINX_URL, LOG_PATH, RESULTS_DIR, EXPECT_BUGS } from './lib/env';

// Entry criteria (TEST-PLAN §6.1): health 200 · fixtures ตาม §2.2 ขนาดตรง (fs.statSync)
const LIMIT = 5 * 1024 * 1024; // 5,242,880

function ffmpegImage(out: string, color: string) {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=64x90`, '-frames:v', '1', out]);
}

function padTo(src: string, out: string, size: number) {
  const base = fs.readFileSync(src);
  const buf = Buffer.alloc(size, 0);
  base.copy(buf, 0); // JPG ปกติ (จบด้วย FF D9) แล้วต่อ 0x00 จนได้ขนาดพอดี (TEST-PLAN §2.2)
  fs.writeFileSync(out, buf);
}

export default async function globalSetup() {
  fs.mkdirSync(FIX_DIR, { recursive: true });
  fs.mkdirSync(RUN_DIR, { recursive: true });
  const f = (n: string) => path.join(FIX_DIR, n);
  ffmpegImage(f('base.jpg'), '0x305060');
  ffmpegImage(f('base.png'), '0x506030');
  fs.copyFileSync(f('base.jpg'), f('scan.jpg'));
  padTo(f('base.jpg'), f('n10000_v700_g10700_m0_5mbm1.jpg'), LIMIT - 1);
  padTo(f('base.jpg'), f('n10000_v700_g10700_m0_5mb.jpg'), LIMIT);
  padTo(f('base.jpg'), f('n10000_v700_g10700_m0_5mb1.jpg'), LIMIT + 1);
  fs.writeFileSync(
    f('invoice.pdf'),
    '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
  );
  fs.writeFileSync(f('fake.jpg'), 'this is a text file renamed to .jpg — not an image\n');

  const jpg = fs.readFileSync(f('base.jpg'));
  const png = fs.readFileSync(f('base.png'));
  const sizes = {
    'n10000_v700_g10700_m0_5mbm1.jpg': fs.statSync(f('n10000_v700_g10700_m0_5mbm1.jpg')).size,
    'n10000_v700_g10700_m0_5mb.jpg': fs.statSync(f('n10000_v700_g10700_m0_5mb.jpg')).size,
    'n10000_v700_g10700_m0_5mb1.jpg': fs.statSync(f('n10000_v700_g10700_m0_5mb1.jpg')).size,
  };
  const problems: string[] = [];
  if (!(jpg[0] === 0xff && jpg[1] === 0xd8)) problems.push('base.jpg ไม่ใช่ JPEG');
  if (png.subarray(1, 4).toString() !== 'PNG') problems.push('base.png ไม่ใช่ PNG');
  if (sizes['n10000_v700_g10700_m0_5mbm1.jpg'] !== 5242879) problems.push('5mbm1 ขนาดผิด');
  if (sizes['n10000_v700_g10700_m0_5mb.jpg'] !== 5242880) problems.push('5mb ขนาดผิด');
  if (sizes['n10000_v700_g10700_m0_5mb1.jpg'] !== 5242881) problems.push('5mb1 ขนาดผิด');

  let health = 'unreachable';
  try {
    const r = await fetch(`${BASE_URL}/api/health`);
    health = `${r.status} ${await r.text()}`;
  } catch (e) {
    health = `unreachable: ${(e as Error).message}`;
  }
  const env = {
    run_label: RUN_LABEL,
    started_utc: new Date().toISOString(),
    base_url: BASE_URL,
    nginx_url: NGINX_URL,
    nginx_log: LOG_PATH,
    results_dir: RESULTS_DIR,
    bug_mode_in_env_file: BUG_MODE,
    expect_bugs: EXPECT_BUGS,
    health,
    fixtures: sizes,
    fixture_problems: problems,
  };
  fs.writeFileSync(path.join(RUN_DIR, `env-${RUN_LABEL}.json`), JSON.stringify(env, null, 2));
  if (problems.length) throw new Error('Entry criteria (fixtures) ไม่ผ่าน: ' + problems.join(' · '));
  if (!health.startsWith('200')) {
    throw new Error(`Entry criteria ไม่ผ่าน: ${BASE_URL}/api/health → ${health} (ตั้ง BASE_URL=http://127.0.0.1:3432 ถ้าต่อ host.docker.internal ไม่ได้)`);
  }
}
