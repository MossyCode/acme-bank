// Home loans: rates, payment maths, apply/decide/accept, servicing and the amortization insights.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOME_LOAN_RATES, monthlyPayment, loanInterestCents, validateLoanApplication, applyForLoan, acceptLoanOffer,
  firstLoanPaymentDay, loanById, loanBalance, loanPayoffCents, validateLoanPayment, payLoan, runScheduled,
  cancelScheduled, totalCash, totalOwed, balance, DAILY_TRANSFER_LIMIT_CENTS, transfer,
} from '../../src/ledger.js';
import {
  amortizationSchedule, amortizationByYear, loanCrossoverYear, loanSummary, extraPaymentSavings, cashHistory,
  spendingByCategory,
} from '../../src/insights.js';
import { makeSample } from '../../src/sample.js';
import { addDays, addMonths, nextFirstAfter, daysBetween } from '../../src/dates.js';

const TODAY = '2026-12-04';
const goodApp = { propertyValueCents: 50000000, downPaymentCents: 10000000, termYears: 30, annualIncomeCents: 24000000, monthlyDebtsCents: 50000 };

function bank(chk = 5000000) {
  return {
    accounts: [
      { id: 'chk', kind: 'checking', name: 'Checking', last4: '1111', openingCents: chk },
      { id: 'sav', kind: 'savings', name: 'Savings', last4: '2222', openingCents: 5000000 },
    ],
    payees: [], transactions: [], scheduled: [], applications: [], loans: [], seq: 1000,
  };
}

function funded(chk) {
  const a = applyForLoan(bank(chk), goodApp, TODAY);
  const f = acceptLoanOffer(a.state, a.application.id, TODAY);
  return { state: f.state, loan: f.loan };
}

const req = (loan, extra = {}) => ({ loanId: loan.id, fromId: 'chk', amountCents: loan.monthlyPaymentCents, day: TODAY, memo: '', ...extra });

test('dates: addMonths keeps the 1st and nextFirstAfter is strictly later', () => {
  assert.equal(addMonths('2023-07-01', 0), '2023-07-01');
  assert.equal(addMonths('2023-07-01', 6), '2024-01-01');
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(nextFirstAfter('2026-12-01'), '2027-01-01');
  assert.equal(nextFirstAfter('2026-12-31'), '2027-01-01');
});

test('HOME_LOAN_RATES: 4-9%, shorter terms cheaper', () => {
  for (const t of [15, 20, 30]) assert.ok(HOME_LOAN_RATES[t] >= 4 && HOME_LOAN_RATES[t] <= 9);
  assert.ok(HOME_LOAN_RATES[15] < HOME_LOAN_RATES[20] && HOME_LOAN_RATES[20] < HOME_LOAN_RATES[30]);
});

test('monthlyPayment: standard formula fixtures and the zero-rate case', () => {
  assert.equal(monthlyPayment(40000000, 6, 360), 239820);
  assert.equal(monthlyPayment(20000000, 5, 180), 158159);
  assert.equal(monthlyPayment(36000000, 0, 360), 100000);
  assert.ok(Number.isSafeInteger(monthlyPayment(52000000, 6.375, 360)));
});

test('loanInterestCents rounds balance × rate / 1200 to the cent', () => {
  assert.equal(loanInterestCents(40000000, 6), 200000);
  assert.equal(loanInterestCents(12345, 6.375), Math.round(12345 * 6.375 / 1200));
});

test('validateLoanApplication: one message per bad field', () => {
  assert.deepEqual(validateLoanApplication(bank(), goodApp, TODAY), {});
  const e = validateLoanApplication(bank(), { propertyValueCents: 0, downPaymentCents: -1, termYears: 25, annualIncomeCents: 0, monthlyDebtsCents: 1.5 }, TODAY);
  for (const k of ['propertyValueCents', 'downPaymentCents', 'termYears', 'annualIncomeCents', 'monthlyDebtsCents']) assert.ok(e[k], k);
  assert.match(validateLoanApplication(bank(), { ...goodApp, downPaymentCents: 1499999 }, TODAY).downPaymentCents, /3%/);
  assert.deepEqual(validateLoanApplication(bank(), { ...goodApp, downPaymentCents: 1500000 }, TODAY), {}, 'exactly 3% is enough');
  assert.match(validateLoanApplication(bank(), { ...goodApp, downPaymentCents: 50000000 }, TODAY).downPaymentCents, /less than/);
  assert.deepEqual(validateLoanApplication(bank(), { ...goodApp, monthlyDebtsCents: 0 }, TODAY), {});
});

