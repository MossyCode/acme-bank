// Wires the views to the ledger: routing, forms, saving.
import { localDay } from './dates.js';
import { parseAmount } from './money.js';
import { transfer, payBill, runScheduled, cancelScheduled, addPayee, applyForLoan, acceptLoanOffer, payLoan, loanById } from './ledger.js';
import { cashHistory, amortizationSchedule } from './insights.js';
import { makeSample } from './sample.js';
import { drawCash, drawLoan } from './chart.js';
import { viewOverview, viewAccount, viewActivity, viewTransfer, viewPay, viewLoans, viewLoanApply } from './views.js';

const STORE_KEY = 'acme-bank:v1';

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function save(state) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* private window: keep going */ }
}

function freshForms(today) {
  return {
    transfer: { step: 'edit', fromId: 'chk', toId: '', amount: '', day: today, memo: '', errors: {} },
    pay: { step: 'edit', payeeId: '', fromId: 'chk', amount: '', day: today, memo: '', errors: {} },
    loanPay: { step: 'edit', fromId: 'chk', amount: '', day: today, memo: '', errors: {} },
    loanApply: { step: 'edit', value: '', down: '', term: '30', income: '', debts: '', errors: {} },
  };
}

// Whole-dollar or cents amount a person typed; "0" is allowed (for debts). Returns { cents } or { error }.
function parseLoanAmount(text) {
  if (/^\s*\$?0*(\.0{0,2})?\s*$/.test(String(text ?? '')) && /0/.test(String(text ?? ''))) return { cents: 0 };
  return parseAmount(text);
}

