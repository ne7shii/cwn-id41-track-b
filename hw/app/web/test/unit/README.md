# Unit tests · rules / answer / report (B04)

TEST-DATA §2 (R1–R4 · G7 · mock file names) · §2.1 (answer conversion) · §3.1 (report) · BUG_MODE.

## TypeScript (`web/lib/rules.ts` · `answer.ts` · `report.ts`)

Uses `node:test` + `tsx` (already in `web/package.json`). From `web/`:

```sh
npm ci
npx tsx --test test/unit/*.test.ts                # BUG_MODE unset = 0 → all pass
BUG_MODE=1 npx tsx --test test/unit/*.test.ts     # expectations switch to the BUG_MODE=1 values → all pass
```

- `rules.test.ts` also starts `print-statuses.ts` twice in child processes (`BUG_MODE=0` and `1`) and checks
  that `BUG_MODE=1` differs only on `g10701` · `g10699` · `g1000000_m0`, and `QUEUE_CAP` 200 → 201.
- `parity.test.ts` runs `ai/common/answer.py` + `rules.py` on ~5,000 shared inputs (answers, `"gross": ""` split at
  every byte, statuses, report rows) and requires identical output
  (skipped when `python3` or `../ai/common` is missing, e.g. inside the web container).
- `report.test.ts` rebuilds every TEST-DATA §3.1 row from its data column (files → mock reply → status · poison → ERROR ·
  reviewer overrides) and checks counts · `data-ok-rate` · `data-alert` · `data-total` and the TD-G11-1 CSV.
- `fixtures.ts` builds replies in the mock-ai format (DESIGN §7.3) so file name → reply → answer → status is tested end to end.

## Python (`ai/common/answer.py` · `rules.py`, no BUG_MODE)

`test_answer.py` (§2.1 · TD-ANS-1 · scoring) · `test_rules.py` (§2 · TD-R4-4/5 · G7) · `test_report.py` (§3.1 G9–G11:
the same rows rebuilt the same way, using the report helpers in `rules.py` that mirror `web/lib/report.ts`).

From the app root (standard library only):

```sh
python3 -m unittest discover -s ai/common -p 'test_*.py'
```
