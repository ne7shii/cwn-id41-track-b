#!/usr/bin/env node
// แปลงวิดีโอของทุก TC (จาก JSON reporter) เป็น evidence/gif/TC-<รหัส>.gif
// เกณฑ์: 10 fps · กว้าง 960 px · ≤ 20 วินาที · ≤ 3 MB ต่อไฟล์ · รวมทุก GIF ≤ 60 MB
// ถ้าใหญ่เกิน: ลดจำนวนสี → ลดความยาว → ลด fps (ไม่ข้ามไฟล์)
// ใช้: node scripts/make-gifs.mjs [RUN_LABEL] [--only TC-A,TC-B]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(here, '../../..');
const RUN_DIR = path.resolve(APP, process.env.RUN_DIR || 'test/evidence/run');
const GIF_DIR = path.resolve(APP, process.env.GIF_DIR || 'evidence/gif');
const label = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : process.env.RUN_LABEL || 'run1';
const onlyIdx = process.argv.indexOf('--only');
const only = onlyIdx > 0 ? new Set(process.argv[onlyIdx + 1].split(',')) : null;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TOTAL = 60 * 1024 * 1024;
const MAX_LEN = 20;

const report = JSON.parse(fs.readFileSync(path.join(RUN_DIR, `results-${label}.json`), 'utf8'));
const tests = [];
(function walk(suites) {
  for (const s of suites || []) {
    for (const sp of s.specs || []) {
      for (const t of sp.tests) {
        const r = t.results[t.results.length - 1];
        if (!r) continue;
        const videos = (r.attachments || []).filter((a) => a.name === 'video' && a.path);
        const ann = (t.annotations || []).concat(r.annotations || []).find((a) => a.type === 'gif-start-s');
        tests.push({ id: sp.title.split(' ')[0], title: sp.title, status: r.status, videos: videos.map((v) => v.path), gifStart: ann ? Number(ann.description) : 0 });
      }
    }
    walk(s.suites);
  }
})(report.suites);

function probe(file) {
  let d = 0;
  try {
    d = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
  } catch {}
  if (!(Number.isFinite(d) && d > 0)) {
    // webm ของ Playwright อาจไม่มี duration ใน header → นับจากการถอดรหัส
    const out = execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,r_frame_rate', '-of', 'json', file]).toString();
    const s = JSON.parse(out).streams[0];
    const [a, b] = s.r_frame_rate.split('/').map(Number);
    d = Number(s.nb_read_frames) / (a / b);
  }
  return d;
}

function makeGif(input, out, start, len, fps, colors) {
  const vf = `fps=${fps},scale=960:-2:flags=bilinear,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', start.toFixed(2), '-t', len.toFixed(2), '-i', input, '-vf', vf, '-loop', '0', out]);
  return fs.statSync(out).size;
}

fs.mkdirSync(GIF_DIR, { recursive: true });
const summaryPath = path.join(RUN_DIR, `gif-summary-${label}.json`);
const prev = fs.existsSync(summaryPath) ? JSON.parse(fs.readFileSync(summaryPath, 'utf8')) : { files: {} };
const summary = { run: label, made_utc: new Date().toISOString(), limits: { fps: 10, width: 960, max_s: MAX_LEN, max_bytes: MAX_BYTES, max_total: MAX_TOTAL }, files: prev.files || {} };

for (const t of tests) {
  if (only && !only.has(t.id)) continue;
  const out = path.join(GIF_DIR, `${t.id}.gif`);
  if (!t.videos.length) {
    summary.files[t.id] = { error: 'ไม่มีวิดีโอ' };
    console.log(t.id, 'NO VIDEO');
    continue;
  }
  const video = t.videos[0];
  const dur = probe(video);
  // ช่วง GIF: จบที่ท้ายวิดีโอเสมอ (มีภาพผลจริง + ตาราง ✓/✗ ของ P8) · เริ่มที่ markGif() แต่ไม่เกิน 20 วินาที
  let start = Math.max(0, t.gifStart - 0.5, dur - MAX_LEN);
  const ladder = [
    [10, 48, MAX_LEN],
    [10, 32, MAX_LEN],
    [10, 32, 15],
    [10, 24, 12],
    [8, 24, 12],
    [6, 16, 10],
    [5, 16, 8],
  ];
  let size = 0;
  let used = null;
  for (const [fps, colors, maxLen] of ladder) {
    const s = Math.max(start, dur - maxLen);
    const len = Math.min(maxLen, dur - s);
    size = makeGif(video, out, s, len, fps, colors);
    used = { fps, colors, start_s: +s.toFixed(2), len_s: +len.toFixed(2) };
    if (size <= MAX_BYTES) break;
  }
  const dims = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]).toString().trim();
  summary.files[t.id] = { file: path.relative(APP, out), bytes: size, video_s: +dur.toFixed(2), ...used, dims, status: t.status };
  console.log(`${t.id.padEnd(12)} ${(size / 1024).toFixed(0).padStart(5)} KB  ${used.len_s}s @${used.fps}fps ${used.colors}c  ${dims}  (video ${dur.toFixed(1)}s)`);
}
const total = Object.values(summary.files).reduce((a, f) => a + (f.bytes || 0), 0);
summary.total_bytes = total;
summary.count = Object.values(summary.files).filter((f) => f.bytes).length;
summary.over_3mb = Object.entries(summary.files).filter(([, f]) => f.bytes > MAX_BYTES).map(([k]) => k);
summary.over_20s = Object.entries(summary.files).filter(([, f]) => f.len_s > MAX_LEN + 0.05).map(([k]) => k);
fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
console.log(`รวม ${summary.count} ไฟล์ · ${(total / 1024 / 1024).toFixed(2)} MB (เพดาน 60 MB) · เกิน 3 MB: ${summary.over_3mb.length} · เกิน 20 s: ${summary.over_20s.length}`);
if (total > MAX_TOTAL) {
  console.error('รวม GIF เกิน 60 MB');
  process.exitCode = 1;
}
