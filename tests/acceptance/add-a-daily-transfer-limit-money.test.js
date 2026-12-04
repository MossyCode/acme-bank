// Acceptance tests: daily transfer limit of $5,000 per account per calendar day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as ledger from '../../src/ledger.js';
import { addDays } from '../../src/dates.js';

const { transfer, payBill, cancelScheduled, runScheduled } = ledger;
const TODAY = '2026-12-04';
const TOMORROW = addDays(TODAY, 1);

function bank() {
  return {
    accounts: [
      { id: 'chk', kind: 'checking', name: 'Checking', last4: '1111', openingCents: 5000000 },
      { id: 'sav', kind: 'savings', name: 'Savings', last4: '2222', openingCents: 5000000 },
      { id: 'crd', kind: 'credit', name: 'Card', last4: '3333', openingCents: -900000, creditLimitCents: 1200000 },
    ],
    payees: [{ id: 'p1', name: 'Landlord', category: 'Housing', last4: '1204' }],
    transactions: [],
    scheduled: [],
    seq: 1000,
  };
}

function move(state, fromId, toId, dollars, day = TODAY) {
  return transfer(state, { fromId, toId, amountCents: Math.round(dollars * 100), day, memo: '' }, TODAY);
}

function ok(r) {
  assert.equal(r.ok, true, `expected transfer to be accepted, got ${JSON.stringify(r.errors)}`);
  return r.state;
}

function refusedForLimit(r) {
  assert.equal(r.ok, false, 'expected transfer to be refused');
  assert.match(r.errors.amountCents || '', /daily.*limit|limit.*day/i);
}

test('ledger exposes the $5,000 limit and the amount left', () => {
  assert.equal(ledger.DAILY_TRANSFER_LIMIT_CENTS, 500000);
  assert.equal(typeof ledger.transferLimitLeft, 'function');
  assert.equal(ledger.transferLimitLeft(bank(), 'chk', TODAY), 500000);
});

test('transfers made today use up the limit; exactly $5,000 is allowed, a cent more is not', () => {
  let s = ok(move(bank(), 'chk', 'sav', 3000));
  assert.equal(ledger.transferLimitLeft(s, 'chk', TODAY), 200000);
  refusedForLimit(move(s, 'chk', 'sav', 2000.01));
  s = ok(move(s, 'chk', 'sav', 2000));
  assert.equal(ledger.transferLimitLeft(s, 'chk', TODAY), 0);
  refusedForLimit(move(s, 'chk', 'sav', 0.01));
});

test('a single transfer over $5,000 is refused even with money available', () => {
  refusedForLimit(move(bank(), 'chk', 'sav', 5000.01));
});

test('transfers scheduled for a day count toward that day', () => {
  let s = ok(move(bank(), 'chk', 'sav', 4000, TOMORROW));
  assert.equal(ledger.transferLimitLeft(s, 'chk', TOMORROW), 100000);
  assert.equal(ledger.transferLimitLeft(s, 'chk', TODAY), 500000);
  refusedForLimit(move(s, 'chk', 'sav', 1500, TOMORROW));
  ok(move(s, 'chk', 'sav', 5000, TODAY));
  ok(move(s, 'chk', 'sav', 1000, TOMORROW));
});

test('a scheduled transfer for today plus posted ones today are counted together', () => {
  const s = bank();
  s.scheduled = [{ id: 's1', kind: 'transfer', fromId: 'chk', toId: 'sav', amountCents: 300000, day: TODAY, memo: '', confirmation: 'AB000001' }];
  s.transactions = [{ id: 'x1', accountId: 'chk', day: TODAY, status: 'posted', kind: 'transfer', category: 'Transfer', description: 'Transfer to Savings', memo: '', amountCents: -150000 },
    { id: 'x2', accountId: 'sav', day: TODAY, status: 'posted', kind: 'transfer', category: 'Transfer', description: 'Transfer from Checking', memo: '', amountCents: 150000 }];
  assert.equal(ledger.transferLimitLeft(s, 'chk', TODAY), 50000);
  refusedForLimit(move(s, 'chk', 'sav', 600));
  ok(move(s, 'chk', 'sav', 500));
});

test('cancelling a scheduled transfer frees that day\'s limit', () => {
  const r = move(bank(), 'chk', 'sav', 5000, TOMORROW);
  let s = ok(r);
  refusedForLimit(move(s, 'chk', 'sav', 1, TOMORROW));
  s = cancelScheduled(s, s.scheduled[0].id);
  ok(move(s, 'chk', 'sav', 5000, TOMORROW));
});

test('each account has its own limit and money coming in does not count', () => {
  let s = ok(move(bank(), 'chk', 'sav', 5000));
  assert.equal(ledger.transferLimitLeft(s, 'sav', TODAY), 500000);
  s = ok(move(s, 'sav', 'chk', 5000));
  assert.equal(ledger.transferLimitLeft(s, 'chk', TODAY), 0);
  refusedForLimit(move(s, 'chk', 'sav', 1));
});

test('card payments made through Move money count as transfers', () => {
  const s = ok(move(bank(), 'chk', 'crd', 4500));
  assert.equal(ledger.transferLimitLeft(s, 'chk', TODAY), 50000);
  refusedForLimit(move(s, 'chk', 'sav', 600));
});

test('bill payments are not counted and not limited', () => {
  const r = payBill(bank(), { fromId: 'chk', payeeId: 'p1', amountCents: 800000, day: TODAY, memo: '' }, TODAY);
  assert.equal(r.ok, true);
  assert.equal(ledger.transferLimitLeft(r.state, 'chk', TODAY), 500000);
  ok(move(r.state, 'chk', 'sav', 5000));
});

test('existing messages keep precedence over the limit', () => {
  const s = bank();
  s.accounts[0].openingCents = 100000; // $1,000 in checking
  const r = move(s, 'chk', 'sav', 6000);
  assert.equal(r.ok, false);
  assert.match(r.errors.amountCents, /available balance/);
});

test('a scheduled transfer accepted within the limit still posts on its day', () => {
  const s = ok(move(bank(), 'chk', 'sav', 5000, TOMORROW));
  const next = runScheduled(s, TOMORROW);
  assert.equal(next.scheduled.length, 0);
  assert.equal(ledger.transferLimitLeft(next, 'chk', TOMORROW), 0);
});

// The figure on screen, through the browser harness used in tests/ui/app.test.js.
test('the Move money form shows how much of today\'s limit is left', async () => {
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright');
  const { serve } = await import('../../tools/serve.mjs');
  const { server, url: base } = await serve(0);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
    await page.goto(base + '#transfer');
    await page.waitForSelector('#main h1');
    const money = s => Number(s.match(/\$([\d,]+\.\d{2})/)[1].replace(/,/g, ''));
    const shown = page.locator('[data-testid=daily-limit-left]');
    assert.equal(await shown.count(), 1, 'Move money form should show the daily limit left');
    const before = money(await shown.textContent());
    assert.match(await shown.textContent(), /left/i);
    assert.ok(before >= 250 && before <= 5000);
    await page.selectOption('#t-from', 'chk');
    await page.selectOption('#t-to', 'sav');
    await page.fill('#t-amount', '250');
    await page.click('button[type=submit]');
    await page.click('[data-action=transfer-confirm]');
    await page.click('[data-action=transfer-again]');
    await page.waitForSelector('[data-testid=daily-limit-left]');
    assert.equal(money(await shown.textContent()), before - 250);
  } finally {
    await browser.close();
    server.close();
  }
});
