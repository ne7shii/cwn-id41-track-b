import { test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { runTc, compose, nginxReady, type Tc } from '../lib/tc';
import { reset, api, postBatch, items, waitFinal, telemetry } from '../lib/api';
import { OKf, many } from '../lib/files';
import { uiLogin, uiSubmit, waitRows, byIds, readTelemetry, highlight } from '../lib/ui';
import { submitAndWait } from '../lib/flows';
import { logMark, logSince, waitLog } from '../lib/log';
import { chat, grossLogprob, chatBody } from '../lib/nginx';
import { APP_DIR, NGINX_URL, AI_API_KEY, STUDENT_TAG, RESULTS_DIR } from '../lib/env';

// กลุ่ม 6 · infra: telemetry · NGINX · mock contract · stream · ไฟล์ร่วม · failover (TEST-PLAN §4.3)

const port = (u: string) => (u.match(/:(\d+)$/) ?? [])[1] ?? '';

async function adminTelemetry(t: Tc) {
  await uiLogin(t.page, 'admin1');
  await t.page.goto('/telemetry');
  await t.step('admin1 เปิด /telemetry');
  await t.page.waitForTimeout(1300);
  await highlight(t.page, '[data-testid=upstream-row]');
  const tel = await readTelemetry(t.page);
  await t.pause(800);
  return tel;
}

test('TC-TEL-1 · ส่ง 30 ใบ → upstream 2 ตัว count > 0 · pending = QUEUED+PROCESSING · ไม่แสดงข้อมูลใบ (V15)', async ({ page }, info) => {
  await runTc(page, info, 'TC-TEL-1 · ส่ง 30 ใบ → upstream 2 ตัว count > 0 · pending = QUEUED+PROCESSING · ไม่แสดงข้อมูลใบ (V15)', async (t) => {
    await reset();
    const mark = logMark();
    const rv = await api('reviewer1');
    const ad = await api('admin1');
    await uiLogin(page, 'staff1');
    await page.goto('/submit');
    const files = many(OKf, 30);
    await page.getByTestId('submit-files').setInputFiles(files);
    await t.step('ส่ง 30 ใบ · poll pending เทียบ QUEUED+PROCESSING');
    const [resp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/batches') && r.request().method() === 'POST'),
      page.getByTestId('submit-send').click(),
    ]);
    t.check('POST /api/batches status', resp.status(), 201);
    const ids: number[] = ((await resp.json().catch(() => null))?.items ?? []).map((i: { id: number }) => i.id);
    // poll: อ่าน items → telemetry → items · ถ้า 2 ครั้งของ items ไม่ตรงกัน ทิ้งรอบนั้น (กันการเปลี่ยนระหว่างอ่าน)
    const obs: { q: number; p: number; pending: number }[] = [];
    let polls = 0;
    let unstable = 0;
    const end = Date.now() + 15_000;
    while (Date.now() < end) {
      const cnt = async () => {
        const its = (await items(rv)).filter((i) => !i.urgent);
        return { q: its.filter((i) => i.status === 'QUEUED').length, p: its.filter((i) => i.status === 'PROCESSING').length };
      };
      const a = await cnt();
      const pending = (await telemetry(ad)).pending;
      const c = await cnt();
      polls++;
      if (a.q === c.q && a.p === c.p) obs.push({ ...a, pending });
      else unstable++;
      if (a.q + a.p === 0 && c.q + c.p === 0) break;
    }
    const withProc = obs.filter((o) => o.p > 0);
    const match = withProc.filter((o) => o.pending === o.q + o.p);
    const mismatch = obs.filter((o) => o.pending !== o.q + o.p);
    t.check('เห็น PROCESSING > 0 และ pending = QUEUED+PROCESSING อย่างน้อย 1 ครั้ง', `${match.length} ครั้ง (PROCESSING>0 ${withProc.length} ครั้ง)`, '≥ 1', match.length >= 1);
    t.check('รอบที่อ่านนิ่งแล้ว pending ≠ QUEUED+PROCESSING', mismatch.map((o) => `${o.pending}≠${o.q}+${o.p}`), []);
    t.note(`poll ${polls} รอบ · นิ่ง ${obs.length} · ทิ้ง ${unstable} · ตัวอย่าง ${JSON.stringify(withProc.slice(0, 3))}`);
    await page.goto('/results');
    await waitRows(page, 30, byIds(ids));
    const tel = await adminTelemetry(t);
    const ups = tel.upstreams as Record<string, string>[];
    t.check('upstream-row 2 แถว (พอร์ต)', ups.map((u) => port(u.upstream)).sort(), ['8001', '8002']);
    t.check('data-count > 0 ทั้งคู่', ups.map((u) => Number(u.count)), 'ทั้งคู่ > 0', ups.length === 2 && ups.every((u) => Number(u.count) > 0));
    t.check('data-count รวม = 30', ups.reduce((a, u) => a + Number(u.count), 0), 30);
    t.check('ทั้งคู่ data-state="up"', ups.map((u) => u.state), ['up', 'up']);
    t.check('telemetry-pending = 0', String(tel.pending), '0');
    t.check('หน้าไม่มีชื่อไฟล์', /\.jpg|n10000_v700/.test(tel.text), false);
    t.check('หน้าไม่มียอดเงิน ($)', tel.text.includes('$'), false);
    t.check('หน้าไม่มี MOCK', tel.text.includes('MOCK'), false);
    const lines = (await waitLog(mark, (l) => l.filter((x) => x.status === '200').length >= 30)).filter((l) => l.uri.includes('/v1/chat/completions'));
    const lp = [...new Set(lines.map((l) => port(l.upstream.split(',').pop()!.trim())))].sort();
    t.check('ล็อกใหม่มี upstream :8001 และ :8002', lp, ['8001', '8002']);
  });
});

