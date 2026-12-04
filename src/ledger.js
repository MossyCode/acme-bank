// The bank's rules. Every function here is pure: it takes a state and returns a new one.
// Amounts are signed cents from the customer's side: money in is positive, money out negative.
// A credit card's balance is negative when the customer owes money on it.
import { addDays, daysBetween, isValidDay } from './dates.js';
import { formatMoney } from './money.js';

export const MAX_SCHEDULE_DAYS = 365;
export const DAILY_TRANSFER_LIMIT_CENTS = 500000;

// Cents still allowed out of an account by transfers on a day: the limit, less posted
// outgoing transfers that day, less transfers scheduled from it for that day. Never below 0.
export function transferLimitLeft(state, accountId, day) {
  const posted = state.transactions.reduce((sum, t) => (
    t.accountId === accountId && t.day === day && t.kind === 'transfer' && t.status === 'posted' && t.amountCents < 0
      ? sum - t.amountCents : sum), 0);
  const scheduled = state.scheduled.reduce((sum, s) => (
    s.kind === 'transfer' && s.fromId === accountId && s.day === day ? sum + s.amountCents : sum), 0);
  return Math.max(0, DAILY_TRANSFER_LIMIT_CENTS - posted - scheduled);
}

export function accountById(state, id) {
  return state.accounts.find(a => a.id === id) || null;
}

export function payeeById(state, id) {
  return state.payees.find(p => p.id === id) || null;
}

// Posted balance: what has cleared.
export function balance(state, id) {
  const acct = accountById(state, id);
  if (!acct) return 0;
  return state.transactions.reduce(
    (sum, t) => (t.accountId === id && t.status === 'posted' ? sum + t.amountCents : sum),
    acct.openingCents);
}

// Available: posted balance less pending charges. For a card, the credit still available.
export function available(state, id) {
  const acct = accountById(state, id);
  if (!acct) return 0;
  const pending = state.transactions.reduce(
    (sum, t) => (t.accountId === id && t.status === 'pending' && t.amountCents < 0 ? sum + t.amountCents : sum), 0);
  const bal = balance(state, id) + pending;
  return acct.kind === 'credit' ? acct.creditLimitCents + bal : bal;
}

export function totalCash(state) {
  return state.accounts.filter(a => a.kind !== 'credit').reduce((s, a) => s + balance(state, a.id), 0);
}

export function totalOwed(state) {
  return state.accounts.filter(a => a.kind === 'credit').reduce((s, a) => s - balance(state, a.id), 0);
}

function nextSeq(state) {
  const seq = (state.seq || 1000) + 1;
  return { seq, confirmation: 'AB' + String(seq * 7919 % 1000000).padStart(6, '0') };
}

function checkWhen(day, today, errors) {
  if (!isValidDay(day)) errors.day = 'Choose a date.';
  else if (daysBetween(today, day) < 0) errors.day = 'Choose today or a later date.';
  else if (daysBetween(today, day) > MAX_SCHEDULE_DAYS) errors.day = 'Choose a date within the next year.';
}

// Returns {} when the transfer is allowed, otherwise { field: message }.
export function validateTransfer(state, req, today) {
  const errors = {};
  const from = accountById(state, req.fromId);
  const to = accountById(state, req.toId);
  if (!from) errors.fromId = 'Choose an account to transfer from.';
  else if (from.kind === 'credit') errors.fromId = "Transfers from a credit card aren't available.";
  if (!to) errors.toId = 'Choose an account to transfer to.';
  else if (from && from.id === to.id) errors.toId = 'Choose a different account.';
  if (!Number.isSafeInteger(req.amountCents) || req.amountCents <= 0) errors.amountCents = 'Enter an amount greater than $0.00.';
  checkWhen(req.day, today, errors);
  if (!errors.fromId && !errors.amountCents && !errors.day && req.day === today && req.amountCents > available(state, from.id)) {
    errors.amountCents = 'That is more than the available balance.';
  }
  if (!errors.toId && !errors.amountCents && to.kind === 'credit' && req.amountCents > -balance(state, to.id)) {
    errors.amountCents = 'That is more than the card balance.';
  }
  if (!errors.fromId && !errors.amountCents && !errors.day) {
    const left = transferLimitLeft(state, from.id, req.day);
    if (req.amountCents > left) {
      errors.amountCents = `That is more than the ${formatMoney(DAILY_TRANSFER_LIMIT_CENTS)} daily transfer limit. ${formatMoney(left)} is left for this day.`;
    }
  }
  return errors;
}

export function validatePayment(state, req, today) {
  const errors = {};
  const from = accountById(state, req.fromId);
  if (!from) errors.fromId = 'Choose an account to pay from.';
  else if (from.kind !== 'checking') errors.fromId = 'Pay bills from a checking account.';
  if (!payeeById(state, req.payeeId)) errors.payeeId = 'Choose who to pay.';
  if (!Number.isSafeInteger(req.amountCents) || req.amountCents <= 0) errors.amountCents = 'Enter an amount greater than $0.00.';
  checkWhen(req.day, today, errors);
  if (!errors.fromId && !errors.amountCents && !errors.day && req.day === today && req.amountCents > available(state, from.id)) {
    errors.amountCents = 'That is more than the available balance.';
  }
  return errors;
}

