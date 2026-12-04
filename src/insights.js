// Read-only views over the ledger: spending, history, search.
import { addDays, monthKey, addMonths, nextFirstAfter } from './dates.js';
import { accountById, loanById, loanBalance, loanInterestCents, monthlyPayment } from './ledger.js';

export const CATEGORIES = [
  'Groceries', 'Dining', 'Housing', 'Utilities', 'Transport', 'Shopping', 'Subscriptions',
  'Health', 'Travel', 'Entertainment', 'Income', 'Transfer', 'Fees', 'Other',
];

const NOT_SPENDING = new Set(['Income', 'Transfer']);

function isSpending(t) {
  return t.amountCents < 0 && !NOT_SPENDING.has(t.category);
}

// [{ category, cents }] for money spent in the month (positive cents), largest first.
export function spendingByCategory(state, month) {
  const totals = new Map();
  for (const t of state.transactions) {
    if (monthKey(t.day) !== month || !isSpending(t)) continue;
    totals.set(t.category, (totals.get(t.category) || 0) - t.amountCents);
  }
  return [...totals].map(([category, cents]) => ({ category, cents })).sort((a, b) => b.cents - a.cents);
}

// Money in (income) and out (spending) for a month, ignoring moves between your own accounts.
export function monthSummary(state, month) {
  let inCents = 0, outCents = 0;
  for (const t of state.transactions) {
    if (monthKey(t.day) !== month) continue;
    if (t.category === 'Income') inCents += t.amountCents;
    else if (isSpending(t)) outCents -= t.amountCents;
  }
  return { inCents, outCents, netCents: inCents - outCents };
}

// Total cash (checking + savings, posted) at the end of each of the last `days` days, oldest first.
export function cashHistory(state, today, days = 90) {
  const cash = state.accounts.filter(a => a.kind !== 'credit');
  const ids = new Set(cash.map(a => a.id));
  const start = addDays(today, -(days - 1));
  let running = cash.reduce((s, a) => s + a.openingCents, 0);
  const byDay = new Map();
  for (const t of state.transactions) {
    if (!ids.has(t.accountId) || t.status !== 'posted') continue;
    if (t.day < start) running += t.amountCents;
    else byDay.set(t.day, (byDay.get(t.day) || 0) + t.amountCents);
  }
  const out = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(start, i);
    running += byDay.get(day) || 0;
    out.push({ day, cents: running });
  }
  return out;
}

// The day of a cash series nearest a horizontal fraction (0 = first day, 1 = last) of the chart.
export function cashPointAt(series, fraction) {
  if (!series || !series.length) return null;
  const f = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const index = Math.round(f * (series.length - 1));
  return { index, day: series[index].day, cents: series[index].cents };
}

// Transactions for one account (or all), newest first, with the posted running balance on each row.
export function activity(state, accountId) {
  const rows = state.transactions
    .filter(t => !accountId || t.accountId === accountId)
    .map((t, i) => ({ t, i }))
    .sort((a, b) => b.t.day.localeCompare(a.t.day) || (a.t.status === b.t.status ? b.i - a.i : a.t.status === 'pending' ? -1 : 1))
    .map(x => x.t);
  if (!accountId) return rows.map(t => ({ ...t }));
  const acct = accountById(state, accountId);
  let bal = state.transactions.reduce((s, t) => (t.accountId === accountId && t.status === 'posted' ? s + t.amountCents : s), acct.openingCents);
  return rows.map(t => {
    if (t.status !== 'posted') return { ...t, runningCents: null };
    const row = { ...t, runningCents: bal };
    bal -= t.amountCents;
    return row;
  });
}

// ---------- Home loans ----------

function loanPaymentCents(loan) {
  return loan.monthlyPaymentCents || monthlyPayment(loan.originalPrincipalCents, loan.annualRatePct, loan.termMonths);
}

// Monthly rows from a balance: interest by the shared rule, the rest to principal. The last allowed row
// (or the row that would take the balance below 0) pays off whatever is left. Never more than maxRows rows.
function projectLoan(balanceCents, ratePct, paymentCents, startDay, extraCents, maxRows) {
  const rows = [];
  let bal = balanceCents;
  for (let n = 1; n <= maxRows && bal > 0; n++) {
    const interestCents = loanInterestCents(bal, ratePct);
    let principalCents = paymentCents + extraCents - interestCents;
    if (n === maxRows || principalCents >= bal) principalCents = bal;
    bal -= principalCents;
    rows.push({ n, day: addMonths(startDay, n - 1), paymentCents: interestCents + principalCents, interestCents, principalCents, balanceCents: bal });
  }
  return rows;
}