test('TC-NGX-1 · NGINX API key 401/401/200 · X-Request-Id · X-Upstream · ล็อก hw 9 ช่อง', async ({ page }, info) => {
  await runTc(page, info, 'TC-NGX-1 · NGINX API key 401/401/200 · X-Request-Id · X-Upstream · ล็อก hw 9 ช่อง', async (t) => {
    const mark = logMark();
    const fn = 'n10000_v700_g10700_m0.jpg';
    await t.live('ยิง /v1/chat/completions');
    t.check('ไม่มี Authorization → status', (await chat({ auth: null, filename: fn })).status, 401);
    t.check('Authorization: Bearer wrong → status', (await chat({ auth: 'Bearer wrong', filename: fn })).status, 401);
    const ok = await chat({ filename: fn });
    t.check('Authorization: Bearer <AI_API_KEY> → status', ok.status, 200);
    const rid = ok.headers['x-request-id'] ?? '';
    const up = ok.headers['x-upstream'] ?? '';
    t.check('X-Request-Id 32 hex', rid, '/^[0-9a-f]{32}$/', /^[0-9a-f]{32}$/.test(rid));
    t.check('X-Upstream ลงท้าย :8001/:8002', up, '/:800[12]$/', /:800[12]$/.test(up));
    await t.live('อ่านล็อกใหม่');
    const lines = (await waitLog(mark, (l) => l.some((x) => x.requestId === rid))).filter((l) => l.requestId === rid);
    t.check('ล็อกมีบรรทัดของ request id นั้น', lines.length, 1);
    const f = lines[0]?.fields ?? [];
    t.check('แยกด้วยอักขระ pipe ได้ 9 ช่อง', f.length, 9);
    t.check('ช่อง 3 = X-Upstream', f[2], up);
    t.check('ช่อง 6 = 200', f[5], '200');
    t.check('ช่องสุดท้าย = ป้ายเครื่อง', f[f.length - 1], STUDENT_TAG);
    t.check('ช่อง 2 msec เป็นเลขทศนิยม', f[1], '/^\\d+\\.\\d{3}$/', /^\d+\.\d{3}$/.test(f[1] ?? ''));
    t.check('ช่อง 7–8 = POST /v1/chat/completions', `${f[6]} ${f[7]}`, 'POST /v1/chat/completions');
    t.note(`บรรทัดล็อก: ${lines[0]?.line ?? '(ไม่พบ)'}`);
    await t.live('สรุป');
  });
});

