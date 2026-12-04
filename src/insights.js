// Read-only views over the ledger: spending, history, search.
import { addDays, monthKey } from './dates.js';
import { accountById } from './ledger.js';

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
