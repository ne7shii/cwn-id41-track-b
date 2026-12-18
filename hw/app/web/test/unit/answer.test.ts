// Unit tests of web/lib/answer.ts (DESIGN §5.4 · TEST-DATA §2.1 · TD-ANS-1).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BadJson,
  answerFromRaw,
  confPct,
  diffCents,
  grossLogprobs,
  missingCount,
  parseCompletion,
  parseFields,
  stripFence,
  textField,
  toCents,
} from "../../lib/answer";
import { TD21_AMOUNTS, completionOf, dollars, mockCompletion } from "./fixtures";

const FULL = (o: Record<string, unknown>) =>
  JSON.stringify({ invoice_no: "1", invoice_date: "2", seller: "s", client: "c", net: "$ 1,00", vat: "$ 0,00", gross: "$ 1,00", ...o });

test("§2.1 amount text → cents", () => {
  for (const [input, cents] of TD21_AMOUNTS) assert.equal(toCents(input), cents, JSON.stringify(input));
});

test("§2.1 cents are computed with strings, not floats", () => {
  assert.equal(toCents("$ 1,005"), 101); // float: Math.round(1.005 * 100) = 100
  assert.equal(toCents("$ 1,004"), 100);
  assert.equal(toCents("$ 1,0049999"), 100);
  assert.equal(toCents("$ 0,995"), 100);
  assert.equal(toCents("$ 99,999"), 10000);
  assert.equal(toCents("$ 8 825,6"), 882560);
  assert.equal(toCents("$ 107"), 10700);
  assert.equal(toCents("$ 1 234,50"), 123450); // non-breaking spaces are whitespace too
  assert.equal(toCents("$ 0,29"), 29); // 0.29 * 100 = 28.999… as float
  assert.equal(toCents("$ 1 234 567 890 123,45"), 123456789012345);
  assert.equal(toCents("90071992547409,91"), 9007199254740991);
  assert.equal(toCents("90071992547409,92"), null); // beyond Number.MAX_SAFE_INTEGER
});

test("§2.1 negative and malformed amounts", () => {
  assert.equal(toCents("$ -5,00"), -500); // TD-R4-5
  assert.equal(toCents("-1,005"), -101);
  assert.ok(Object.is(toCents("-0,00"), 0), "no negative zero");
  for (const bad of ["1,2,3", "$", "-", ",5", "5,", "1e3", "12a", "NaN", "Infinity", "+5,00", "١٢٣", "1.234,56"]) {
    assert.equal(toCents(bad), null, bad);
  }
  assert.equal(toCents(true), null);
  assert.equal(toCents({}), null);
  assert.equal(toCents(["1"]), null);
  assert.equal(toCents(107), 10700); // a bare JSON number is read through String()
  assert.equal(toCents(107.5), 10750);
});

test("§2.1 header text: trim · empty/blank/null → null", () => {
  assert.equal(textField("   "), null);
  assert.equal(textField(""), null);
  assert.equal(textField(null), null);
  assert.equal(textField("  40378170 "), "40378170");
  assert.equal(textField(40378170), "40378170");
  assert.equal(textField(false), "false");
  const f = parseFields(FULL({ invoice_no: "   " }));
  assert.equal(f.invoice_no, null);
  assert.equal(missingCount(f), 1); // M + 1
});

test("§2.1 not JSON / missing key / not an object → BadJson", () => {
  const bad = [
    "not json",
    "",
    "{",
    "[1,2]",
    "null",
    '"text"',
    JSON.stringify({ invoice_no: "1", invoice_date: "2", seller: "s", client: "c", net: "1", vat: "1" }), // no gross
    FULL({}).replace('"gross"', '"Gross"'),
    "{'invoice_no': 1}",
  ];
  for (const t of bad) assert.throws(() => parseFields(t), BadJson, t);
  assert.throws(() => parseCompletion({ choices: [] }), BadJson);
  assert.throws(() => parseCompletion(null), BadJson);
  try {
    parseCompletion(completionOf("Sorry, I cannot read this invoice."));
    assert.fail("expected BadJson");
  } catch (e) {
    assert.ok(e instanceof BadJson);
    assert.equal(e.raw?.text, "Sorry, I cannot read this invoice.");
  }
});