test('applyForLoan: prices, decides at the 43% DTI line and saves the application', () => {
  const r = applyForLoan(bank(), goodApp, TODAY);
  assert.equal(r.ok, true);
  const a = r.application;
  assert.equal(a.status, 'approved');
  assert.match(a.confirmation, /^AB\d{6}$/);
  assert.equal(a.loanAmountCents, 40000000);
  assert.equal(a.termMonths, 360);
  assert.equal(a.monthlyPaymentCents, monthlyPayment(40000000, HOME_LOAN_RATES[30], 360));
  assert.equal(a.ltvPct, 80);
  assert.equal(r.state.applications.length, 1);
  assert.equal(r.state.seq, 1001);
  // Income where (payment + debts) is exactly 43% of monthly income is approved; a cent less is declined.
  const owed = a.monthlyPaymentCents + 50000;
  const exact = owed * 1200 / 43;
  if (Number.isInteger(exact)) assert.equal(applyForLoan(bank(), { ...goodApp, annualIncomeCents: exact }, TODAY).application.status, 'approved');
  const low = applyForLoan(bank(), { ...goodApp, annualIncomeCents: Math.floor(exact) - 1 }, TODAY).application;
  assert.equal(low.status, 'declined');
  assert.match(low.reason, /debt-to-income/i);
  assert.equal(applyForLoan(bank(), { ...goodApp, termYears: 20 }, TODAY).ok, true);
  assert.equal(applyForLoan(bank(), { ...goodApp, termYears: 10 }, TODAY).ok, false);
});

test('acceptLoanOffer: approved only, once; first payment on a 1st 30-62 days out', () => {
  const a = applyForLoan(bank(), goodApp, TODAY);
  const f = acceptLoanOffer(a.state, a.application.id, TODAY);
  assert.equal(f.ok, true);
  assert.equal(f.loan.type, 'mortgage');
  assert.equal(f.loan.monthlyPaymentCents, a.application.monthlyPaymentCents);
  assert.deepEqual(f.loan.payments, []);
  assert.equal(f.state.applications[0].status, 'funded');
  assert.equal(acceptLoanOffer(f.state, a.application.id, TODAY).ok, false);
  assert.equal(acceptLoanOffer(f.state, 'nope', TODAY).ok, false);
  assert.equal(totalCash(f.state), totalCash(bank()));
  for (let d = '2026-01-01'; d < '2027-01-01'; d = addDays(d, 1)) {
    const first = firstLoanPaymentDay(d);
    const gap = daysBetween(d, first);
    assert.ok(first.endsWith('-01') && gap >= 30 && gap <= 62, `${d} -> ${first}`);
  }
  const declined = applyForLoan(bank(), { ...goodApp, annualIncomeCents: 6000000 }, TODAY);
  assert.equal(acceptLoanOffer(declined.state, declined.application.id, TODAY).ok, false);
});

test('payLoan: today posts from checking, splitting interest and principal', () => {
  const { state, loan } = funded();
  const r = payLoan(state, req(loan, { memo: ' June ' }), TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.scheduled, false);
  const p = loanById(r.state, loan.id).payments[0];
  assert.equal(p.interestCents, loanInterestCents(40000000, loan.annualRatePct));
  assert.equal(p.principalCents + p.interestCents, loan.monthlyPaymentCents);
  assert.equal(loanBalance(r.state, loan.id), 40000000 - p.principalCents);
  const t = r.state.transactions.at(-1);
  assert.equal(t.kind, 'loan');
  assert.equal(t.category, 'Housing');
  assert.equal(t.memo, 'June');
  assert.equal(balance(r.state, 'chk'), 5000000 - loan.monthlyPaymentCents);
  assert.equal(loanBalance(state, loan.id), 40000000, 'original state untouched');
});

test('payLoan: extra goes to principal and the daily transfer limit does not apply', () => {
  const { state, loan } = funded();
  const amount = DAILY_TRANSFER_LIMIT_CENTS + 100000;
  const r = payLoan(state, req(loan, { amountCents: amount }), TODAY);
  assert.equal(r.ok, true);
  const p = r.state.loans[0].payments[0];
  assert.equal(p.principalCents, amount - p.interestCents);
  // And loan payments don't use up the transfer limit.
  assert.equal(transfer(r.state, { fromId: 'chk', toId: 'sav', amountCents: DAILY_TRANSFER_LIMIT_CENTS, day: TODAY }, TODAY).ok, true);
});

