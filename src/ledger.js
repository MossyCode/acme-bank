// The bank's rules. Every function here is pure: it takes a state and returns a new one.
// Amounts are signed cents from the customer's side: money in is positive, money out negative.
// A credit card's balance is negative when the customer owes money on it.
import { addDays, daysBetween, isValidDay, nextFirstAfter } from './dates.js';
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
    const check = { transfer: validateTransfer, loan: validateLoanPayment }[item.kind] || validatePayment;
    const errors = check(next, req, today);
    if (Object.keys(errors).length) { next.scheduled.push({ ...item, failed: Object.values(errors)[0] }); continue; }
    next = { ...next, seq };
    const post = { transfer: postTransfer, loan: postLoanPayment }[item.kind] || postPayment;
    next = post(next, req, item.confirmation, seq);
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

// ---------- Home loans (mortgages) ----------
// Loans live in state.loans, apart from state.accounts, so they are never cash and Move money can't reach them.

// Fixed annual rates (percent) by term in years. Shorter terms are cheaper.
export const HOME_LOAN_RATES = { 15: 5.5, 20: 5.875, 30: 6.25 };
export const MAX_DTI_PCT = 43; // U.S. qualified-mortgage limit
export const MIN_DOWN_PCT = 3;
const LOAN_TERMS = [15, 20, 30];

// Standard amortizing principal-and-interest payment, rounded to the cent.
export function monthlyPayment(principalCents, annualRatePct, termMonths) {
  if (!annualRatePct) return Math.round(principalCents / termMonths);
  const r = annualRatePct / 1200;
  return Math.round(principalCents * r / (1 - Math.pow(1 + r, -termMonths)));
}

// The one interest rule for a month, used by payments, schedules and the sample alike.
export function loanInterestCents(balanceCents, annualRatePct) {
  return Math.round(balanceCents * annualRatePct / 1200);
}

export function loanById(state, id) {
  return (state.loans || []).find(l => l.id === id) || null;
}

// Original principal less the principal in every payment made.
export function loanBalance(state, id) {
  const loan = loanById(state, id);
  if (!loan) return 0;
  return loan.originalPrincipalCents - (loan.payments || []).reduce((s, p) => s + p.principalCents, 0);
}

// What closes the loan this month: the balance plus this month's interest.
export function loanPayoffCents(state, id) {
  const loan = loanById(state, id);
  if (!loan) return 0;
  const bal = loanBalance(state, id);
  return bal + loanInterestCents(bal, loan.annualRatePct);
}

// app: { propertyValueCents, downPaymentCents, termYears, annualIncomeCents, monthlyDebtsCents }
export function validateLoanApplication(state, app, today) {
  const errors = {};
  const value = app.propertyValueCents, down = app.downPaymentCents;
  const okValue = Number.isSafeInteger(value) && value > 0;
  if (!okValue) errors.propertyValueCents = "Enter the home's price, more than $0.00.";
  if (!Number.isSafeInteger(down) || down < 0) errors.downPaymentCents = 'Enter your down payment.';
  else if (okValue && down * 100 < value * MIN_DOWN_PCT) errors.downPaymentCents = `The down payment must be at least ${MIN_DOWN_PCT}% of the price (${formatMoney(Math.ceil(value * MIN_DOWN_PCT / 100))}).`;
  else if (okValue && down >= value) errors.downPaymentCents = 'The down payment must be less than the price.';
  if (!LOAN_TERMS.includes(app.termYears)) errors.termYears = 'Choose a 15, 20 or 30 year term.';
  if (!Number.isSafeInteger(app.annualIncomeCents) || app.annualIncomeCents <= 0) errors.annualIncomeCents = 'Enter your yearly income before tax, more than $0.00.';
  if (!Number.isSafeInteger(app.monthlyDebtsCents) || app.monthlyDebtsCents < 0) errors.monthlyDebtsCents = 'Enter your monthly debt payments, or 0.';
  return errors;
}

// Validates, prices and decides an application, and saves it in state.applications.
export function applyForLoan(state, app, today) {
  const errors = validateLoanApplication(state, app, today);
  if (Object.keys(errors).length) return { ok: false, errors };
  const { seq, confirmation } = nextSeq(state);
  const loanAmountCents = app.propertyValueCents - app.downPaymentCents;
  const annualRatePct = HOME_LOAN_RATES[app.termYears];
  const termMonths = app.termYears * 12;
  const monthlyPaymentCents = monthlyPayment(loanAmountCents, annualRatePct, termMonths);
  const owed = monthlyPaymentCents + app.monthlyDebtsCents;
  const ltvPct = Math.round(loanAmountCents * 10000 / app.propertyValueCents) / 100;
  const dtiPct = Math.round(owed * 120000 / app.annualIncomeCents) / 100;
  // Whole-cent comparison of owed / (income / 12) <= 43%.
  const approved = owed * 1200 <= MAX_DTI_PCT * app.annualIncomeCents;
  const application = {
    id: `a${seq}`, day: today, confirmation,
    propertyValueCents: app.propertyValueCents, downPaymentCents: app.downPaymentCents, termYears: app.termYears,
    annualIncomeCents: app.annualIncomeCents, monthlyDebtsCents: app.monthlyDebtsCents,
    loanAmountCents, annualRatePct, termMonths, monthlyPaymentCents, ltvPct, dtiPct,
    status: approved ? 'approved' : 'declined',
    ...(approved ? {} : { reason: `Your debt-to-income ratio would be ${dtiPct.toFixed(1)}%. We can lend when it is ${MAX_DTI_PCT}% or less.` }),
  };
  return { ok: true, state: { ...state, seq, applications: [...(state.applications || []), application] }, application };
}