test("§2.1 JSON wrapped in a ```json fence", () => {
  const body = FULL({ gross: "$ 8 825,67" });
  for (const t of ["```json\n" + body + "\n```", "```\n" + body + "\n```", "  ```json " + body + "```  ", "```json\n" + body]) {
    assert.equal(stripFence(t), body);
    assert.equal(parseFields(t).gross_c, 882567);
  }
  assert.equal(stripFence("  " + body + "\n"), body);
});

test("M and D", () => {
  const f = parseFields(
    JSON.stringify({ invoice_no: null, invoice_date: " ", seller: "x", client: "", net: "$ 100,00", vat: "$ 7,00", gross: "$ 107,02" }),
  );
  assert.equal(missingCount(f), 3);
  assert.equal(diffCents(f), 2);
  assert.equal(diffCents({ net_c: 10000, vat_c: 700, gross_c: 10698 }), 2);
  assert.equal(diffCents({ net_c: null, vat_c: 700, gross_c: 10698 }), null);
  assert.equal(diffCents({ net_c: 1, vat_c: 0, gross_c: null }), null);
});

test("TD-ANS-1: raw.logprobs are the tokens of the gross value · conf_pct = 90", () => {
  const p = parseCompletion(mockCompletion("n10000_v700_g10700_m0.jpg"));
  assert.equal(p.raw.logprobs.map((t) => t.token).join(""), "$ 107,00");
  assert.equal(p.answer.conf_pct, 90);
  assert.deepEqual(p.answer, {
    invoice_no: "MOCK", invoice_date: "MOCK", seller: "MOCK", client: "MOCK",
    net_c: 10000, vat_c: 700, gross_c: 10700, conf_pct: 90,
  });
  assert.equal(p.m, 0);
  assert.equal(p.d, 0);
  assert.equal(p.raw.completion_tokens, mockCompletion("n10000_v700_g10700_m0.jpg").usage.completion_tokens);
  assert.deepEqual(Object.keys(p.raw), ["text", "logprobs", "completion_tokens"]);
  // answer is recomputable from raw alone (K9)
  assert.deepEqual(answerFromRaw(p.raw), p.answer);
  // fenced reply: same tokens and confidence
  const f = parseCompletion(mockCompletion("n10000_v700_g10700_m0.jpg", true));
  assert.equal(f.raw.logprobs.map((t) => t.token).join(""), "$ 107,00");
  assert.equal(f.answer.conf_pct, 90);
  // gross null → the tokens of the word null
  const n = parseCompletion(mockCompletion("n10000_v700_g0_m2.jpg"));
  assert.equal(n.raw.logprobs.map((t) => t.token).join(""), "null");
  assert.equal(n.answer.gross_c, null);
  assert.equal(n.answer.conf_pct, 90);
});