test('TC-MOCK-3 · mock contract: models · JSON 7 ช่อง · logprobs gross → conf 90 · fail2 · poison', async ({ page }, info) => {
  await runTc(page, info, 'TC-MOCK-3 · mock contract: models · JSON 7 ช่อง · logprobs gross → conf 90 · fail2 · poison', async (t) => {
    await t.live('GET /v1/models');
    const m = await fetch(`${NGINX_URL}/v1/models`, { headers: { Authorization: `Bearer ${AI_API_KEY}` } });
    const mj = (await m.json().catch(() => ({}))) as { data?: { id: string }[] };
    const ids = (mj.data ?? []).map((d) => d.id);
    t.check('GET /v1/models status', m.status, 200);
    t.check('/v1/models มี base และ trained', ids, 'มี base, trained', ids.includes('base') && ids.includes('trained'));
    for (const model of ['trained', 'base']) {
      await t.live(`POST model=${model}`);
      const r = await chat({ model, filename: 'n10000_v700_g10700_m2.jpg' });
      t.check(`${model}: status`, r.status, 200);
      const content = r.json?.choices?.[0]?.message?.content ?? '';
      let obj: Record<string, unknown> = {};
      try {
        obj = JSON.parse(String(content).replace(/^```(?:json)?\s*|\s*```$/g, ''));
      } catch {
        obj = {};
      }
      t.check(`${model}: ช่อง JSON ตามลำดับ`, Object.keys(obj), ['invoice_no', 'invoice_date', 'seller', 'client', 'net', 'vat', 'gross']);
      t.check(`${model}: invoice_no · invoice_date = null`, [obj.invoice_no, obj.invoice_date], [null, null]);
      t.check(`${model}: seller · client = MOCK`, [obj.seller, obj.client], ['MOCK', 'MOCK']);
      t.check(`${model}: net · vat · gross`, [obj.net, obj.vat, obj.gross], ['$ 100,00', '$ 7,00', '$ 107,00']);
      const lp = grossLogprob(r.json?.choices?.[0]?.logprobs?.content ?? []);
      t.check(`${model}: conf_pct = ⌊exp(Σ logprob ของค่า gross) × 100⌋`, lp.conf, 90);
      const diff = lp.sum === null ? Infinity : Math.abs(lp.sum - Math.log(0.905));
      t.check(`${model}: Σ logprob ≈ ln 0.905 (±0.001)`, lp.sum, Math.log(0.905).toFixed(4), diff <= 0.001);
      t.note(`${model}: token ของ gross = ${JSON.stringify(lp.tokens)}`);
    }
    await t.live('fail2 / poison');
    const f2: number[] = [];
    for (const a of [1, 2, 3]) f2.push((await chat({ filename: 'n10000_v700_g10702_m0_fail2.jpg', attempt: a })).status);
    t.check('fail2 X-Attempt 1·2·3 → status', f2, [500, 500, 200]);
    t.check('poison X-Attempt 3 → status', (await chat({ filename: 'poison_x.jpg', attempt: 3 })).status, 500);
  });
});

