import test from 'node:test';
import assert from 'node:assert/strict';
import {
  transfer, payBill, cancelScheduled, runScheduled, transferLimitLeft, DAILY_TRANSFER_LIMIT_CENTS,
} from '../../src/ledger.js';
import { addDays } from '../../src/dates.js';

const today = '2026-12-03';

function bank() {
  return {
    accounts: [
      { id: 'chk', kind: 'checking', name: 'Checking', last4: '1111', openingCents: 5000000 },
      { id: 'sav', kind: 'savings', name: 'Savings', last4: '2222', openingCents: 5000000 },
    ],
    payees: [{ id: 'p1', name: 'Landlord', category: 'Housing', last4: '1204' }],
    transactions: [], scheduled: [], seq: 1000,
  };
}
const mv = (s, fromId, toId, cents, day = today) => transfer(s, { fromId, toId, amountCents: cents, day, memo: '' }, today);

test('daily limit is $5,000 and starts full', () => {
  assert.equal(DAILY_TRANSFER_LIMIT_CENTS, 500000);
  assert.equal(transferLimitLeft(bank(), 'chk', today), 500000);
});

test('exactly reaching $5,000 is allowed, one cent more is refused with the message', () => {
  let r = mv(bank(), 'chk', 'sav', 380000);
  assert.equal(r.ok, true);
  assert.equal(transferLimitLeft(r.state, 'chk', today), 120000);
  const bad = mv(r.state, 'chk', 'sav', 120001);
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.amountCents, 'That is more than the $5,000.00 daily transfer limit. $1,200.00 is left for this day.');
  r = mv(r.state, 'chk', 'sav', 120000);
  assert.equal(r.ok, true);
  assert.equal(transferLimitLeft(r.state, 'chk', today), 0);
});

test('scheduled transfers count on their own day only, per account', () => {
  const later = addDays(today, 3);
  const r = mv(bank(), 'chk', 'sav', 450000, later);
  assert.equal(r.ok, true);
  assert.equal(transferLimitLeft(r.state, 'chk', later), 50000);
  assert.equal(transferLimitLeft(r.state, 'chk', today), 500000);
  assert.equal(transferLimitLeft(r.state, 'sav', later), 500000);
  assert.equal(mv(r.state, 'chk', 'sav', 50001, later).ok, false);
  assert.equal(mv(r.state, 'sav', 'chk', 500000, later).ok, true);
});

test('cancelling a scheduled transfer frees the day', () => {
  const later = addDays(today, 1);
  let s = mv(bank(), 'chk', 'sav', 500000, later).state;
  assert.equal(transferLimitLeft(s, 'chk', later), 0);
  s = cancelScheduled(s, s.scheduled[0].id);
  assert.equal(transferLimitLeft(s, 'chk', later), 500000);
});

test('bill payments and money coming in do not count', () => {
  const r = payBill(bank(), { fromId: 'chk', payeeId: 'p1', amountCents: 900000, day: today, memo: '' }, today);
  assert.equal(r.ok, true);
  const s = mv(r.state, 'sav', 'chk', 500000).state;
  assert.equal(transferLimitLeft(s, 'chk', today), 500000);
});

test('never below zero, and the balance message keeps precedence', () => {
  const s = bank();
  s.transactions.push({ id: 'x', accountId: 'chk', day: today, status: 'posted', kind: 'transfer', amountCents: -700000 });
  assert.equal(transferLimitLeft(s, 'chk', today), 0);
  s.accounts[0].openingCents = 100000;
  s.transactions = [];
  assert.match(mv(s, 'chk', 'sav', 600000).errors.amountCents, /available balance/);
});

test('runScheduled posts an accepted transfer without counting it against itself', () => {
  const later = addDays(today, 1);
  const s = mv(bank(), 'chk', 'sav', 500000, later).state;
  const next = runScheduled(s, later);
  assert.equal(next.scheduled.length, 0);
  assert.equal(transferLimitLeft(next, 'chk', later), 0);
});