test("gross token selection works on bytes (multi-byte text, merged tokens, numbers)", () => {
  const enc = new TextEncoder();
  const T = (token: string, logprob: number) => ({ token, logprob, bytes: Array.from(enc.encode(token)) });
  // Thai seller before gross shifts byte offsets vs. UTF-16 offsets
  const content = [
    T('{"seller": "บริษัท', -0.5), T(' จำกัด", ', -0.5), T('"gross', -0.5), T('": "', -0.5),
    T("$ 1", Math.log(0.5)), T("0,00", Math.log(0.5)), T('"}', -0.5),
  ];
  assert.deepEqual(grossLogprobs(content), [{ token: "$ 1", logprob: Math.log(0.5) }, { token: "0,00", logprob: Math.log(0.5) }]);
  // a token straddling the opening quote and the value is included
  const merged = [T('{"gross":', -1), T(' "$', -0.1), T(" 5,00", -0.2), T('"', -3), T("}", -4)];
  assert.deepEqual(grossLogprobs(merged).map((t) => t.token), [' "$', " 5,00"]);
  // bare number value
  const num = [T('{"gross": ', -1), T("107", -0.25), T(".5", -0.25), T("}", -1)];
  assert.deepEqual(grossLogprobs(num).map((t) => t.token), ["107", ".5"]);
  // escaped "gross" inside another string is skipped
  const esc = [T('{"seller": "x \\"gross\\": y", "gross": "', -1), T("$ 2,00", -0.1), T('"}', -1)];
  assert.deepEqual(grossLogprobs(esc).map((t) => t.token), ["$ 2,00"]);
  // tokens without bytes fall back to the UTF-8 of the token text
  assert.deepEqual(grossLogprobs([{ token: '{"gross": "' }, { token: "$ 3,00", logprob: -0.1 }, { token: '"}' }]), [
    { token: "$ 3,00", logprob: -0.1 },
  ]);
  // no gross key / no logprobs → []
  assert.deepEqual(grossLogprobs([T('{"net": "$ 1,00"}', -1)]), []);
  assert.deepEqual(grossLogprobs(undefined), []);
  assert.deepEqual(grossLogprobs([]), []);
});

test('empty gross "" → no gross tokens → conf_pct 0 (also when both quotes are one token)', () => {
  const enc = new TextEncoder();
  const T = (token: string, logprob: number) => ({ token, logprob, bytes: Array.from(enc.encode(token)) });
  const content = FULL({ gross: "" });
  const head = content.slice(0, content.indexOf('"gross":') + '"gross":'.length);
  const lp = Math.log(0.905);
  const variants = [
    [T(head, -0.01), T('""', lp), T("}", -0.01)], // quotes merged into one token
    [T(head, -0.01), T('""}', lp)], // quotes + closing brace
    [T(head.slice(0, -3), -0.01), T('s":""}', lp)], // key end, colon and quotes in one token
    [T(head, -0.01), T('"', lp), T('"', lp), T("}", -0.01)], // separate quotes
  ];
  for (const toks of variants) {
    assert.equal(toks.map((t) => t.token).join(""), content);
    const p = parseCompletion({ choices: [{ message: { content }, logprobs: { content: toks } }], usage: { completion_tokens: toks.length } });
    assert.deepEqual(p.raw.logprobs, [], JSON.stringify(toks.map((t) => t.token)));
    assert.equal(p.answer.conf_pct, 0);
    assert.equal(p.answer.gross_c, null);
  }
  // reply cut right after the opening quote → empty value too
  assert.deepEqual(grossLogprobs([T('{"gross": "', lp)]), []);
  // a one-character value is still found
  assert.deepEqual(grossLogprobs([T('{"gross": ', -1), T('"5"', lp), T("}", -1)]).map((t) => t.token), ['"5"']);
});

test("conf_pct = floor(exp(Σ logprob) × 100) · 0–100 · none → 0", () => {
  assert.equal(confPct([]), 0);
  assert.equal(confPct(null), 0);
  assert.equal(confPct([{ token: "a", logprob: 0 }]), 100);
  assert.equal(confPct([{ token: "a", logprob: Math.log(0.905) }]), 90);
  assert.equal(confPct([{ token: "a", logprob: Math.log(0.5) }, { token: "b", logprob: Math.log(0.5) }]), 25);
  assert.equal(confPct([{ token: "a", logprob: Math.log(0.0099) }]), 0);
  assert.equal(confPct([{ token: "a", logprob: -9999 }]), 0);
  assert.equal(confPct([{ token: "a", logprob: 5 }]), 100);
  assert.equal(confPct([{ token: "a", logprob: -0.0001 }]), 99);
});

test("mock replies for every TEST-DATA §2 amount round-trip to the same cents", () => {
  for (const c of [0, 1, 2, 29, 700, 10698, 10700, 10702, 65420, 999999, 1000000, 1000001, 1000002, 882567]) {
    assert.equal(toCents(dollars(c)), c, dollars(c));
  }
});