test('validateLoanPayment: checking only, minimum, payoff cap, available balance, dates', () => {
  const { state, loan } = funded();
  const v = extra => validateLoanPayment(state, req(loan, extra), TODAY);
  assert.deepEqual(v({}), {});
  assert.match(v({ fromId: 'sav' }).fromId, /checking/i);
  assert.match(v({ amountCents: loan.monthlyPaymentCents - 1 }).amountCents, /at least/);
  assert.ok(v({ loanId: 'zzz' }).loanId);
  assert.ok(v({ day: addDays(TODAY, -1) }).day);
  assert.ok(v({ day: addDays(TODAY, 400) }).day);
  const rich = funded(90000000);
  const payoff = loanPayoffCents(rich.state, rich.loan.id);
  assert.equal(payoff, 40000000 + loanInterestCents(40000000, loan.annualRatePct));
  assert.match(validateLoanPayment(rich.state, req(rich.loan, { amountCents: payoff + 1 }), TODAY).amountCents, /payoff/);
  const poor = funded(1000);
  assert.match(validateLoanPayment(poor.state, req(poor.loan), TODAY).amountCents, /available balance/);
  assert.deepEqual(validateLoanPayment(poor.state, req(poor.loan, { day: addDays(TODAY, 3) }), TODAY), {}, 'future dates check funds when they run');
});

test('payLoan: paying the payoff closes the loan; afterwards it is paid off', () => {
  const { state, loan } = funded(90000000);
  const r = payLoan(state, req(loan, { amountCents: loanPayoffCents(state, loan.id) }), TODAY);
  assert.equal(r.ok, true);
  assert.equal(loanBalance(r.state, loan.id), 0);
  assert.match(validateLoanPayment(r.state, req(loan), TODAY).amountCents, /paid off/);
  const s = loanSummary(r.state, loan.id, TODAY);
  assert.equal(s.paymentsLeft, 0);
  assert.equal(s.nextPaymentCents, 0);
  for (const v of Object.values(s)) assert.ok(v !== null && v !== undefined && !Number.isNaN(v));
});

test('payLoan: later dates are scheduled, cancellable, posted by runScheduled and held back if too much', () => {
  const { state, loan } = funded();
  const day = addDays(TODAY, 5);
  const r = payLoan(state, req(loan, { day }), TODAY);
  assert.equal(r.scheduled, true);
  const item = r.state.scheduled[0];
  assert.equal(item.kind, 'loan');
  assert.equal(item.loanId, loan.id);
  assert.equal(cancelScheduled(r.state, item.id).scheduled.length, 0);
  assert.equal(runScheduled(r.state, addDays(day, -1)).scheduled.length, 1, 'not due yet');
  const later = runScheduled(r.state, day);
  assert.equal(later.loans[0].payments.length, 1);
  assert.equal(later.transactions.at(-1).confirmation, r.confirmation);
  // Overdraw: held back and marked, like a bill.
  const poor = { ...r.state, accounts: r.state.accounts.map(a => (a.id === 'chk' ? { ...a, openingCents: 100 } : a)) };
  const held = runScheduled(poor, day);
  assert.match(held.scheduled[0].failed, /available balance/);
  assert.equal(held.loans[0].payments.length, 0);
});

test('amortizationSchedule: exact rows for every term, final payoff, extra shortens it', () => {
  for (const [P, rate, n] of [[40000000, 6, 360], [20000000, 5, 180], [33333333, 6.125, 240], [52000000, 6.375, 360]]) {
    const loan = { id: 'x', originalPrincipalCents: P, annualRatePct: rate, termMonths: n, monthlyPaymentCents: monthlyPayment(P, rate, n), firstPaymentDay: '2027-01-01' };
    const rows = amortizationSchedule(loan);
    assert.equal(rows.length, n);
    assert.equal(rows.reduce((s, r) => s + r.principalCents, 0), P);
    assert.equal(rows.at(-1).balanceCents, 0);
    assert.ok(rows.every(r => r.balanceCents >= 0 && Number.isSafeInteger(r.interestCents)));
    assert.ok(rows.slice(0, -1).every(r => r.interestCents + r.principalCents === loan.monthlyPaymentCents));
    assert.ok(Math.abs(rows.at(-1).paymentCents - loan.monthlyPaymentCents) < 2000);
    assert.equal(rows[n - 1].day, addMonths('2027-01-01', n - 1));
    const fast = amortizationSchedule(loan, { extraMonthlyCents: 50000 });
    assert.ok(fast.length < n);
    assert.equal(fast.at(-1).balanceCents, 0);
    assert.equal(fast.reduce((s, r) => s + r.principalCents, 0), P);
  }
});