test('TC-STREAM-1 · stream ผ่าน NGINX 4 พร้อมกัน × 3 รอบ (ตรวจสัญญาบางส่วน)', async ({ page }, info) => {
  await runTc(page, info, 'TC-STREAM-1 · stream ผ่าน NGINX 4 พร้อมกัน × 3 รอบ (ตรวจสัญญาบางส่วน)', async (t) => {
    const mark = logMark();
    type R = { status: number; ctype: string; rid: string; chunks: number; reads: number; done: boolean; usage: number | null; tFirst: number | null; tEnd: number; err?: string };
    // เวลาใช้ performance.now() (ละเอียดกว่า 1 ms) · t ทั้งหมดนับจากเริ่มส่งคำขอ
    const now = () => performance.now();
    const one = async (i: number): Promise<R> => {
      const t0 = now();
      try {
        const r = await fetch(`${NGINX_URL}/v1/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${AI_API_KEY}`, 'X-Item-Filename': `n10000_v700_g10700_m0_s${i}.jpg`, 'X-Attempt': '1' },
          body: JSON.stringify(chatBody('trained', { stream: true, stream_options: { include_usage: true } })),
        });
        const reader = r.body!.getReader();
        const dec = new TextDecoder();
        let buf = '';
        let chunks = 0;
        let tFirst: number | null = null;
        let done = false;
        let lastData: any = null;
        let reads = 0;
        for (;;) {
          const { value, done: d } = await reader.read();
          if (d) break;
          const before = chunks;
          buf += dec.decode(value, { stream: true });
          let k: number;
          while ((k = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, k).trim();
            buf = buf.slice(k + 1);
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') {
              done = true;
              continue;
            }
            let j: any = null;
            try {
              j = JSON.parse(data);
            } catch {
              continue;
            }
            lastData = j;
            const c = j?.choices?.[0]?.delta?.content;
            if (typeof c === 'string' && c.length > 0) {
              chunks++;
              if (tFirst === null) tFirst = now() - t0;
            }
          }
          if (chunks > before) reads++;
        }
        return { status: r.status, ctype: r.headers.get('content-type') ?? '', rid: r.headers.get('x-request-id') ?? '', chunks, reads, done, usage: lastData?.usage?.completion_tokens ?? null, tFirst, tEnd: now() - t0 };
      } catch (e) {
        return { status: 0, ctype: '', rid: '', chunks: 0, reads: 0, done: false, usage: null, tFirst: null, tEnd: now() - t0, err: (e as Error).message };
      }
    };
    const all: R[] = [];
    for (let round = 1; round <= 3; round++) {
      await t.live(`รอบ ${round}/3 · 4 คำขอพร้อมกัน`);
      all.push(...(await Promise.all([0, 1, 2, 3].map((i) => one(round * 10 + i)))));
    }
    t.check('ทุกคำขอ status 200 (12)', all.filter((r) => r.status === 200).length, 12);
    t.check('Content-Type: text/event-stream (12)', all.filter((r) => r.ctype.startsWith('text/event-stream')).length, 12);
    t.check('chunk เนื้อหา ≥ 2 ทุกคำขอ', all.map((r) => r.chunks), 'ทุกค่า ≥ 2', all.every((r) => r.chunks >= 2));
    t.check('จบด้วย data: [DONE] (12)', all.filter((r) => r.done).length, 12);
    t.check('chunk สุดท้ายก่อน [DONE] มี usage.completion_tokens ≥ 2', all.map((r) => r.usage), 'ทุกค่า ≥ 2', all.every((r) => (r.usage ?? 0) >= 2));
    const f1 = (v: number | null) => (v === null ? 'null' : v.toFixed(1));
    t.check('t_first < t_end (ทยอยส่ง ไม่ buffer)', all.map((r) => `${f1(r.tFirst)}<${f1(r.tEnd)}`), 'ทุกคำขอ', all.every((r) => r.tFirst !== null && r.tFirst < r.tEnd));
    t.info('เนื้อหามาถึงใน ≥ 2 ครั้งของการอ่าน socket (วินิจฉัย buffering)', all.map((r) => r.reads), 'ทุกค่า ≥ 2', all.every((r) => r.reads >= 2));
    t.check('t_first ≤ 3,000 ms', Math.max(...all.map((r) => r.tFirst ?? Infinity)), '≤ 3000', all.every((r) => (r.tFirst ?? Infinity) <= 3000));
    const lines = await waitLog(mark, (l) => all.every((r) => l.some((x) => x.requestId === r.rid)));
    t.check('X-Request-Id ทุกคำขอพบในล็อก', all.filter((r) => r.rid && lines.some((x) => x.requestId === r.rid)).length, 12);
    t.check('error 0/12 (< 1 %)', all.filter((r) => r.status !== 200 || r.err).length, 0);
    t.note(`t_first (ms): ${all.map((r) => f1(r.tFirst)).join(', ')} · t_end (ms): ${all.map((r) => f1(r.tEnd)).join(', ')} · reads: ${all.map((r) => r.reads).join(', ')}`);
    t.note('ตรวจสัญญา stream บางส่วนด้วย fetch 4 × 3 รอบ · ไม่ใช่ loadgen N = 4 นาน 20 วินาทีตาม TD-STREAM-1 (FR-20..23 ส่วนที่เหลือตรวจใน M/C)');
  });
});

