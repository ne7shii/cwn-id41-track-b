// Shared test data for the B04 unit tests (TEST-DATA §2 · §2.1 · §3.1) and a local copy of the
// mock-ai answer format (DESIGN §7.3) so the whole path filename → reply → answer → status is covered.

export type Status = "OK" | "WARN" | "ALERT" | "INVALID";

/** TEST-DATA §2 rows that go through a file name (BUG flags = rows that must flip with BUG_MODE=1). */
export const TD2_FILES: { id: string; file: string; d: number | null; status: Status; bug?: Status }[] = [
  { id: "TD-R1-1", file: "n10000_v700_g10700_m0.jpg", d: 0, status: "OK" },
  { id: "TD-R1-2", file: "n10000_v700_g10701_m0.jpg", d: 1, status: "OK", bug: "ALERT" },
  { id: "TD-R1-3", file: "n10000_v700_g10702_m0.jpg", d: 2, status: "ALERT" },
  { id: "TD-R1-4", file: "n10000_v700_g10698_m0.jpg", d: 2, status: "ALERT" },
  { id: "TD-R1-5", file: "n10000_v700_g10699_m0.jpg", d: 1, status: "OK", bug: "ALERT" },
  { id: "TD-R2-1", file: "n934579_v65420_g999999_m0.jpg", d: 0, status: "OK" },
  { id: "TD-R2-2", file: "n934579_v65421_g1000000_m0.jpg", d: 0, status: "WARN", bug: "OK" },
  { id: "TD-R2-3", file: "n934579_v65422_g1000001_m0.jpg", d: 0, status: "WARN" },
  { id: "TD-R3-1", file: "n10000_v700_g10700_m0.jpg", d: 0, status: "OK" },
  { id: "TD-R3-2", file: "n10000_v700_g10700_m1.jpg", d: 0, status: "WARN" },
  { id: "TD-R3-3", file: "n10000_v700_g10700_m2.jpg", d: 0, status: "ALERT" },
  { id: "TD-R3-4", file: "n10000_v700_g10700_m3.jpg", d: 0, status: "ALERT" },
  { id: "TD-R3-5", file: "n10000_v700_g10700_m4.jpg", d: 0, status: "ALERT" },
  { id: "TD-R4-1", file: "n0_v0_g0_m0.jpg", d: null, status: "INVALID" },
  { id: "TD-R4-2", file: "n1_v0_g1_m0.jpg", d: 0, status: "OK" },
  { id: "TD-R4-3", file: "n2_v0_g2_m0.jpg", d: 0, status: "OK" },
  { id: "TD-PRI-1", file: "n934579_v65421_g1000000_m2.jpg", d: 0, status: "ALERT" },
  { id: "TD-PRI-2", file: "n10000_v700_g0_m2.jpg", d: null, status: "INVALID" },
  { id: "TD-PRI-3", file: "n934579_v65421_g1000000_m1.jpg", d: 0, status: "WARN" },
  { id: "TD-PRI-4", file: "n934579_v65421_g1000002_m0.jpg", d: 2, status: "ALERT" },
  { id: "TD-PRI-5", file: "n10000_v700_g10702_m1.jpg", d: 2, status: "ALERT" },
  { id: "TD-MOCK-1", file: "scan.jpg", d: 0, status: "OK" },
  { id: "TD-MOCK-2", file: "n10000_v700_g10702_m0_a.jpg", d: 2, status: "ALERT" },
  { id: "TD-MOCK-3", file: "n10000_v700_g10700_m1.png", d: 0, status: "WARN" },
];

/** TEST-DATA §2.1 amount rows. */
export const TD21_AMOUNTS: [unknown, number | null][] = [
  ["$ 192,81", 19281],
  ["$ 8 825,67", 882567],
  ["$ 10 000,00", 1000000],
  ["$ 9 999,99", 999999],
  ["$ 0,00", 0],
  ["$ 1,005", 101],
  ["abc", null],
  ["", null],
  [null, null],
];

// ---------- TEST-DATA §3.1 (G9 · G10 · G11) ----------
// Each row is the data column of the table: files sent by staff1 (U1) on one day, then reviewer overrides.
// A test turns every file into its final status (mock reply → answer → status · poison → ERROR after G5).

export const F_OK = "n10000_v700_g10700_m0.jpg"; // OK
export const F_WARN = "n10000_v700_g10700_m1.jpg"; // WARN (M 1)
export const F_ALERT = "n10000_v700_g10702_m0.jpg"; // ALERT (D 2)
export const F_INVALID = "n0_v0_g0_m0.jpg"; // INVALID (gross null)
export const F_POISON = "poison_n10000_v700_g10700_m0.jpg"; // HTTP 500 every attempt → ERROR

export type Send = readonly [file: string, count: number];
export type Override = readonly [from: string, to: Status];
export type Td31Row = {
  id: string;
  sends: readonly Send[];
  /** applied in order, each to the first row whose current status is `from` */
  overrides?: readonly Override[];
  /** OK · WARN · ALERT · INVALID · ERROR */
  counts: readonly [number, number, number, number, number];
  rate: string;
  alert: "red" | "none";
  total: number;
};

const G10_1: Send[] = [[F_OK, 107], [F_WARN, 27]];
const G10_2: Send[] = [[F_OK, 4], [F_ALERT, 1]];
export const G9_1: Send[] = [...G10_2, [F_INVALID, 3], [F_POISON, 2]];