function postTransfer(state, req, confirmation, seq) {
  const from = accountById(state, req.fromId);
  const to = accountById(state, req.toId);
  const memo = (req.memo || '').trim();
  const out = {
    id: `t${seq}a`, accountId: from.id, day: req.day, status: 'posted', kind: 'transfer', category: 'Transfer',
    description: `Transfer to ${to.name} ••${to.last4}`, memo, amountCents: -req.amountCents, confirmation,
  };
  const inn = {
    id: `t${seq}b`, accountId: to.id, day: req.day, status: 'posted', kind: 'transfer', category: 'Transfer',
    description: to.kind === 'credit' ? `Payment from ${from.name} ••${from.last4}` : `Transfer from ${from.name} ••${from.last4}`,
    memo, amountCents: req.amountCents, confirmation,
  };
  return { ...state, transactions: [...state.transactions, out, inn] };
}

function postPayment(state, req, confirmation, seq) {
  const payee = payeeById(state, req.payeeId);
  const t = {
    id: `t${seq}p`, accountId: req.fromId, day: req.day, status: 'posted', kind: 'bill', category: payee.category,
    description: payee.name, memo: (req.memo || '').trim(), amountCents: -req.amountCents, confirmation,
  };
  return { ...state, transactions: [...state.transactions, t] };
}

function submit(state, kind, req, today) {
  const errors = kind === 'transfer' ? validateTransfer(state, req, today) : validatePayment(state, req, today);
  if (Object.keys(errors).length) return { ok: false, errors };
  const { seq, confirmation } = nextSeq(state);
  let next = { ...state, seq };
  if (req.day === today) {
    next = kind === 'transfer' ? postTransfer(next, req, confirmation, seq) : postPayment(next, req, confirmation, seq);
    return { ok: true, state: next, confirmation, scheduled: false };
  }
  const item = { id: `s${seq}`, kind, ...req, memo: (req.memo || '').trim(), confirmation };
  next.scheduled = [...next.scheduled, item];
  return { ok: true, state: next, confirmation, scheduled: true };
}

// req: { fromId, toId, amountCents, day, memo }. Today's transfers post now; later ones are scheduled.
export function transfer(state, req, today) {
  return submit(state, 'transfer', req, today);
}

// req: { fromId, payeeId, amountCents, day, memo }
export function payBill(state, req, today) {
  return submit(state, 'bill', req, today);
}

export function cancelScheduled(state, id) {
  return { ...state, scheduled: state.scheduled.filter(s => s.id !== id) };
}

// Posts every scheduled item that is due. One that would overdraw is kept back and marked.
export function runScheduled(state, today) {
  let next = { ...state, scheduled: [] };
  const due = [...state.scheduled].sort((a, b) => a.day.localeCompare(b.day));
  for (const item of due) {
    if (item.day > today) { next.scheduled.push(item); continue; }
    const seq = (next.seq || 1000) + 1;
    const req = { ...item, day: today };
    const errors = item.kind === 'transfer' ? validateTransfer(next, req, today) : validatePayment(next, req, today);
    if (Object.keys(errors).length) { next.scheduled.push({ ...item, failed: Object.values(errors)[0] }); continue; }
    next = { ...next, seq };
    next = item.kind === 'transfer' ? postTransfer(next, req, item.confirmation, seq) : postPayment(next, req, item.confirmation, seq);
  }
  return next;
}

export function upcoming(state, today, days = 30) {
  const until = addDays(today, days);
  return state.scheduled.filter(s => s.day <= until).sort((a, b) => a.day.localeCompare(b.day));
}

export function validatePayee(state, p) {
  const errors = {};
  const name = (p.name || '').trim();
  if (!name) errors.name = 'Enter the name on the bill.';
  else if (state.payees.some(x => x.name.toLowerCase() === name.toLowerCase())) errors.name = 'You already have a payee with this name.';
  if (!/^\d{4,17}$/.test(String(p.accountRef || '').replace(/[\s-]/g, ''))) errors.accountRef = 'Enter the account number on the bill (4 to 17 digits).';
  if (!p.category) errors.category = 'Choose a category.';
  return errors;
}

export function addPayee(state, p) {
  const errors = validatePayee(state, p);
  if (Object.keys(errors).length) return { ok: false, errors };
  const seq = (state.seq || 1000) + 1;
  const ref = String(p.accountRef).replace(/[\s-]/g, '');
  const payee = { id: `p${seq}`, name: p.name.trim(), category: p.category, last4: ref.slice(-4) };
  return { ok: true, state: { ...state, seq, payees: [...state.payees, payee] }, payee };
}