test('TC-CFG-1 · prompt.json ร่วม (256 · 0 · image_size) · train-config/prompt.md จาก RESULTS_DIR · .gitignore มี .env', async ({ page }, info) => {
  await runTc(page, info, 'TC-CFG-1 · prompt.json ร่วม (256 · 0 · image_size) · train-config/prompt.md จาก RESULTS_DIR · .gitignore มี .env', async (t) => {
    await t.live('อ่าน ai/common/prompt.json');
    const pj = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'ai/common/prompt.json'), 'utf8'));
    t.check('prompt.json มีคีย์', Object.keys(pj).sort(), ['image_size', 'max_tokens', 'system', 'temperature', 'user']);
    t.check('max_tokens', pj.max_tokens, 256);
    t.check('temperature', pj.temperature, 0);
    t.check('image_size เป็นจำนวนเต็ม', pj.image_size, 'จำนวนเต็ม > 0', Number.isInteger(pj.image_size) && pj.image_size > 0);
    const gi = fs.readFileSync(path.join(APP_DIR, '.gitignore'), 'utf8').split('\n').map((l) => l.trim());
    t.check('.gitignore มี .env', gi.includes('.env'), true);
    // ไฟล์ผลจากเครื่อง GPU (ระยะ M) · ไม่มีไฟล์ = ไม่ผ่าน สถานะ "รอตรวจ-GPU" (ไม่ skip)
    await t.live(`อ่าน ${RESULTS_DIR}/train/`);
    const tc = path.join(RESULTS_DIR, 'train', 'train-config.json');
    if (!fs.existsSync(tc)) {
      t.check('รอตรวจ-GPU: results/train/train-config.json', `ไม่พบ ${tc}`, 'มีไฟล์ (ผลระยะ M)', false);
    } else {
      let c: Record<string, any> = {};
      try {
        c = JSON.parse(fs.readFileSync(tc, 'utf8'));
      } catch (e) {
        t.check('train-config.json เป็น JSON', (e as Error).message, 'JSON ถูกต้อง', false);
      }
      // รูปแบบตาม README-hw "รูปแบบของไฟล์ผล" ทุกช่อง (แทร็ก B: ไม่มี conf_threshold)
      t.check('train-config: tag', c.tag, STUDENT_TAG);
      t.check('train-config: base_model เป็นข้อความ', c.base_model, 'string ไม่ว่าง', typeof c.base_model === 'string' && c.base_model.length > 0);
      t.check('train-config: method', c.method, 'finetune|lora|qlora', ['finetune', 'lora', 'qlora'].includes(c.method));
      t.check('train-config: seed จำนวนเต็ม', c.seed, 'int', Number.isInteger(c.seed));
      t.check('train-config: epochs > 0', c.epochs, '> 0', typeof c.epochs === 'number' && c.epochs > 0);
      t.check('train-config: batch_size จำนวนเต็ม > 0', c.batch_size, 'int > 0', Number.isInteger(c.batch_size) && c.batch_size > 0);
      t.check('train-config: learning_rate > 0', c.learning_rate, '> 0', typeof c.learning_rate === 'number' && c.learning_rate > 0);
      t.check('train-config: gpus', c.gpus, '1|2', c.gpus === 1 || c.gpus === 2);
      t.check('train-config: selected_checkpoint', c.selected_checkpoint, 'มีค่า', c.selected_checkpoint !== undefined && c.selected_checkpoint !== null && c.selected_checkpoint !== '');
      if ('lora_rank' in c) t.check('train-config: lora_rank จำนวนเต็ม', c.lora_rank, 'int', Number.isInteger(c.lora_rank));
      t.check('train-config: image_size = prompt.json', c.image_size, pj.image_size);
    }
    const pm = path.join(RESULTS_DIR, 'train', 'prompt.md');
    if (!fs.existsSync(pm)) t.check('รอตรวจ-GPU: results/train/prompt.md', `ไม่พบ ${pm}`, 'มีไฟล์ (ผลระยะ M)', false);
    else t.check('prompt.md มี system prompt เดียวกับ prompt.json', fs.readFileSync(pm, 'utf8').includes(pj.system), true);
    t.note('ตรวจไฟล์ภายใน แยกจากชุด black-box (PR-9) · RESULTS_DIR = ' + RESULTS_DIR);
    await t.live('สรุป');
  });
});

