// Acceptance tests: Home Loans (apply, decide, accept, pay, insights, sample mortgage, screens).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as ledger from '../../src/ledger.js';
import * as insights from '../../src/insights.js';
import { makeSample } from '../../src/sample.js';
import { addDays, daysBetween, parseDay } from '../../src/dates.js';

const TODAY = '2026-12-04';
const L = name => { assert.equal(typeof ledger[name], 'function', `ledger.js should export ${name}()`); return ledger[name]; };
const I = name => { assert.equal(typeof insights[name], 'function', `insights.js should export ${name}()`); return insights[name]; };
const isCents = v => Number.isSafeInteger(v);

function bank() {
  return {
    accounts: [
      { id: 'chk', kind: 'checking', name: 'Checking', last4: '1111', openingCents: 5000000 },
      { id: 'sav', kind: 'savings', name: 'Savings', last4: '2222', openingCents: 5000000 },
      { id: 'crd', kind: 'credit', name: 'Card', last4: '3333', openingCents: -90000, creditLimitCents: 1200000 },
    ],
    payees: [], transactions: [], scheduled: [], applications: [], loans: [], seq: 1000,
  };
}

const goodApp = { propertyValueCents: 50000000, downPaymentCents: 10000000, termYears: 30, annualIncomeCents: 24000000, monthlyDebtsCents: 50000 };

function fundedBank() {
  const a = L('applyForLoan')(bank(), goodApp, TODAY);
  assert.equal(a.ok, true, JSON.stringify(a.errors));
  assert.equal(a.application.status, 'approved');
  const f = L('acceptLoanOffer')(a.state, a.application.id, TODAY);
  assert.equal(f.ok, true, JSON.stringify(f.errors));
  return { state: f.state, loan: f.loan };
}

function firstsBetween(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (d.endsWith('-01')) out.push(d);
  return out;
}

// ---------- rates and payment maths ----------

test('rates: 15, 20 and 30 year fixed rates in the 2026 market band, shorter terms cheaper', () => {
  const r = ledger.HOME_LOAN_RATES;
  assert.ok(r, 'ledger.js should export HOME_LOAN_RATES');
  for (const t of [15, 20, 30]) assert.ok(r[t] >= 4 && r[t] <= 9, `${t}-year rate ${r[t]} outside 4-9%`);
  assert.ok(r[15] < r[20] && r[20] < r[30]);
});

test('monthlyPayment matches the standard amortization formula to the cent', () => {
  const pm = L('monthlyPayment');
  assert.equal(pm(40000000, 6, 360), 239820);
  assert.equal(pm(20000000, 5, 180), 158159);
  assert.ok(isCents(pm(52000000, 6.375, 360)));
});

test('amortization schedule: every term, exact cents, principal sums to the loan, ends at zero', () => {
  const sched = I('amortizationSchedule');
  for (const [P, rate, n] of [[40000000, 6, 360], [20000000, 5, 180], [33333333, 6.125, 240]]) {
    const loan = { id: 'x', type: 'mortgage', originalPrincipalCents: P, annualRatePct: rate, termMonths: n,
      monthlyPaymentCents: L('monthlyPayment')(P, rate, n), firstPaymentDay: '2027-01-01', payments: [] };
    const rows = sched(loan);
    assert.equal(rows.length, n);
    let principal = 0, bal = P;
    rows.forEach((row, i) => {
      for (const k of ['paymentCents', 'interestCents', 'principalCents', 'balanceCents']) assert.ok(isCents(row[k]), `${k} row ${i}`);
      assert.equal(row.n, i + 1);
      assert.equal(row.interestCents, Math.round(bal * rate / 1200));
      if (i < n - 1) assert.equal(row.interestCents + row.principalCents, loan.monthlyPaymentCents);
      bal -= row.principalCents; principal += row.principalCents;
      assert.equal(row.balanceCents, bal);
    });
    assert.equal(principal, P);
    assert.equal(rows.at(-1).balanceCents, 0);
    // Up to 1 cent of rounding a month, grown at the loan's rate: ((1+r)^n - 1) / r cents.
    const r = rate / 1200, drift = Math.ceil((Math.pow(1 + r, n) - 1) / r);
    assert.ok(Math.abs(rows.at(-1).paymentCents - loan.monthlyPaymentCents) <= drift, 'last payment differs only by rounding');
    assert.equal(rows[0].day, '2027-01-01');
    assert.equal(rows[12].day, '2028-01-01');
    assert.ok(rows[0].interestCents > rows[0].principalCents && rows.at(-2).principalCents > rows.at(-2).interestCents);
  }
});