export function start(root = document) {
  const today = localDay();
  const saved = loadSaved();
  // Untouched sample data is rebuilt each day so its dates stay current; your own changes are kept.
  let state = saved && saved.version === 1 && (saved.touched || saved.builtOn === today) ? saved : { ...makeSample(today), builtOn: today };
  state = { ...state, loans: state.loans || [], applications: state.applications || [] };
  state = runScheduled(state, today);
  save(state);

  const ui = { route: 'overview', openTx: null, confirmCancel: null, newPayee: null, loanId: null, loanExtra: '200', loanHistoryAll: false,
    filters: { query: '', category: '', range: '90' }, ...freshForms(today) };
  const main = root.getElementById('main');
  let toastTimer;

  const commit = next => { state = { ...next, touched: true }; save(state); };
  const toast = text => {
    const el = root.getElementById('toast');
    el.textContent = text; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
  };

  function route() {
    const h = (location.hash || '#overview').slice(1);
    return /^(overview|activity|transfer|pay|loans|loan-apply|account-[a-z0-9]+)$/.test(h) ? h : 'overview';
  }

  function render({ keepFocus } = {}) {
    ui.route = route();
    const active = ui.route.startsWith('account-') ? 'activity' : ui.route === 'loan-apply' ? 'loans' : ui.route;
    root.querySelectorAll('[data-nav]').forEach(a => {
      if (a.dataset.nav === active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const focusId = keepFocus && root.activeElement?.id;
    const caret = focusId && root.activeElement.selectionStart;
    if (ui.route === 'overview') {
      ui.cashHistory = cashHistory(state, today, 90);
      main.innerHTML = viewOverview(state, ui, today, new Date().getHours());
      drawCash(root.getElementById('cash-fig'), ui.cashHistory, today);
    } else if (ui.route === 'activity') main.innerHTML = viewActivity(state, ui, today);
    else if (ui.route === 'transfer') main.innerHTML = viewTransfer(state, ui, today);
    else if (ui.route === 'pay') main.innerHTML = viewPay(state, ui, today);
    else if (ui.route === 'loans') {
      main.innerHTML = viewLoans(state, ui, today);
      const fig = root.getElementById('loan-fig');
      const loan = loanById(state, ui.loanId) || state.loans[0];
      if (fig && loan) drawLoan(fig, amortizationSchedule(loan), today);
    } else if (ui.route === 'loan-apply') main.innerHTML = viewLoanApply(state, ui, today);
    else main.innerHTML = viewAccount(state, ui, today, ui.route.slice(8));
    document.title = { overview: 'Acme Bank', activity: 'Activity · Acme Bank', transfer: 'Move money · Acme Bank', pay: 'Pay a bill · Acme Bank',
      loans: 'Home loans · Acme Bank', 'loan-apply': 'Apply for a home loan · Acme Bank' }[ui.route] || 'Account · Acme Bank';
    if (focusId) {
      const el = root.getElementById(focusId);
      if (el) { el.focus(); if (caret != null && el.setSelectionRange) el.setSelectionRange(caret, caret); }
    }
  }

  function formData(form) {
    return Object.fromEntries(new FormData(form).entries());
  }

  function submitTransfer(form) {
    const d = formData(form);
    const f = ui.transfer;
    Object.assign(f, { fromId: d.fromId, toId: d.toId, amount: d.amount, day: d.day, memo: d.memo });
    const amt = parseAmount(d.amount);
    const probe = transfer(state, { fromId: d.fromId, toId: d.toId, amountCents: amt.cents ?? 0, day: d.day, memo: d.memo }, today);
    const errors = probe.ok ? {} : { ...probe.errors };
    if (amt.error) errors.amountCents = amt.error;
    f.errors = errors;
    if (!Object.keys(errors).length) { f.amountCents = amt.cents; f.step = 'review'; }
    render();
    focusFirstError();
  }

  function submitPay(form) {
    const d = formData(form);
    const f = ui.pay;
    Object.assign(f, { payeeId: d.payeeId, fromId: d.fromId, amount: d.amount, day: d.day, memo: d.memo });
    const amt = parseAmount(d.amount);
    const probe = payBill(state, { fromId: d.fromId, payeeId: d.payeeId, amountCents: amt.cents ?? 0, day: d.day, memo: d.memo }, today);
    const errors = probe.ok ? {} : { ...probe.errors };
    if (amt.error) errors.amountCents = amt.error;
    f.errors = errors;
    if (!Object.keys(errors).length) { f.amountCents = amt.cents; f.step = 'review'; }
    render();
    focusFirstError();
  }

  function currentLoan() {
    return loanById(state, ui.loanId) || state.loans[0] || null;
  }

  function submitLoanPay(form) {
    const d = formData(form);
    const f = ui.loanPay;
    const loan = currentLoan();
    Object.assign(f, { fromId: d.fromId, amount: d.amount, day: d.day, memo: d.memo });
    const amt = parseAmount(d.amount);
    const probe = payLoan(state, { loanId: loan?.id, fromId: d.fromId, amountCents: amt.cents ?? 0, day: d.day, memo: d.memo }, today);
    const errors = probe.ok ? {} : { ...probe.errors };
    if (amt.error) errors.amountCents = amt.error;
    f.errors = errors;
    if (!Object.keys(errors).length) { f.amountCents = amt.cents; f.loanId = loan.id; f.step = 'review'; }
    render();
    focusFirstError();
  }

  function submitLoanApply(form) {
    const d = formData(form);
    const f = ui.loanApply;
    Object.assign(f, { value: d.value, down: d.down, term: d.term, income: d.income, debts: d.debts });
    const amounts = { propertyValueCents: parseAmount(d.value), downPaymentCents: parseLoanAmount(d.down),
      annualIncomeCents: parseAmount(d.income), monthlyDebtsCents: parseLoanAmount(d.debts) };
    const app = { termYears: Number(d.term) };
    for (const [k, v] of Object.entries(amounts)) app[k] = v.cents ?? -1;
    const r = applyForLoan(state, app, today);
    const errors = r.ok ? {} : { ...r.errors };
    for (const [k, v] of Object.entries(amounts)) if (v.error) errors[k] = v.error;
    f.errors = errors;
    if (!Object.keys(errors).length) {
      commit(r.state);
      Object.assign(f, { step: 'decision', applicationId: r.application.id });
    }
    render();
    focusFirstError();
  }

  function focusFirstError() {
    const bad = main.querySelector('.field.bad input, .field.bad select');
    if (bad) bad.focus();
  }

  root.addEventListener('submit', ev => {
    const form = ev.target.closest('form[data-form]');
    if (!form) return;
    ev.preventDefault();
    if (form.dataset.form === 'transfer') submitTransfer(form);
    else if (form.dataset.form === 'pay') submitPay(form);
    else if (form.dataset.form === 'loan-pay') submitLoanPay(form);
    else if (form.dataset.form === 'loan-apply') submitLoanApply(form);
    else if (form.dataset.form === 'payee') {
      const d = formData(form);
      const r = addPayee(state, d);
      if (!r.ok) { ui.newPayee = { ...d, errors: r.errors }; render(); focusFirstError(); return; }
      commit(r.state);
      ui.newPayee = null;
      ui.pay.payeeId = r.payee.id;
      render();
      toast(`${r.payee.name} added. You can pay them now.`);
    }
  });

  root.addEventListener('change', ev => {
    if (ev.target.id !== 't-from') return;
    const form = ev.target.closest('form[data-form="transfer"]');
    if (!form) return;
    const d = formData(form);
    Object.assign(ui.transfer, { fromId: d.fromId, toId: d.toId, amount: d.amount, day: d.day, memo: d.memo });
    render();
  });

  root.addEventListener('input', ev => {
    if (ev.target.dataset?.input === 'loan-extra') {
      ui.loanExtra = ev.target.value;
      const out = main.querySelector('[data-testid=loan-whatif]');
      // Re-render only the read-out so the box keeps focus and caret.
      const tmp = document.createElement('div');
      tmp.innerHTML = viewLoans(state, ui, today);
      const fresh = tmp.querySelector('[data-testid=loan-whatif]');
      if (out && fresh) out.innerHTML = fresh.innerHTML;
      return;
    }
    const form = ev.target.closest('form[data-form="filters"]');
    if (!form) return;
    const d = formData(form);
    ui.filters = { query: d.query || '', category: d.category || '', range: d.range || '90' };
    ui.openTx = null;
    render({ keepFocus: true });
  });

  root.addEventListener('click', ev => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const act = el.dataset.action;
    const id = el.dataset.id;
    if (act === 'tx') { ui.openTx = ui.openTx === id ? null : id; render(); root.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus(); }
    else if (act === 'transfer-edit') { ui.transfer.step = 'edit'; render(); }
    else if (act === 'pay-edit') { ui.pay.step = 'edit'; render(); }
    else if (act === 'transfer-confirm') {
      const f = ui.transfer;
      const r = transfer(state, { fromId: f.fromId, toId: f.toId, amountCents: f.amountCents, day: f.day, memo: f.memo }, today);
      if (!r.ok) { f.errors = r.errors; f.step = 'edit'; render(); return; }
      commit(r.state);
      Object.assign(f, { step: 'done', confirmation: r.confirmation, scheduled: r.scheduled });
      render();
    } else if (act === 'pay-confirm') {
      const f = ui.pay;
      const r = payBill(state, { fromId: f.fromId, payeeId: f.payeeId, amountCents: f.amountCents, day: f.day, memo: f.memo }, today);
      if (!r.ok) { f.errors = r.errors; f.step = 'edit'; render(); return; }
      commit(r.state);
      Object.assign(f, { step: 'done', confirmation: r.confirmation, scheduled: r.scheduled });
      render();
    } else if (act === 'transfer-again') { ui.transfer = freshForms(today).transfer; render(); }
    else if (act === 'pay-again') { ui.pay = freshForms(today).pay; render(); }
    else if (act === 'loan-pay-edit') { ui.loanPay.step = 'edit'; render(); }
    else if (act === 'loan-pay-again') { ui.loanPay = freshForms(today).loanPay; render(); }
    else if (act === 'loan-pay-confirm') {
      const f = ui.loanPay;
      const r = payLoan(state, { loanId: f.loanId, fromId: f.fromId, amountCents: f.amountCents, day: f.day, memo: f.memo }, today);
      if (!r.ok) { f.errors = r.errors; f.step = 'edit'; render(); return; }
      commit(r.state);
      Object.assign(f, { step: 'done', confirmation: r.confirmation, scheduled: r.scheduled });
      render();
    } else if (act === 'loan-pick') { ui.loanId = id; ui.loanPay = freshForms(today).loanPay; ui.loanHistoryAll = false; render(); }
    else if (act === 'loan-history-all') { ui.loanHistoryAll = true; render(); }
    else if (act === 'loan-apply-edit') { ui.loanApply.step = 'edit'; render(); }
    else if (act === 'loan-apply-again') { ui.loanApply = freshForms(today).loanApply; render(); }
    else if (act === 'loan-accept') {
      const f = ui.loanApply;
      const r = acceptLoanOffer(state, f.applicationId, today);
      if (!r.ok) { toast(Object.values(r.errors)[0]); return; }
      commit(r.state);
      ui.loanId = r.loan.id;
      f.step = 'done';
      render();
    }
    else if (act === 'payee-new') { ui.newPayee = { name: '', accountRef: '', category: '' }; render(); root.getElementById('n-name')?.focus(); }
    else if (act === 'payee-cancel') { ui.newPayee = null; render(); }
    else if (act === 'cancel') { ui.confirmCancel = id; render(); }
    else if (act === 'cancel-no') { ui.confirmCancel = null; render(); }
    else if (act === 'cancel-yes') { commit(cancelScheduled(state, id)); ui.confirmCancel = null; render(); toast('Cancelled. Nothing will be sent.'); }
    else if (act === 'reset') {
      state = { ...makeSample(today), builtOn: today };
      save(state);
      Object.assign(ui, freshForms(today), { openTx: null, confirmCancel: null, newPayee: null, loanId: null, loanHistoryAll: false });
      render();
      toast('Sample data reset.');
    }
  });

  window.addEventListener('hashchange', () => {
    ui.openTx = null; ui.confirmCancel = null;
    render();
    main.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });

  render();
  return { getState: () => state };
}
