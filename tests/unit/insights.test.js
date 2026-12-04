import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSample } from '../../src/sample.js';
import { formatMoney } from '../../src/money.js';
import { totalCash, balance } from '../../src/ledger.js';
import { spendingByCategory, monthSummary, cashHistory, cashPointAt, activity, filterRows } from '../../src/insights.js';

const today = '2026-12-03';
const s = makeSample(today);

test('spending leaves out income and moves between your own accounts', () => {
  const rows = spendingByCategory(s, '2026-11');
  assert.ok(rows.length > 4);
  assert.ok(rows.every(r => r.cents > 0));
  assert.ok(!rows.some(r => r.category === 'Transfer' || r.category === 'Income'));
  assert.equal(rows[0].category, 'Housing');
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].cents >= rows[i].cents);
});

test('month summary nets income against spending', () => {
  const m = monthSummary(s, '2026-11');
  assert.ok(m.inCents > 600000);
  assert.equal(m.netCents, m.inCents - m.outCents);
});

test('cash history ends at today\'s total cash', () => {
  const h = cashHistory(s, today, 90);
  assert.equal(h.length, 90);
  assert.equal(h.at(-1).day, today);
  assert.equal(h.at(-1).cents, totalCash(s));
});

test('activity shows newest first with a running balance that ends at the posted balance', () => {
  const rows = activity(s, 'chk');
  const firstPosted = rows.find(r => r.status === 'posted');
  assert.equal(firstPosted.runningCents, balance(s, 'chk'));
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].day >= rows[i].day);
  const card = activity(s, 'crd');
  assert.equal(card[0].status, 'pending');
  assert.equal(card[0].runningCents, null);
});

test('search matches words, categories and exact amounts', () => {
  const rows = activity(s);
  assert.ok(filterRows(rows, { query: 'coffee' }).every(r => /coffee/i.test(r.description)));
  assert.ok(filterRows(rows, { category: 'Utilities' }).length >= 6);
  const mortgage = filterRows(rows, { query: formatMoney(s.loans[0].monthlyPaymentCents).slice(1) });
  assert.ok(mortgage.length >= 3 && mortgage.every(r => r.description.startsWith('Home Mortgage')));
  assert.ok(filterRows(rows, { from: '2026-11-01', to: '2026-11-30' }).every(r => r.day.startsWith('2026-11')));
});

test('cashPointAt maps the chart edges to the first day and today', () => {
  const series = cashHistory(s, today, 90);
  assert.deepEqual(cashPointAt(series, 0), { index: 0, ...series[0] });
  assert.deepEqual(cashPointAt(series, 1), { index: 89, ...series[89] });
  assert.equal(cashPointAt(series, 1).day, today);
});

test('cashPointAt rounds to the nearest whole day', () => {
  const series = cashHistory(s, today, 90);
  assert.equal(cashPointAt(series, 0.5).index, 45); // 44.5 rounds up
  assert.equal(cashPointAt(series, 0.25).index, 22); // 22.25
  assert.equal(cashPointAt(series, 0.8).index, 71); // 71.2
  assert.ok(Number.isInteger(cashPointAt(series, 0.3333).cents));
});

test('cashPointAt clamps out-of-range fractions and handles an empty series', () => {
  const series = cashHistory(s, today, 90);
  assert.equal(cashPointAt(series, -0.4).index, 0);
  assert.equal(cashPointAt(series, 1.7).index, 89);
  assert.equal(cashPointAt(series, NaN).index, 0);
  assert.equal(cashPointAt([], 0.5), null);
  assert.equal(cashPointAt([{ day: today, cents: 5 }], 0.9).index, 0);
});