test('amortizationByYear totals agree with the monthly schedule (chart data)', () => {
  const { loan } = fundedBank();
  const rows = I('amortizationSchedule')(loan);
  const years = I('amortizationByYear')(loan);
  assert.ok(years.length >= 30 && years.length <= 31);
  const sum = (a, k) => a.reduce((s, r) => s + r[k], 0);
  assert.equal(sum(years, 'interestCents'), sum(rows, 'interestCents'));
  assert.equal(sum(years, 'principalCents'), loan.originalPrincipalCents);
  assert.equal(years.at(-1).balanceCents, 0);
});

// ---------- apply ----------

test('application validation names each bad field', () => {
  const v = L('validateLoanApplication');
  assert.deepEqual(v(bank(), goodApp, TODAY), {});
  const e = v(bank(), { propertyValueCents: 0, downPaymentCents: -1, termYears: 25, annualIncomeCents: 0, monthlyDebtsCents: -5 }, TODAY);
  for (const k of ['propertyValueCents', 'termYears', 'annualIncomeCents', 'monthlyDebtsCents']) assert.ok(e[k], `missing error for ${k}`);
  assert.match(v(bank(), { ...goodApp, downPaymentCents: 1000000 }, TODAY).downPaymentCents || '', /3%/);
  assert.ok(v(bank(), { ...goodApp, downPaymentCents: goodApp.propertyValueCents }, TODAY).downPaymentCents);
  const bad = L('applyForLoan')(bank(), { ...goodApp, termYears: 25 }, TODAY);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.termYears);
});

test('a qualifying application is approved with rate, payment, LTV and DTI', () => {
  const r = L('applyForLoan')(bank(), goodApp, TODAY);
  assert.equal(r.ok, true);
  const a = r.application;
  assert.equal(a.status, 'approved');
  assert.match(a.confirmation, /^AB\d{6}$/);
  assert.equal(a.loanAmountCents, 40000000);
  assert.equal(a.annualRatePct, ledger.HOME_LOAN_RATES[30]);
  assert.equal(a.termMonths, 360);
  assert.equal(a.monthlyPaymentCents, ledger.monthlyPayment(40000000, a.annualRatePct, 360));
  assert.ok(Math.abs(a.ltvPct - 80) < 0.01);
  const dti = (a.monthlyPaymentCents + 50000) / (24000000 / 12) * 100;
  assert.ok(Math.abs(a.dtiPct - dti) < 0.1);
  assert.equal(r.state.applications.length, 1);
});

test('too much debt for the income is declined with a debt-to-income reason', () => {
  const r = L('applyForLoan')(bank(), { ...goodApp, annualIncomeCents: 6000000 }, TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.application.status, 'declined');
  assert.match(r.application.reason, /debt-to-income/i);
  assert.equal(L('acceptLoanOffer')(r.state, r.application.id, TODAY).ok, false);
});

// ---------- accept ----------

test('accepting an approved offer creates the mortgage once, first payment on a 1st 30-62 days out', () => {
  const a = L('applyForLoan')(bank(), goodApp, TODAY);
  const f = L('acceptLoanOffer')(a.state, a.application.id, TODAY);
  assert.equal(f.ok, true);
  const loan = f.loan;
  assert.equal(loan.type, 'mortgage');
  assert.equal(loan.originalPrincipalCents, 40000000);
  assert.equal(loan.termMonths, 360);
  assert.ok(loan.firstPaymentDay.endsWith('-01'));
  const gap = daysBetween(TODAY, loan.firstPaymentDay);
  assert.ok(gap >= 30 && gap <= 62, `first payment ${gap} days out`);
  assert.deepEqual(loan.payments, []);
  assert.equal(f.state.loans.length, 1);
  assert.equal(f.state.applications[0].status, 'funded');
  assert.equal(ledger.totalCash(f.state), ledger.totalCash(bank()), 'a loan is not cash');
  assert.equal(L('acceptLoanOffer')(f.state, a.application.id, TODAY).ok, false, 'cannot accept twice');
});

// ---------- service ----------