test('TC-FO-1 · stop mock-ai-1 → ส่ง 20 ใบ → ไม่มี ERROR · :8002 down · :8001 up (V16)', async ({ page }, info) => {
  test.setTimeout(120_000);
  await runTc(page, info, 'TC-FO-1 · stop mock-ai-1 → ส่ง 20 ใบ → ไม่มี ERROR · :8002 down · :8001 up (V16)', async (t) => {
    await reset();
    t.mockStopped = ['mock-ai-1'];
    compose('stop mock-ai-1');
    t.note('COMPOSE stop mock-ai-1 · รอ 10 วินาที');
    await t.live('stop mock-ai-1 · รอ 10 วินาที');
    await page.waitForTimeout(10_000);
    t.markGif();
    const { rows } = await submitAndWait(t, 'staff1', many(OKf, 20));
    t.check('20 แถวได้สถานะสุดท้าย', rows.length, 20);
    t.check('ไม่มี ERROR', rows.filter((r) => r.status === 'ERROR').length, 0);
    t.check('ทั้งหมด OK', rows.filter((r) => r.status === 'OK').length, 20);
    const fo = rows.filter((r) => r.upstream.includes(','));
    t.check('แถวที่ NGINX ย้ายตัว: รูปแบบ "…:8002, …:8001"', fo.map((r) => r.upstream), 'ทุกแถว /:8002, .*:8001$/', fo.every((r) => /:8002,\s*\S+:8001$/.test(r.upstream)));
    t.note(`แถวที่ย้ายตัว ${fo.length} แถว`);
    const tel = await adminTelemetry(t);
    const ups = tel.upstreams as Record<string, string>[];
    t.check(':8002 data-state', ups.find((u) => port(u.upstream) === '8002')?.state ?? '(ไม่มีแถว)', 'down');
    t.check(':8001 data-state', ups.find((u) => port(u.upstream) === '8001')?.state ?? '(ไม่มีแถว)', 'up');
  });
});

test('TC-FO-2 · mock-ai-1 ฟื้น: 5 ใบช่วงล้ม OK · รอ ≥ 35 s · 30 ใบใหม่ → :8002 กลับ up', async ({ page }, info) => {
  test.setTimeout(150_000);
  await runTc(page, info, 'TC-FO-2 · mock-ai-1 ฟื้น: 5 ใบช่วงล้ม OK · รอ ≥ 35 s · 30 ใบใหม่ → :8002 กลับ up', async (t) => {
    await reset();
    const mark = logMark();
    t.mockStopped = ['mock-ai-1'];
    compose('stop mock-ai-1');
    await t.live('stop mock-ai-1 · รอ 10 วินาที');
    await page.waitForTimeout(10_000);
    const st = await api('staff1');
    const rv = await api('reviewer1');
    const r5 = await postBatch(st, many(OKf, 5, 'a'));
    t.check('FO-2a ส่ง 5 ใบ (ช่วงล้ม)', r5.status, 201);
    const first = await waitFinal(rv, 5);
    t.check('FO-2a 5 ใบแรกจบ OK ครบ', first.filter((i) => i.status === 'OK').length, 5);
    compose('start mock-ai-1');
    const ready = await nginxReady();
    t.check('start mock-ai-1 แล้ว NGINX ตอบ', ready, true);
    const fails = logSince(mark).filter((l) => l.upstream.includes(':8002,') || (port(l.upstream) === '8002' && l.status !== '200'));
    const lastFailMs = fails.length ? Math.max(...fails.map((l) => Number(l.msec) * 1000)) : Date.now();
    const waitMs = Math.max(0, lastFailMs + 35_000 - Date.now());
    t.note(`คำขอที่ล้มครั้งสุดท้าย ${new Date(lastFailMs).toISOString()} · รอเพิ่ม ${(waitMs / 1000).toFixed(1)} s (fail_timeout=30s)`);
    await t.live(`รอ ≥ 35 s หลังคำขอที่ล้มครั้งสุดท้าย (${(waitMs / 1000).toFixed(0)} s)`);
    await page.waitForTimeout(waitMs);
    t.markGif();
    await uiLogin(page, 'staff1');
    const ids: number[] = [];
    for (const pfx of ['b', 'c']) {
      await page.goto('/submit');
      await t.step(`FO-2b ส่ง 15 ใบ (${pfx})`);
      const r = await uiSubmit(page, many(OKf, 15, pfx));
      t.check(`FO-2b ส่ง 15 ใบ (${pfx})`, r.status, 201);
      ids.push(...(r.json?.items ?? []).map((i: { id: number }) => i.id));
    }
    await page.goto('/results');
    await t.step('P2 รอ 30 แถวใหม่');
    const rows = await waitRows(page, 30, byIds(ids));
    t.check('30 แถวใหม่ OK', rows.filter((r) => r.status === 'OK').length, 30);
    t.check('รวม 35 แถว', (await items(rv)).length, 35);
    const tel = await adminTelemetry(t);
    const u2 = (tel.upstreams as Record<string, string>[]).find((u) => port(u.upstream) === '8002');
    t.check(':8002 กลับเป็น up', u2?.state ?? '(ไม่มีแถว)', 'up');
    t.check(':8002 data-count > 0', Number(u2?.count ?? 0), '> 0', Number(u2?.count ?? 0) > 0);
  });
});
