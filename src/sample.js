// Realistic sample customer, built relative to today so the app always looks current.
// Every name here is made up.
import { addDays, addMonths, parseDay, localDay } from './dates.js';
import { monthlyPayment, loanInterestCents } from './ledger.js';

const HISTORY_DAYS = 120;

// Jordan's home: a 30-year fixed mortgage from mid-2023 (fixed dates, so it doesn't drift between visits).
// One payment on every 1st from the first payment day through today, split by the shared interest rule,
// so the balance always matches the amortization schedule to the cent.
function sampleMortgage(today) {
  const loan = {
    id: 'm1', type: 'mortgage', name: 'Home Mortgage', last4: '6604',
    originalPrincipalCents: 52000000, annualRatePct: 6.375, termMonths: 360, firstPaymentDay: '2023-07-01',
  };
  loan.monthlyPaymentCents = monthlyPayment(loan.originalPrincipalCents, loan.annualRatePct, loan.termMonths);
  const payments = [];
  let bal = loan.originalPrincipalCents;
  for (let k = 0; k < loan.termMonths; k++) {
    const day = addMonths(loan.firstPaymentDay, k);
    if (day > today) break;
    const interestCents = loanInterestCents(bal, loan.annualRatePct);
    const principalCents = loan.monthlyPaymentCents - interestCents;
    bal -= principalCents;
    payments.push({ day, amountCents: loan.monthlyPaymentCents, interestCents, principalCents, confirmation: 'AB' + String(660000 + k).slice(-6) });
  }
  return { ...loan, payments };
}

function rng(seed) {
  let s = seed;
  return () => (s = s * 16807 % 2147483647) / 2147483647;
}

