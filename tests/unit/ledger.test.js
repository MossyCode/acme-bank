import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSample } from '../../src/sample.js';
import {
  balance, available, totalCash, totalOwed, transfer, payBill, runScheduled, cancelScheduled,
  upcoming, addPayee, validateTransfer,
} from '../../src/ledger.js';
import { addDays } from '../../src/dates.js';

const today = '2026-12-03';
const fresh = () => makeSample(today);

test('sample customer opens with the intended balances', () => {
  const s = fresh();
  assert.equal(balance(s, 'chk'), 624031);
  assert.equal(balance(s, 'sav'), 1852466);
  assert.equal(balance(s, 'crd'), -138042);
  assert.equal(totalCash(s), 624031 + 1852466);
  assert.equal(totalOwed(s), 138042);
});

test('pending card charges reduce available credit, not the posted balance', () => {
  const s = fresh();
  const pending = s.transactions.filter(t => t.accountId === 'crd' && t.status === 'pending').reduce((a, t) => a + t.amountCents, 0);
  assert.ok(pending < 0);
  assert.equal(available(s, 'crd'), 1200000 - 138042 + pending);
});

test('a transfer today moves money between both accounts at once', () => {
  const s = fresh();
  const r = transfer(s, { fromId: 'chk', toId: 'sav', amountCents: 5000, day: today, memo: ' Trip ' }, today);
  assert.ok(r.ok);
  assert.equal(r.scheduled, false);
  assert.match(r.confirmation, /^AB\d{6}$/);
  assert.equal(balance(r.state, 'chk'), 624031 - 5000);
  assert.equal(balance(r.state, 'sav'), 1852466 + 5000);
  const legs = r.state.transactions.filter(t => t.confirmation === r.confirmation);
  assert.equal(legs.length, 2);
  assert.ok(legs.every(t => t.memo === 'Trip'));
  assert.equal(balance(s, 'chk'), 624031, 'the original state is untouched');
});

test('paying the card from checking lowers what is owed', () => {
  const r = transfer(fresh(), { fromId: 'chk', toId: 'crd', amountCents: 38042, day: today }, today);
  assert.ok(r.ok);
  assert.equal(balance(r.state, 'crd'), -100000);
});

test('transfers that break the rules are refused with a reason per field', () => {
  const s = fresh();
  const bad = req => validateTransfer(s, { fromId: 'chk', toId: 'sav', amountCents: 100, day: today, ...req }, today);
  assert.match(bad({ amountCents: 624032 }).amountCents, /more than the available/);
  assert.match(bad({ toId: 'chk' }).toId, /different account/);
  assert.match(bad({ fromId: 'crd' }).fromId, /credit card/);
  assert.match(bad({ amountCents: 0 }).amountCents, /greater than/);
  assert.match(bad({ day: addDays(today, -1) }).day, /today or a later/);
  assert.match(bad({ day: addDays(today, 400) }).day, /within the next year/);
  assert.match(bad({ toId: 'crd', amountCents: 138043 }).amountCents, /more than the card balance/);
  assert.deepEqual(bad({}), {});
});

test('a payment dated later is scheduled, then posts when due', () => {
  const s = fresh();
  const day = addDays(today, 5);
  const r = payBill(s, { fromId: 'chk', payeeId: 'p2', amountCents: 9900, day }, today);
  assert.ok(r.ok);
  assert.equal(r.scheduled, true);
  assert.equal(balance(r.state, 'chk'), 624031, 'nothing moves before the date');
  assert.ok(upcoming(r.state, today).some(x => x.confirmation === r.confirmation));
  const later = runScheduled(r.state, day);
  const posted = later.transactions.find(t => t.confirmation === r.confirmation);
  assert.equal(posted.amountCents, -9900);
  assert.equal(posted.description, 'City Power & Light');
  assert.ok(!later.scheduled.some(x => x.confirmation === r.confirmation));
});

test('a scheduled payment that would overdraw is held back and marked', () => {
  let s = fresh();
  s = payBill(s, { fromId: 'chk', payeeId: 'p3', amountCents: 600000, day: addDays(today, 2) }, today).state;
  s = payBill(s, { fromId: 'chk', payeeId: 'p2', amountCents: 50000, day: addDays(today, 2) }, today).state;
  const after = runScheduled(s, addDays(today, 2));
  assert.equal(balance(after, 'chk'), 624031 - 600000);
  const held = after.scheduled.find(x => x.payeeId === 'p2');
  assert.match(held.failed, /available balance/);
});

test('bills are paid from checking only', () => {
  const r = payBill(fresh(), { fromId: 'sav', payeeId: 'p2', amountCents: 100, day: today }, today);
  assert.equal(r.ok, false);
  assert.match(r.errors.fromId, /checking/);
});

test('scheduled items can be cancelled', () => {
  const s = fresh();
  const after = cancelScheduled(s, 's2');
  assert.equal(after.scheduled.length, s.scheduled.length - 1);
});

test('payees need a unique name and a real account number', () => {
  const s = fresh();
  assert.match(addPayee(s, { name: 'bay water district', accountRef: '12345', category: 'Utilities' }).errors.name, /already/);
  assert.match(addPayee(s, { name: 'Gym', accountRef: '12', category: 'Health' }).errors.accountRef, /4 to 17/);
  const ok = addPayee(s, { name: 'Summit Climbing Gym', accountRef: '9000-1234', category: 'Health' });
  assert.ok(ok.ok);
  assert.equal(ok.payee.last4, '1234');
});