test('a monthly payment splits interest and principal and posts from checking', () => {
  const { state, loan } = fundedBank();
  const r = L('payLoan')(state, { loanId: loan.id, fromId: 'chk', amountCents: loan.monthlyPaymentCents, day: TODAY, memo: '' }, TODAY);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.match(r.confirmation, /^AB\d{6}$/);
  const after = r.state.loans[0];
  const p = after.payments[0];
  assert.equal(p.interestCents, Math.round(40000000 * loan.annualRatePct / 1200));
  assert.equal(p.principalCents, loan.monthlyPaymentCents - p.interestCents);
  assert.equal(L('loanBalance')(r.state, loan.id), 40000000 - p.principalCents);
  const t = r.state.transactions.find(x => x.confirmation === r.confirmation);
  assert.equal(t.accountId, 'chk');
  assert.equal(t.kind, 'loan');
  assert.equal(t.category, 'Housing');
  assert.equal(t.loanId, loan.id);
  assert.equal(t.amountCents, -loan.monthlyPaymentCents);
  assert.equal(ledger.balance(r.state, 'chk'), 5000000 - loan.monthlyPaymentCents);
});

test('extra goes to principal, and loan payments ignore the daily transfer limit', () => {
  const { state, loan } = fundedBank();
  const amount = ledger.DAILY_TRANSFER_LIMIT_CENTS + 100000;
  const r = L('payLoan')(state, { loanId: loan.id, fromId: 'chk', amountCents: amount, day: TODAY }, TODAY);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const p = r.state.loans[0].payments[0];
  assert.equal(p.principalCents, amount - p.interestCents);
});

test('payment rules: checking only, at least the payment, no more than the payoff, enough money', () => {
  const { state, loan } = fundedBank();
  const pay = L('payLoan');
  const req = { loanId: loan.id, fromId: 'chk', amountCents: loan.monthlyPaymentCents, day: TODAY };
  assert.match(pay(state, { ...req, fromId: 'sav' }, TODAY).errors?.fromId || '', /checking/i);
  assert.ok(pay(state, { ...req, amountCents: loan.monthlyPaymentCents - 1 }, TODAY).errors?.amountCents);
  const payoff = 40000000 + Math.round(40000000 * loan.annualRatePct / 1200);
  assert.ok(pay({ ...state, accounts: state.accounts.map(a => a.id === 'chk' ? { ...a, openingCents: 90000000 } : a) },
    { ...req, amountCents: payoff + 1 }, TODAY).errors?.amountCents, 'more than the payoff is refused');
  const poor = { ...state, accounts: state.accounts.map(a => a.id === 'chk' ? { ...a, openingCents: 1000 } : a) };
  assert.match(pay(poor, req, TODAY).errors?.amountCents || '', /available balance/);
  assert.ok(pay(state, { ...req, day: addDays(TODAY, -1) }, TODAY).errors?.day);
});

test('paying off the whole balance closes the loan at zero', () => {
  const { state, loan } = fundedBank();
  const rich = { ...state, accounts: state.accounts.map(a => a.id === 'chk' ? { ...a, openingCents: 90000000 } : a) };
  const payoff = 40000000 + Math.round(40000000 * loan.annualRatePct / 1200);
  const r = L('payLoan')(rich, { loanId: loan.id, fromId: 'chk', amountCents: payoff, day: TODAY }, TODAY);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(L('loanBalance')(r.state, loan.id), 0);
});

test('a future loan payment is scheduled, can be cancelled, and posts when due', () => {
  const { state, loan } = fundedBank();
  const day = addDays(TODAY, 5);
  const r = L('payLoan')(state, { loanId: loan.id, fromId: 'chk', amountCents: loan.monthlyPaymentCents, day }, TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.scheduled, true);
  const item = r.state.scheduled.find(s => s.confirmation === r.confirmation);
  assert.equal(item.kind, 'loan');
  assert.equal(r.state.loans[0].payments.length, 0);
  assert.equal(ledger.cancelScheduled(r.state, item.id).scheduled.length, 0);
  const later = ledger.runScheduled(r.state, day);
  assert.equal(later.loans[0].payments.length, 1);
  assert.equal(later.loans[0].payments[0].day, day);
  assert.ok(later.transactions.some(t => t.confirmation === r.confirmation && t.kind === 'loan'));
  assert.equal(later.scheduled.length, 0);
});

// ---------- insights ----------

test('loanSummary is complete and consistent with the payments', () => {
  let { state, loan } = fundedBank();
  for (let i = 0; i < 3; i++) state = L('payLoan')(state, { loanId: loan.id, fromId: 'chk', amountCents: loan.monthlyPaymentCents, day: TODAY }, TODAY).state;
  const s = I('loanSummary')(state, loan.id, TODAY);
  for (const k of ['balanceCents', 'principalPaidCents', 'interestPaidCents', 'paymentsMade', 'paymentsLeft', 'nextPaymentDay', 'nextPaymentCents', 'payoffDay', 'interestLeftCents', 'totalInterestCents']) {
    assert.ok(s[k] !== null && s[k] !== undefined && !Number.isNaN(s[k]), `loanSummary.${k} missing`);
  }
  const pays = state.loans[0].payments;
  assert.equal(s.paymentsMade, 3);
  assert.equal(s.principalPaidCents, pays.reduce((a, p) => a + p.principalCents, 0));
  assert.equal(s.interestPaidCents, pays.reduce((a, p) => a + p.interestCents, 0));
  assert.equal(s.balanceCents, 40000000 - s.principalPaidCents);
  assert.equal(s.totalInterestCents, s.interestPaidCents + s.interestLeftCents);
  assert.ok(s.payoffDay > TODAY && s.payoffDay.endsWith('-01'));
});