// The first payment is due on the first 1st at least 30 days away (30 to 61 days out).
export function firstLoanPaymentDay(today) {
  const d = addDays(today, 30);
  return d.endsWith('-01') ? d : nextFirstAfter(d);
}

// Turns an approved application into a loan, once.
export function acceptLoanOffer(state, applicationId, today) {
  const apps = state.applications || [];
  const app = apps.find(a => a.id === applicationId);
  if (!app) return { ok: false, errors: { application: 'That application was not found.' } };
  if (app.status !== 'approved') {
    return { ok: false, errors: { application: app.status === 'funded' ? 'This offer has already been accepted.' : 'Only an approved offer can be accepted.' } };
  }
  const seq = (state.seq || 1000) + 1;
  const loan = {
    id: `m${seq}`, type: 'mortgage', name: `${app.termYears}-year fixed mortgage`,
    last4: String(seq * 7919 % 10000).padStart(4, '0'),
    originalPrincipalCents: app.loanAmountCents, annualRatePct: app.annualRatePct, termMonths: app.termMonths,
    monthlyPaymentCents: app.monthlyPaymentCents, firstPaymentDay: firstLoanPaymentDay(today), fundedDay: today,
    applicationId: app.id, payments: [],
  };
  const applications = apps.map(a => (a.id === app.id ? { ...a, status: 'funded', loanId: loan.id } : a));
  return { ok: true, state: { ...state, seq, applications, loans: [...(state.loans || []), loan] }, loan, confirmation: app.confirmation };
}

// req: { loanId, fromId, amountCents, day, memo }. Not a transfer: the daily transfer limit does not apply.
export function validateLoanPayment(state, req, today) {
  const errors = {};
  const loan = loanById(state, req.loanId);
  const from = accountById(state, req.fromId);
  if (!loan) errors.loanId = 'Choose a loan to pay.';
  if (!from) errors.fromId = 'Choose an account to pay from.';
  else if (from.kind !== 'checking') errors.fromId = 'Pay your mortgage from a checking account.';
  if (!Number.isSafeInteger(req.amountCents) || req.amountCents <= 0) errors.amountCents = 'Enter an amount greater than $0.00.';
  else if (loan) {
    const payoff = loanPayoffCents(state, loan.id);
    const min = Math.min(loan.monthlyPaymentCents, payoff);
    if (loanBalance(state, loan.id) <= 0) errors.amountCents = 'This loan is paid off.';
    else if (req.amountCents < min) errors.amountCents = `Pay at least the monthly payment of ${formatMoney(min)}.`;
    else if (req.amountCents > payoff) errors.amountCents = `That is more than the ${formatMoney(payoff)} payoff amount.`;
  }
  checkWhen(req.day, today, errors);
  if (!errors.fromId && !errors.amountCents && !errors.day && req.day === today && req.amountCents > available(state, from.id)) {
    errors.amountCents = 'That is more than the available balance.';
  }
  return errors;
}

// Interest for the month first, by the shared rule; the rest (including any extra) is principal.
function postLoanPayment(state, req, confirmation, seq) {
  const loan = loanById(state, req.loanId);
  const interestCents = loanInterestCents(loanBalance(state, loan.id), loan.annualRatePct);
  const principalCents = req.amountCents - interestCents;
  const t = {
    id: `t${seq}m`, accountId: req.fromId, day: req.day, status: 'posted', kind: 'loan', category: 'Housing',
    description: `${loan.name} ••${loan.last4}`, memo: (req.memo || '').trim(), amountCents: -req.amountCents,
    loanId: loan.id, confirmation,
  };
  const payment = { day: req.day, amountCents: req.amountCents, interestCents, principalCents, confirmation };
  const loans = state.loans.map(l => (l.id === loan.id ? { ...l, payments: [...(l.payments || []), payment] } : l));
  return { ...state, loans, transactions: [...state.transactions, t] };
}

// Today's payment posts now; a later one is scheduled (kind 'loan') and posts through runScheduled.
export function payLoan(state, req, today) {
  const errors = validateLoanPayment(state, req, today);
  if (Object.keys(errors).length) return { ok: false, errors };
  const { seq, confirmation } = nextSeq(state);
  const next = { ...state, seq };
  if (req.day === today) return { ok: true, state: postLoanPayment(next, req, confirmation, seq), confirmation, scheduled: false };
  const item = {
    id: `s${seq}`, kind: 'loan', loanId: req.loanId, fromId: req.fromId, amountCents: req.amountCents, day: req.day,
    memo: (req.memo || '').trim(), confirmation,
  };
  return { ok: true, state: { ...next, scheduled: [...next.scheduled, item] }, confirmation, scheduled: true };
}