export function makeSample(today) {
  const rand = rng(424242);
  const between = (lo, hi) => Math.round(lo + rand() * (hi - lo));
  const pick = list => list[Math.floor(rand() * list.length)];
  const tx = [];
  let n = 0;
  const add = (accountId, day, description, category, amountCents, extra = {}) => {
    tx.push({ id: `h${++n}`, accountId, day, description, category, amountCents, status: 'posted', kind: 'card', memo: '', ...extra });
  };
  const pair = (fromId, toId, day, cents, outText, inText, category = 'Transfer') => {
    const confirmation = 'AB' + String(100000 + n * 37).slice(-6);
    add(fromId, day, outText, category, -cents, { kind: 'transfer', confirmation });
    add(toId, day, inText, category, cents, { kind: 'transfer', confirmation });
  };

  const mortgage = sampleMortgage(today);
  const start = addDays(today, -HISTORY_DAYS);
  // Paydays: every other Friday, anchored to a fixed Friday so they don't move between visits.
  const anchor = '2026-01-02';
  for (let i = 0; i <= HISTORY_DAYS; i++) {
    const day = addDays(start, i);
    const date = parseDay(day);
    const dom = date.getDate();
    const dow = date.getDay();
    const weeks = Math.round((parseDay(day) - parseDay(anchor)) / 86400000);

    if (dow === 5 && ((weeks % 14) + 14) % 14 === 0) {
      add('chk', day, 'Halverson Design Co. payroll', 'Income', 341218, { kind: 'deposit' });
      pair('chk', 'sav', day, 50000, 'Transfer to High-Yield Savings ••7730', 'Transfer from Everyday Checking ••4821');
    }
    if (dom === 1) {
      const p = mortgage.payments.find(x => x.day === day);
      if (p) add('chk', day, `${mortgage.name} ••${mortgage.last4}`, 'Housing', -p.amountCents, { kind: 'loan', loanId: mortgage.id, confirmation: p.confirmation });
    }
    if (dom === 8) add('chk', day, 'Lumen Fiber Internet', 'Utilities', -6500, { kind: 'bill' });
    if (dom === 12) add('chk', day, 'City Power & Light', 'Utilities', -between(8400, 13200), { kind: 'bill' });
    if (dom === 20) add('chk', day, 'Bay Water District', 'Utilities', -between(3900, 5600), { kind: 'bill' });
    if (dom === 5) add('crd', day, 'Streamly', 'Subscriptions', -1599);
    if (dom === 17) add('crd', day, 'Tunebox Music', 'Subscriptions', -1099);
    if (dom === 23) add('crd', day, 'CloudVault Storage', 'Subscriptions', -299);
    if (dom === 15) add('crd', day, 'Westbrook Auto Insurance', 'Transport', -11842);
    if (dom === 22) {
      // Pay the card from checking: roughly last month's spending.
      pair('chk', 'crd', day, between(118000, 164000), 'Payment to Acme Rewards Card ••0392', 'Payment from Everyday Checking ••4821');
    }
    if (dom === 28) add('sav', day, 'Interest paid', 'Income', between(5800, 6600), { kind: 'interest' });

    // Everyday card spending.
    if (rand() < 0.62) add('crd', day, 'Corner Coffee', 'Dining', -between(425, 780));
    if (dow === 0 || dow === 3 || rand() < 0.12) add('crd', day, 'Green Basket Market', 'Groceries', -between(3800, 16400));
    if (rand() < 0.22) add('crd', day, pick(['Saffron Kitchen', 'Harbor Noodle Bar', 'Lantern Taqueria', 'Olive & Ash']), 'Dining', -between(1800, 7200));
    if (rand() < 0.18) add('crd', day, pick(['Bay Transit reload', 'QuickRide']), 'Transport', -between(1200, 4000));
    if (rand() < 0.07) add('crd', day, pick(['Northline Outfitters', 'Pagekeeper Books', 'Hearth & Home Goods']), 'Shopping', -between(2400, 18800));
    if (rand() < 0.04) add('crd', day, 'Riverside Pharmacy', 'Health', -between(900, 4600));
    if (rand() < 0.035) add('crd', day, 'Grand Lake Cinema', 'Entertainment', -between(1600, 3800));
    if (dow === 6 && rand() < 0.3) add('chk', day, 'ATM withdrawal', 'Other', -pick([4000, 6000, 10000]), { kind: 'atm' });
  }
  // The newest card charges haven't cleared yet.
  add('crd', today, 'Green Basket Market', 'Groceries', -8734, { status: 'pending' });
  add('crd', today, 'Corner Coffee', 'Dining', -565, { status: 'pending' });
  add('crd', addDays(today, -1), 'Lantern Taqueria', 'Dining', -3412, { status: 'pending' });

  const accounts = [
    { id: 'chk', kind: 'checking', name: 'Everyday Checking', last4: '4821', target: 624031 },
    { id: 'sav', kind: 'savings', name: 'High-Yield Savings', last4: '7730', target: 1852466, apy: 4.1 },
    { id: 'crd', kind: 'credit', name: 'Acme Rewards Card', last4: '0392', target: -138042, creditLimitCents: 1200000 },
  ].map(({ target, ...a }) => {
    const posted = tx.reduce((s, t) => (t.accountId === a.id && t.status === 'posted' ? s + t.amountCents : s), 0);
    return { ...a, openingCents: target - posted };
  });

  const payees = [
    { id: 'p2', name: 'City Power & Light', category: 'Utilities', last4: '5518' },
    { id: 'p3', name: 'Bay Water District', category: 'Utilities', last4: '0067' },
    { id: 'p4', name: 'Lumen Fiber Internet', category: 'Utilities', last4: '8830' },
    { id: 'p5', name: 'Westbrook Auto Insurance', category: 'Transport', last4: '2291' },
  ];

  const next1st = (() => { const d = parseDay(today); return localDay(new Date(d.getFullYear(), d.getMonth() + 1, 1)); })();
  const scheduled = [
    { id: 's1', kind: 'loan', loanId: mortgage.id, fromId: 'chk', amountCents: mortgage.monthlyPaymentCents, day: next1st, memo: 'Mortgage', confirmation: 'AB604117' },
    { id: 's2', kind: 'transfer', fromId: 'chk', toId: 'sav', amountCents: 25000, day: addDays(today, 3), memo: 'Holiday fund', confirmation: 'AB604254' },
  ];

  return {
    version: 1,
    customer: { first: 'Jordan', last: 'Rivera', since: 2019 },
    accounts, payees, scheduled, transactions: tx, loans: [mortgage], applications: [], seq: 2000,
  };
}

// ---- Which demo data a visitor sees on load ----
// The sample fingerprint is a hash of what the sample builder produces on fixed reference days, so any
// change to the sample's content or shape changes it on its own (no version to bump by hand), while the
// day the app is opened never does. Two days in different months and on different weekdays, both after
// the mortgage's first payment.
const FINGERPRINT_DAYS = ['2026-01-15', '2026-06-30'];
const fingerprintCache = new Map();

// Two 32-bit FNV-1a passes with different seeds -> 16 hex characters. Same result in Node and the browser.
function fnv1a64(text) {
  let a = 0x811c9dc5;
  let b = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x01000193);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

export function sampleFingerprint(build = makeSample) {
  if (!fingerprintCache.has(build)) {
    fingerprintCache.set(build, fnv1a64(FINGERPRINT_DAYS.map(d => JSON.stringify(build(d))).join('|')));
  }
  return fingerprintCache.get(build);
}

// Saved data is kept only when it belongs to the current sample (same fingerprint) and is either the
// person's own work (touched) or was built today; everything else gets today's fresh sample.
// The sample's `version` field is never read here.
export function restoreDemo(saved, today, build = makeSample) {
  const fingerprint = sampleFingerprint(build);
  const fresh = () => ({ ...build(today), builtOn: today, fingerprint });
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return fresh();
  if (saved.fingerprint !== fingerprint) return fresh();
  if (saved.touched || saved.builtOn === today) return saved;
  return fresh();
}
