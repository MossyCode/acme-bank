import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSample } from '../../src/sample.js';
import { totalCash, balance } from '../../src/ledger.js';
import { spendingByCategory, monthSummary, cashHistory, activity, filterRows } from '../../src/insights.js';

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
  const rent = filterRows(rows, { query: '2,350' });
  assert.ok(rent.length >= 3 && rent.every(r => r.description === 'Ridgeway Apartments'));
  assert.ok(filterRows(rows, { from: '2026-11-01', to: '2026-11-30' }).every(r => r.day.startsWith('2026-11')));
});
