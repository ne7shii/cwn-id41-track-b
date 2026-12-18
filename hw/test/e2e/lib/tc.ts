import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { APP_DIR, COMPOSE, NGINX_URL, AI_API_KEY, RUN_DIR, RUN_LABEL, SECRETS } from './env';
import { dispatcher, disposeAll, health } from './api';

export type Check = { label: string; expected: string; actual: string; ok: boolean; info?: boolean };

const show = (v: unknown): string => {
  if (v === undefined) return 'undefined';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
};

/** ปิดบังคีย์ (Authorization · X-Test-Key · AI_API_KEY) และคุกกี้ก่อนแสดงบนภาพหรือบันทึก (TEST-PLAN P7) */
export function mask(s: string): string {
  let out = s;
  for (const k of SECRETS) out = out.split(k).join('***');
  out = out.replace(/(Bearer\s+)[^\s"',]+/gi, '$1***');
  out = out.replace(/((?:set-)?cookie["']?\s*[:=]\s*["']?)[^"'\n]+/gi, '$1***');
  return out;
}

export class Tc {
  checks: Check[] = [];
  notes: string[] = [];
  gifStartS: number | null = null;
  mockStopped: string[] = [];
  t0 = Date.now();
  stepText = '';
  constructor(
    public page: Page,
    public id: string,
    public title: string,
    public ti: TestInfo,
  ) {}

  /** ตรวจแบบเก็บผล (ไม่หยุดที่ข้อแรก) · ok ไม่ระบุ = เทียบ JSON เท่ากัน */
  check(label: string, actual: unknown, expected: unknown, ok?: boolean) {
    const pass = ok ?? show(actual) === show(expected);
    this.checks.push({ label, expected: mask(show(expected)), actual: mask(show(actual)), ok: !!pass });
    return !!pass;
  }
  /** ข้อมูลประกอบ (แสดง ✓/✗ แต่ไม่ใช้ตัดสินผล TC) */
  info(label: string, actual: unknown, expected: unknown, ok: boolean) {
    this.checks.push({ label, expected: mask(show(expected)), actual: mask(show(actual)), ok, info: true });
  }
  /** แสดงผลตรวจที่ได้ถึงตอนนี้บนหน้า (TC ที่ตรวจทาง API เป็นหลัก · P7) */
  async live(text: string) {
    this.stepText = text;
    await showPanel(this.page, this, null, true).catch(() => {});
    await this.page.waitForTimeout(400);
  }
  note(s: string) {
    this.notes.push(mask(s));
  }
  /** เริ่มช่วงที่จะตัดเป็น GIF (ตัดช่วงเตรียมข้อมูลทาง API ออก · TEST-PLAN §8) */
  markGif() {
    this.gifStartS = (Date.now() - this.t0) / 1000;
  }
  /** ป้ายขั้นตอนมุมขวาบนของหน้า (เพื่อให้อ่าน GIF ได้ · ไม่ใช่ส่วนของเว็บ) */
  async step(text: string) {
    this.stepText = text;
    await this.caption();
  }
  async caption() {
    const text = `${this.id} · ${this.stepText}`;
    await this.page
      .evaluate((t) => {
        let el = document.getElementById('__tc_caption');
        if (!el) {
          el = document.createElement('div');
          el.id = '__tc_caption';
          el.setAttribute('style', 'position:fixed;right:8px;top:8px;z-index:2147483647;background:#111c;color:#fff;font:600 15px system-ui,sans-serif;padding:6px 10px;border-radius:6px;pointer-events:none;max-width:60%');
          document.body.appendChild(el);
        }
        el.textContent = t;
      }, text)
      .catch(() => {});
  }
  async pause(ms = 700) {
    await this.page.waitForTimeout(ms);
  }
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** P7 แสดงผลการตรวจบนหน้า (ตาราง ✓/✗) ให้ GIF มีภาพผล · ปิดบังคีย์/คุกกี้ */
export async function showPanel(page: Page, t: Tc, err: unknown, inProgress = false) {
  const failed = t.checks.filter((c) => !c.ok && !c.info);
  const verdict = inProgress ? `กำลังตรวจ · ${t.stepText}` : err || failed.length ? 'ไม่ผ่าน' : 'ผ่าน';
  const color = inProgress ? '#37474f' : verdict === 'ผ่าน' ? '#1b7f3b' : '#b3261e';
  const ordered = inProgress ? [...t.checks].reverse() : [...failed, ...t.checks.filter((c) => c.ok || c.info)];
  const maxRows = 24;
  const rows = ordered.slice(0, maxRows);
  const more = ordered.length - rows.length;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{font:15px system-ui,'Noto Sans Thai',sans-serif;margin:0;background:#f6f7f9;color:#111}
    header{background:${color};color:#fff;padding:12px 18px}
    h1{font-size:22px;margin:0} .sub{font-size:14px;opacity:.9;margin-top:4px}
    table{border-collapse:collapse;width:calc(100% - 24px);margin:10px 12px;background:#fff;font-size:13px}
    td,th{border:1px solid #ddd;padding:3px 6px;vertical-align:top;text-align:left;word-break:break-all}
    th{background:#eee} .ok{background:#1b7f3b;color:#fff;font-weight:700;text-align:center} .ng{background:#b3261e;color:#fff;font-weight:700;text-align:center} tr.bad td{background:#fde7e7}
    .err{margin:8px 12px;padding:8px;background:#fde7e7;border:1px solid #b3261e;white-space:pre-wrap;font-size:12px}
    .note{margin:4px 12px;font-size:12px;color:#444}</style></head><body>
    <header><h1>${esc(t.id)} · ${verdict} (${t.checks.filter((c) => !c.info).length - failed.length}/${t.checks.filter((c) => !c.info).length} ข้อตรวจผ่าน)</h1>
    <div class="sub">${esc(t.title)} · ${new Date().toISOString()} · run ${esc(RUN_LABEL)}</div></header>
    ${err ? `<div class="err">${esc(mask(String((err as Error)?.message ?? err)).slice(0, 900))}</div>` : ''}
    <table><tr><th>#</th><th>ตรวจ</th><th>คาด</th><th>ได้จริง</th><th></th></tr>
    ${rows
      .map(
        (c, i) =>
          `<tr class="${c.ok || c.info ? '' : 'bad'}"><td>${i + 1}</td><td>${esc(c.label)}</td><td>${esc(c.expected.slice(0, 160))}</td><td>${esc(c.actual.slice(0, 160))}</td><td class="${c.ok ? 'ok' : 'ng'}" style="${c.info ? 'opacity:.6' : ''}">${c.ok ? '✓' : '✗'}${c.info ? ' (ข้อมูล)' : ''}</td></tr>`,
      )
      .join('')}
    </table>${more > 0 ? `<div class="note">… และอีก ${more} ข้อ${inProgress ? '' : ' (ผ่านทั้งหมด)'} · รายละเอียดครบใน test/evidence/run/</div>` : ''}
    ${t.notes.map((n) => `<div class="note">• ${esc(n.slice(0, 300))}</div>`).join('')}
    </body></html>`;
  await page.setContent(html);
}

export function compose(args: string) {
  return execSync(`${COMPOSE} ${args}`, { cwd: APP_DIR, stdio: 'pipe', timeout: 120_000 }).toString();
}

/** ยืนยันว่า upstream ตอบผ่าน NGINX (ใช้หลัง start mock-ai กลับ) */
export async function nginxReady(timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(`${NGINX_URL}/v1/models`, { headers: { Authorization: `Bearer ${AI_API_KEY}` } });
      if (r.status === 200) return true;
    } catch {
      /* ยังไม่พร้อม */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** P8 ข้อ ② ③: เปิด Dispatcher คืน · start mock-ai ที่ TC หยุดไว้ · ยืนยัน health และ upstream */
async function cleanup(t: Tc) {
  const out: string[] = [];
  try {
    await dispatcher(false);
  } catch (e) {
    out.push('dispatcher: ' + (e as Error).message);
  }
  if (t.mockStopped.length) {
    try {
      compose(`start ${t.mockStopped.join(' ')}`);
      const ok = await nginxReady();
      const h = await health();
      t.note(`P8: start ${t.mockStopped.join(' ')} · NGINX ตอบ=${ok} · health=${h.status}`);
    } catch (e) {
      out.push('compose start: ' + (e as Error).message);
    }
  }
  await disposeAll();
  if (out.length) t.note('P8 ปัญหา: ' + out.join(' · '));
}

/**
 * โครงร่วมของทุก TC: body เก็บผลตรวจลง t.check() · finally (P8): ภาพผลจริง → ตาราง ✓/✗ → คืนบริการ
 * แล้วจึงตัดสินผลด้วย expect (ข้อตรวจที่ไม่ผ่านทุกข้อแสดงในข้อความ error)
 */
export async function runTc(page: Page, info: TestInfo, title: string, body: (t: Tc) => Promise<void>) {
  const id = title.split(' ')[0];
  const t = new Tc(page, id, title, info);
  let err: unknown = null;
  try {
    await body(t);
  } catch (e) {
    err = e;
  } finally {
    // P8 ① ภาพ/ผลจริงก่อนปิดหน้า (รวมกรณีล้ม)
    try {
      await t.caption();
      await page.waitForTimeout(800);
      const png = await page.screenshot({ fullPage: false });
      if (err || t.checks.some((c) => !c.ok && !c.info)) {
        const dir = path.join(RUN_DIR, `fail-${RUN_LABEL}`);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${id}.png`), png);
      }
    } catch {
      /* หน้าอาจปิดไปแล้ว */
    }
    await cleanup(t);
    try {
      await showPanel(page, t, err);
      await page.waitForTimeout(2500);
    } catch {
      /* ignore */
    }
    const record = {
      id,
      title,
      run: RUN_LABEL,
      error: err ? mask(String((err as Error)?.stack ?? err)) : null,
      checks: t.checks,
      notes: t.notes,
      gif_start_s: t.gifStartS,
      duration_s: (Date.now() - t.t0) / 1000,
    };
    await info.attach('tc-checks.json', { body: JSON.stringify(record, null, 2), contentType: 'application/json' });
    info.annotations.push({ type: 'gif-start-s', description: String(t.gifStartS ?? 0) });
    const dir = path.join(RUN_DIR, `checks-${RUN_LABEL}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(record, null, 2));
  }
  if (err) throw err;
  const failed = t.checks.filter((c) => !c.ok && !c.info).map((c) => `${c.label}: คาด ${c.expected} · ได้ ${c.actual}`);
  expect(failed, `${id}: ข้อตรวจที่ไม่ผ่าน`).toEqual([]);
}