// The full schedule from the first payment: { n, day, paymentCents, interestCents, principalCents, balanceCents }.
export function amortizationSchedule(loan, { extraMonthlyCents = 0 } = {}) {
  return projectLoan(loan.originalPrincipalCents, loan.annualRatePct, loanPaymentCents(loan), loan.firstPaymentDay,
    Math.max(0, Math.round(extraMonthlyCents || 0)), loan.termMonths);
}

// Calendar-year totals of the schedule (the chart's data): { year, interestCents, principalCents, balanceCents }.
export function amortizationByYear(loan) {
  const years = [];
  for (const row of amortizationSchedule(loan)) {
    const year = Number(row.day.slice(0, 4));
    let y = years.at(-1);
    if (!y || y.year !== year) { y = { year, interestCents: 0, principalCents: 0, balanceCents: 0 }; years.push(y); }
    y.interestCents += row.interestCents;
    y.principalCents += row.principalCents;
    y.balanceCents = row.balanceCents;
  }
  return years;
}

// The first year in which more of the payments go to principal than to interest, or null.
export function loanCrossoverYear(years) {
  return years.find(y => y.principalCents > y.interestCents)?.year ?? null;
}

function loanProjection(state, loan, today, extraCents) {
  const payments = loan.payments || [];
  const next = nextFirstAfter(today) > loan.firstPaymentDay ? nextFirstAfter(today) : loan.firstPaymentDay;
  const left = Math.max(1, loan.termMonths - payments.length);
  return { next, rows: projectLoan(loanBalance(state, loan.id), loan.annualRatePct, loanPaymentCents(loan), next, extraCents, left) };
}

// Where the loan stands today and where it is heading at the regular payment.
export function loanSummary(state, loanId, today) {
  const loan = loanById(state, loanId);
  if (!loan) return null;
  const payments = loan.payments || [];
  const principalPaidCents = payments.reduce((s, p) => s + p.principalCents, 0);
  const interestPaidCents = payments.reduce((s, p) => s + p.interestCents, 0);
  const { next, rows } = loanProjection(state, loan, today, 0);
  const interestLeftCents = rows.reduce((s, r) => s + r.interestCents, 0);
  const done = payments.at(-1)?.day || loan.firstPaymentDay;
  return {
    balanceCents: loan.originalPrincipalCents - principalPaidCents,
    originalPrincipalCents: loan.originalPrincipalCents,
    principalPaidCents, interestPaidCents,
    paymentsMade: payments.length,
    paymentsLeft: rows.length,
    nextPaymentDay: rows.length ? next : done,
    nextPaymentCents: rows[0]?.paymentCents ?? 0,
    payoffDay: rows.at(-1)?.day ?? done,
    interestLeftCents,
    totalInterestCents: interestPaidCents + interestLeftCents,
  };
}

// What paying `extraMonthlyCents` more every month from the next payment on saves.
export function extraPaymentSavings(state, loanId, extraMonthlyCents, today) {
  const loan = loanById(state, loanId);
  if (!loan) return null;
  const extra = Number.isSafeInteger(extraMonthlyCents) && extraMonthlyCents > 0 ? extraMonthlyCents : 0;
  const base = loanProjection(state, loan, today, 0).rows;
  const faster = loanProjection(state, loan, today, extra).rows;
  const interest = rows => rows.reduce((s, r) => s + r.interestCents, 0);
  return {
    monthsSaved: base.length - faster.length,
    interestSavedCents: interest(base) - interest(faster),
    payoffDay: faster.at(-1)?.day ?? base.at(-1)?.day ?? loan.firstPaymentDay,
  };
}

// filters: { query, category, from, to }. query matches description, memo, category or an amount like "12.50".
export function filterRows(rows, filters = {}) {
  const q = (filters.query || '').trim().toLowerCase();
  const amount = q.replace(/[$,]/g, '');
  return rows.filter(t => {
    if (filters.category && t.category !== filters.category) return false;
    if (filters.from && t.day < filters.from) return false;
    if (filters.to && t.day > filters.to) return false;
    if (!q) return true;
    if (/^\d+(\.\d{1,2})?$/.test(amount)) {
      const cents = Math.round(Number(amount) * 100);
      if (Math.abs(t.amountCents) === cents) return true;
    }
    return [t.description, t.memo, t.category].some(s => (s || '').toLowerCase().includes(q));
  });
}