test('amortizationByYear and loanCrossoverYear: totals match and principal overtakes interest once', () => {
  const { loan } = funded();
  const rows = amortizationSchedule(loan);
  const years = amortizationByYear(loan);
  assert.equal(years.reduce((s, y) => s + y.interestCents, 0), rows.reduce((s, r) => s + r.interestCents, 0));
  assert.equal(years.reduce((s, y) => s + y.principalCents, 0), loan.originalPrincipalCents);
  assert.equal(years.at(-1).balanceCents, 0);
  const cy = loanCrossoverYear(years);
  const i = years.findIndex(y => y.year === cy);
  assert.ok(i > 0);
  assert.ok(years.slice(0, i).every(y => y.principalCents <= y.interestCents));
  assert.equal(loanCrossoverYear([{ year: 2030, interestCents: 5, principalCents: 1 }]), null);
});

test('loanSummary: consistent with payments and complete', () => {
  let { state, loan } = funded();
  for (let k = 0; k < 2; k++) state = payLoan(state, req(loan), TODAY).state;
  const s = loanSummary(state, loan.id, TODAY);
  const pays = state.loans[0].payments;
  assert.equal(s.paymentsMade, 2);
  assert.equal(s.principalPaidCents, pays.reduce((a, p) => a + p.principalCents, 0));
  assert.equal(s.interestPaidCents, pays.reduce((a, p) => a + p.interestCents, 0));
  assert.equal(s.balanceCents, loanBalance(state, loan.id));
  assert.equal(s.totalInterestCents, s.interestPaidCents + s.interestLeftCents);
  assert.equal(s.nextPaymentDay, loan.firstPaymentDay, 'first payment day when that is later than next 1st');
  assert.equal(s.nextPaymentCents, loan.monthlyPaymentCents);
  assert.ok(s.paymentsLeft <= 358);
  assert.equal(loanSummary(state, 'nope', TODAY), null);
});

test('extraPaymentSavings: zero saves nothing; more extra saves more', () => {
  const { state, loan } = funded();
  assert.deepEqual({ ...extraPaymentSavings(state, loan.id, 0, TODAY), payoffDay: 0 }, { monthsSaved: 0, interestSavedCents: 0, payoffDay: 0 });
  const a = extraPaymentSavings(state, loan.id, 20000, TODAY);
  const b = extraPaymentSavings(state, loan.id, 100000, TODAY);
  assert.ok(a.monthsSaved > 0 && b.monthsSaved > a.monthsSaved);
  assert.ok(b.interestSavedCents > a.interestSavedCents);
  assert.ok(b.payoffDay < a.payoffDay);
  assert.deepEqual(extraPaymentSavings(state, loan.id, -5, TODAY).monthsSaved, 0);
});

for (const day of [TODAY, '2027-01-01', '2027-01-31', '2027-02-28', '2027-03-01']) {
  test(`sample on ${day}: mortgage matches its schedule, rent is gone, cash unchanged`, () => {
    const s = makeSample(day);
    const loan = s.loans[0];
    assert.equal(loan.id, 'm1');
    assert.equal(loan.monthlyPaymentCents, monthlyPayment(52000000, 6.375, 360));
    const rows = amortizationSchedule(loan);
    const n = loan.payments.length;
    assert.equal(loanBalance(s, 'm1'), rows[n - 1].balanceCents);
    loan.payments.forEach((p, i) => {
      assert.equal(p.day, rows[i].day);
      assert.equal(p.interestCents, rows[i].interestCents);
    });
    assert.equal(loan.payments.at(-1).day <= day, true);
    assert.ok(addMonths(loan.payments.at(-1).day, 1) > day);
    assert.doesNotMatch(JSON.stringify(s), /Ridgeway/);
    assert.ok(!s.payees.some(p => p.id === 'p1'));
    const next = s.scheduled.find(x => x.kind === 'loan');
    assert.equal(next.day, nextFirstAfter(day));
    assert.equal(totalCash(s), 624031 + 1852466);
    assert.equal(totalOwed(s), 138042);
    assert.equal(cashHistory(s, day, 90).at(-1).cents, totalCash(s));
    assert.equal(s.accounts.length, 3);
  });
}

test('sample: Housing is still the largest category in a full month', () => {
  assert.equal(spendingByCategory(makeSample(TODAY), '2026-11')[0].category, 'Housing');
});