test('extra monthly payments save months and interest; more extra saves more', () => {
  const { state, loan } = fundedBank();
  const save = I('extraPaymentSavings');
  const none = save(state, loan.id, 0, TODAY);
  assert.equal(none.monthsSaved, 0);
  assert.equal(none.interestSavedCents, 0);
  const some = save(state, loan.id, 20000, TODAY);
  const more = save(state, loan.id, 100000, TODAY);
  assert.ok(some.monthsSaved > 0 && some.interestSavedCents > 0);
  assert.ok(more.monthsSaved > some.monthsSaved && more.interestSavedCents > some.interestSavedCents);
  assert.ok(more.payoffDay < some.payoffDay);
});

// ---------- sample customer ----------

for (const day of [TODAY, '2027-01-31', '2027-02-28', '2027-03-01']) {
  test(`sample on ${day}: a complete mortgage replaces the rent`, () => {
    const s = makeSample(day);
    assert.ok(Array.isArray(s.loans) && s.loans.length >= 1, 'sample needs at least one loan');
    const loan = s.loans.find(l => l.type === 'mortgage');
    assert.ok(loan, 'sample needs a mortgage');
    assert.ok(loan.originalPrincipalCents >= 20000000 && loan.originalPrincipalCents <= 200000000);
    assert.ok(loan.annualRatePct >= 4 && loan.annualRatePct <= 9);
    assert.equal(loan.termMonths, 360);
    assert.ok(loan.firstPaymentDay < addDays(day, -120), 'loan predates the history window');

    const json = JSON.stringify({ payees: s.payees, transactions: s.transactions, scheduled: s.scheduled });
    assert.doesNotMatch(json, /Ridgeway|\bRent\b/i, 'rent must be gone');

    const dues = firstsBetween(loan.firstPaymentDay, day);
    assert.equal(loan.payments.length, dues.length, 'one payment per 1st since the first payment');
    assert.deepEqual(loan.payments.map(p => p.day), dues);

    const window = dues.filter(d => d >= addDays(day, -120));
    assert.ok(window.length >= 3);
    const tx = s.transactions.filter(t => t.kind === 'loan' && t.loanId === loan.id);
    assert.deepEqual(tx.map(t => t.day).sort(), window);
    for (const t of tx) {
      const p = loan.payments.find(x => x.day === t.day);
      assert.equal(t.accountId, 'chk');
      assert.equal(t.category, 'Housing');
      assert.equal(-t.amountCents, p.amountCents);
    }

    const sum = I('loanSummary')(s, loan.id, day);
    const rows = I('amortizationSchedule')(loan);
    assert.equal(sum.balanceCents, rows[dues.length - 1].balanceCents, 'balance matches the schedule');
    assert.equal(sum.balanceCents, loan.originalPrincipalCents - loan.payments.reduce((a, p) => a + p.principalCents, 0));
    for (const v of Object.values(sum)) assert.ok(v !== null && v !== undefined && !Number.isNaN(v));

    const next = s.scheduled.find(x => x.kind === 'loan' && x.loanId === loan.id);
    assert.ok(next, 'next mortgage payment is scheduled');
    assert.equal(next.day, firstsBetween(addDays(day, 1), addDays(day, 31))[0]);
    assert.equal(next.amountCents, loan.monthlyPaymentCents);

    assert.equal(ledger.totalCash(s), 624031 + 1852466, 'cash unchanged');
    assert.equal(ledger.balance(s, 'crd'), -138042);
    assert.equal(s.accounts.length, 3);
  });
}

test('sample: Housing (the mortgage) is still the largest full-month spending category', () => {
  const s = makeSample(TODAY);
  assert.equal(insights.spendingByCategory(s, '2026-11')[0].category, 'Housing');
  assert.ok(s.transactions.some(t => t.kind === 'loan' && t.day === '2026-11-01'));
});