export const TD31: Td31Row[] = [
  { id: "TD-G10-1", sends: G10_1, counts: [107, 27, 0, 0, 0], rate: "79.9", alert: "red", total: 134 },
  { id: "TD-G10-2", sends: G10_2, counts: [4, 0, 1, 0, 0], rate: "80.0", alert: "none", total: 5 },
  { id: "TD-G10-3", sends: [[F_OK, 109], [F_WARN, 27]], counts: [109, 27, 0, 0, 0], rate: "80.1", alert: "none", total: 136 },
  { id: "TD-G9-1", sends: G9_1, counts: [4, 0, 1, 3, 2], rate: "80.0", alert: "none", total: 10 },
  { id: "TD-G9-2", sends: [[F_INVALID, 2]], counts: [0, 0, 0, 2, 0], rate: "NA", alert: "none", total: 2 },
  { id: "TD-G9-3", sends: [[F_OK, 7], [F_WARN, 9]], counts: [7, 9, 0, 0, 0], rate: "43.8", alert: "red", total: 16 },
  { id: "TD-G9-4", sends: G10_2, overrides: [["ALERT", "WARN"]], counts: [4, 1, 0, 0, 0], rate: "80.0", alert: "none", total: 5 },
  { id: "TD-G9-5", sends: G10_1, overrides: [["WARN", "OK"]], counts: [108, 26, 0, 0, 0], rate: "80.6", alert: "none", total: 134 },
  { id: "TD-G9-6", sends: G10_2, overrides: [["OK", "ALERT"]], counts: [3, 0, 2, 0, 0], rate: "60.0", alert: "red", total: 5 },
];

/** TD-G11-1 (G9-1 data · U2 sent nothing) with <date> standing for the report day. */
export const TD_G11_1_CSV =
  "date,unit,total,ok,warn,alert,invalid,error,ok_rate\n" +
  "<date>,U1,10,4,0,1,3,2,80.0\n" +
  "<date>,U2,0,0,0,0,0,0,NA\n";

// ---------- mock-ai reply (DESIGN §7.3) ----------

const enc = new TextEncoder();
export const MOCK_GROSS_LOGPROB = Math.log(0.905);

/** cents → dataset text: 10700 → "$ 107,00" · 1000000 → "$ 10 000,00". */
export function dollars(c: number): string {
  const s = String(c).padStart(3, "0");
  const int = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `$ ${int},${s.slice(-2)}`;
}

export function mockValues(file: string) {
  const stem = file.replace(/\.[^.]*$/, "");
  const m = /^n(\d+)_v(\d+)_g(\d+)_m(\d)/.exec(stem) ?? ["", "10000", "700", "10700", "0"];
  return { net: Number(m[1]), vat: Number(m[2]), gross: Number(m[3]), m: Number(m[4]) };
}

type Tok = { token: string; logprob: number; bytes: number[]; top_logprobs: unknown[] };
const tok = (token: string, logprob: number): Tok => ({
  token,
  logprob,
  bytes: Array.from(enc.encode(token)),
  top_logprobs: [{ token, logprob, bytes: Array.from(enc.encode(token)) }],
});

/** Split a string into small tokens (≤ 3 chars) like a tokenizer would. */
function chunks(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += 3) out.push(s.slice(i, i + 3));
  return out;
}

/** Non-stream /v1/chat/completions body the mock returns for a file name. */
export function mockCompletion(file: string, fence = false) {
  const v = mockValues(file);
  const head = ["invoice_no", "invoice_date", "seller", "client"].map((k, i) => [k, i < v.m ? null : "MOCK"] as const);
  const grossVal = v.gross === 0 ? null : dollars(v.gross);
  const pre =
    "{" +
    head.map(([k, x]) => `"${k}": ${JSON.stringify(x)}`).join(", ") +
    `, "net": ${JSON.stringify(dollars(v.net))}, "vat": ${JSON.stringify(dollars(v.vat))}, "gross": `;
  const gross = grossVal === null ? "null" : JSON.stringify(grossVal);
  const post = "}";
  const open = fence ? "```json\n" : "";
  const close = fence ? "\n```" : "";
  const toks: Tok[] = [];
  for (const c of chunks(open + pre)) toks.push(tok(c, -0.01));
  // gross value: the quote marks are separate tokens, the value split into parts summing to ln(0.905)
  const inner = grossVal === null ? ["null"] : ['"', ...chunks(grossVal), '"'];
  const valueToks = grossVal === null ? inner : inner.slice(1, -1);
  const each = MOCK_GROSS_LOGPROB / valueToks.length;
  for (const c of inner) toks.push(tok(c, c === '"' && grossVal !== null ? -0.01 : each));
  for (const c of chunks(post + close)) toks.push(tok(c, -0.01));
  const content = open + pre + gross + post + close;
  return {
    id: "chatcmpl-test",
    model: "trained",
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content }, logprobs: { content: toks } }],
    usage: { prompt_tokens: 1012, completion_tokens: toks.length, total_tokens: 1012 + toks.length },
  };
}

/** Body with a custom content string and one token per character group. */
export function completionOf(content: string, logprob = -0.01) {
  return {
    choices: [{ message: { role: "assistant", content }, logprobs: { content: chunks(content).map((c) => tok(c, logprob)) } }],
    usage: { completion_tokens: Math.ceil(content.length / 3) },
  };
}
