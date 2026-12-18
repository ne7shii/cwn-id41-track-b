import fs from 'node:fs';
import path from 'node:path';
import { NGINX_URL, AI_API_KEY, FIX_DIR, APP_DIR } from './env';

let prompt: { system: string; user: string } | null = null;
function promptJson() {
  if (!prompt) {
    try {
      prompt = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'ai/common/prompt.json'), 'utf8'));
    } catch {
      prompt = { system: 'You are an invoice extraction assistant.', user: 'Read this invoice and return one JSON object.' };
    }
  }
  return prompt!;
}

/** body ตาม DESIGN §5.2 */
export function chatBody(model = 'trained', extra: Record<string, unknown> = {}) {
  const img = fs.readFileSync(path.join(FIX_DIR, 'base.jpg')).toString('base64');
  const p = promptJson();
  return {
    model,
    messages: [
      { role: 'system', content: p.system },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${img}` } },
          { type: 'text', text: p.user },
        ],
      },
    ],
    temperature: 0,
    max_tokens: 256,
    logprobs: true,
    top_logprobs: 1,
    stream: false,
    ...extra,
  };
}

export async function chat(opts: { auth?: string | null; filename?: string; attempt?: number; model?: string; extra?: Record<string, unknown> }) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.auth !== null) headers.Authorization = opts.auth ?? `Bearer ${AI_API_KEY}`;
  if (opts.filename) headers['X-Item-Filename'] = opts.filename;
  headers['X-Attempt'] = String(opts.attempt ?? 1);
  const r = await fetch(`${NGINX_URL}/v1/chat/completions`, { method: 'POST', headers, body: JSON.stringify(chatBody(opts.model, opts.extra)) });
  const text = await r.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: r.status, headers: Object.fromEntries(r.headers.entries()), json, text };
}

/** DESIGN §5.4 ข้อ 5–6: token ที่ช่วงไบต์ทับค่าของ gross → Σ logprob → conf_pct */
export function grossLogprob(content: { token: string; logprob: number; bytes?: number[] }[]) {
  const parts = content.map((c) => Buffer.from(c.bytes ?? [...Buffer.from(c.token, 'utf8')]));
  const text = Buffer.concat(parts);
  const s = text.toString('utf8');
  const m = s.match(/"gross"\s*:\s*(null|"((?:[^"\\]|\\.)*)")/);
  if (!m || m.index === undefined) return { sum: null as number | null, conf: 0, tokens: [] as string[] };
  const valStartChar = m[1] === 'null' ? s.indexOf('null', m.index + 7) : s.indexOf('"', m.index + 7) + 1;
  const valLenChar = m[1] === 'null' ? 4 : (m[2] ?? '').length;
  const startB = Buffer.byteLength(s.slice(0, valStartChar));
  const endB = startB + Buffer.byteLength(s.slice(valStartChar, valStartChar + valLenChar));
  let pos = 0;
  let sum = 0;
  const toks: string[] = [];
  parts.forEach((b, i) => {
    const a = pos;
    const z = pos + b.length;
    if (a < endB && z > startB) {
      sum += content[i].logprob;
      toks.push(content[i].token);
    }
    pos = z;
  });
  return { sum: toks.length ? sum : null, conf: toks.length ? Math.floor(Math.exp(sum) * 100) : 0, tokens: toks };
}