test('every new rule has a unit test and the README documents Home loans', () => {
  const unit = readdirSync(new URL('../unit/', import.meta.url)).map(f => readFileSync(new URL('../unit/' + f, import.meta.url), 'utf8')).join('\n');
  for (const fn of ['monthlyPayment', 'validateLoanApplication', 'applyForLoan', 'acceptLoanOffer', 'payLoan', 'loanBalance',
    'amortizationSchedule', 'amortizationByYear', 'loanSummary', 'extraPaymentSavings']) {
    assert.match(unit, new RegExp(`\\b${fn}\\b`), `no unit test uses ${fn}`);
  }
  assert.match(readFileSync(new URL('../../README.md', import.meta.url), 'utf8'), /home loan/i);
});

// ---------- screens ----------

const require = createRequire(import.meta.url);
let chromium = null;
try { ({ chromium } = require('playwright')); } catch { /* reported by the screen tests */ }

test('screens: loans page, chart, overview, apply and accept', async t => {
  assert.ok(chromium, 'playwright is needed for the screen tests');
  const { serve } = await import('../../tools/serve.mjs');
  const { server, url: base } = await serve(0);
  const browser = await chromium.launch();
  try {
    const open = async (hash, viewport = { width: 1280, height: 900 }) => {
      const page = await browser.newPage({ viewport });
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.location().url || '') && errors.push(m.text()));
      await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
      await page.goto(base + hash);
      await page.waitForSelector('#main h1');
      return { page, errors };
    };

    await t.test('overview links to the mortgage and keeps cash unchanged', async () => {
      const { page, errors } = await open('');
      assert.equal(await page.textContent('[data-testid=total-cash]'), '$24,764.97');
      assert.equal(await page.locator('.acct').count(), 3);
      assert.match(await page.textContent('[data-testid=overview-loans]'), /\$[\d,]+\.\d\d/);
      assert.ok(await page.locator('[data-testid=overview-loans] a[href="#loans"], a[href="#loans"][data-testid=overview-loans]').count() >= 1);
      assert.ok(await page.locator('[data-nav=loans]').count() >= 2, 'Home loans in desktop and phone nav');
      assert.deepEqual(errors, []);
      await page.close();
    });

    await t.test('loans page shows balance and an interest vs principal chart over the full term', async () => {
      const { page, errors } = await open('#loans');
      assert.match(await page.textContent('[data-testid=loan-balance]'), /^\s*\$[\d,]+\.\d\d\s*$/);
      await page.waitForSelector('#loan-fig svg [data-series=interest]');
      await page.waitForSelector('#loan-fig svg [data-series=principal]');
      const label = await page.$eval('#loan-fig', el => el.getAttribute('aria-label') || el.querySelector('svg')?.getAttribute('aria-label') || el.querySelector('table')?.textContent || '');
      assert.ok(label.length > 10, 'chart has a text alternative');
      assert.deepEqual(errors, []);
      await page.close();
    });

    await t.test('loans page fits a phone with no sideways scroll', async () => {
      const { page } = await open('#loans', { width: 390, height: 844 });
      await page.waitForSelector('#loan-fig svg');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
      await page.close();
    });

    await t.test('apply, get approved, accept: a second loan appears', async () => {
      const { page, errors } = await open('#loan-apply');
      await page.fill('#l-value', '500,000');
      await page.fill('#l-down', '100,000');
      await page.selectOption('#l-term', '30');
      await page.fill('#l-income', '240,000');
      await page.fill('#l-debts', '500');
      await page.click('form[data-form=loan-apply] button[type=submit]');
      const decision = await page.textContent('[data-testid=loan-decision]');
      assert.match(decision, /approved/i);
      assert.match(decision, /\d\.\d+%/);
      assert.match(decision, /\$[\d,]+\.\d\d/);
      await page.click('[data-action=loan-accept]');
      assert.match(await page.textContent('[data-testid=done]'), /AB\d{6}/);
      const loans = await page.evaluate(() => JSON.parse(localStorage.getItem('acme-bank:v1')).loans.length);
      assert.equal(loans, 2);
      assert.deepEqual(errors, []);
      await page.close();
    });

    await t.test('an application with too small a down payment shows the error next to the field', async () => {
      const { page } = await open('#loan-apply');
      await page.fill('#l-value', '500,000');
      await page.fill('#l-down', '1,000');
      await page.selectOption('#l-term', '30');
      await page.fill('#l-income', '240,000');
      await page.fill('#l-debts', '0');
      await page.click('form[data-form=loan-apply] button[type=submit]');
      assert.match(await page.textContent('#l-down-err'), /3%/);
      assert.equal(await page.locator('[data-testid=loan-decision]').count(), 0);
      await page.close();
    });
  } finally {
    await browser.close();
    server.close();
  }
});
