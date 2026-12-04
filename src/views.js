// Each view returns HTML for the main area. Anything a person typed is escaped with esc().
import { formatMoney } from './money.js';
import { formatDay, formatLongDay, monthKey, monthName, addDays } from './dates.js';
import {
  accountById, payeeById, balance, available, totalCash, totalOwed, upcoming, MAX_SCHEDULE_DAYS,
  transferLimitLeft, DAILY_TRANSFER_LIMIT_CENTS, loanById, loanPayoffCents, HOME_LOAN_RATES, MAX_DTI_PCT,
} from './ledger.js';
import {
  spendingByCategory, monthSummary, activity, filterRows, CATEGORIES, loanSummary, amortizationByYear,
  extraPaymentSavings,
} from './insights.js';
import { ICONS, accountIcon } from './icons.js';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const KIND_LABEL = { checking: 'Checking', savings: 'Savings', credit: 'Credit card' };

function greeting(hour) {
  return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

function accountRow(state, a) {
  const bal = balance(state, a.id);
  if (a.kind === 'credit') {
    const owed = -bal;
    const used = Math.min(100, Math.round((owed / a.creditLimitCents) * 100));
    return `<a class="acct" href="#account-${a.id}">
      <span class="ic">${accountIcon(a.kind)}</span>
      <span><b>${esc(a.name)}</b><small>${KIND_LABEL[a.kind]} ••${esc(a.last4)}</small>
        <div class="meter" title="${used}% of your limit used"><i style="width:${used}%"></i></div>
        <small>${formatMoney(available(state, a.id))} available</small></span>
      <span class="amt num">${formatMoney(owed)}<small>owed</small></span></a>`;
  }
  const extra = a.kind === 'savings' ? `${a.apy.toFixed(2)}% APY` : `${formatMoney(available(state, a.id))} available`;
  return `<a class="acct" href="#account-${a.id}">
    <span class="ic">${accountIcon(a.kind)}</span>
    <span><b>${esc(a.name)}</b><small>${KIND_LABEL[a.kind]} ••${esc(a.last4)}</small></span>
    <span class="amt num">${formatMoney(bal)}<small>${extra}</small></span></a>`;
}

function txRow(state, t, today, ui, showAccount) {
  const open = ui.openTx === t.id;
  const acct = accountById(state, t.accountId);
  const tags = t.status === 'pending' ? '<span class="tag pending">Pending</span>' : '';
  const sub = showAccount ? `${esc(t.category)} · ${esc(acct.name)}` : esc(t.category);
  const running = t.runningCents == null ? null : acct.kind === 'credit' ? -t.runningCents : t.runningCents;
  const bal = running == null ? '' : `<small class="bal" title="Balance after this">${formatMoney(running)}${acct.kind === 'credit' ? ' owed' : ''}</small>`;
  const row = `<li><button class="row${open ? ' open' : ''}" data-action="tx" data-id="${esc(t.id)}" aria-expanded="${open}">
    <span class="day">${formatDay(t.day, today)}</span>
    <span><b>${esc(t.description)}${tags}</b><small>${sub}</small></span>
    <span class="amt num${t.amountCents > 0 ? ' in' : ''}">${formatMoney(t.amountCents, { signed: true })}${bal}</span></button>`;
  if (!open) return row + '</li>';
  const facts = [
    ['Date', formatLongDay(t.day)], ['Account', `${acct.name} ••${acct.last4}`], ['Category', t.category],
    ['Status', t.status === 'pending' ? 'Pending: not yet cleared' : 'Posted'],
  ];
  if (t.memo) facts.push(['Memo', t.memo]);
  if (t.confirmation) facts.push(['Confirmation', t.confirmation]);
  return `${row}<dl class="detail">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></li>`;
}

function upcomingList(state, today, items, { cancel = false, ui = {} } = {}) {
  if (!items.length) return '<p class="empty">Nothing scheduled.</p>';
  return `<ul class="sched">${items.map(s => {
    const to = s.kind === 'bill' ? payeeById(state, s.payeeId)?.name : s.kind === 'loan' ? loanById(state, s.loanId)?.name : accountById(state, s.toId)?.name;
    const from = accountById(state, s.fromId);
    const what = { bill: 'Bill payment', loan: 'Mortgage payment' }[s.kind] || 'Transfer';
    const fail = s.failed ? `<span class="tag fail">Not sent: ${esc(s.failed)}</span>` : '';
    const ask = cancel && ui.confirmCancel === s.id
      ? `<div class="ask">Cancel this ${what.toLowerCase()}? <button class="btn small danger" data-action="cancel-yes" data-id="${esc(s.id)}">Yes, cancel it</button><button class="btn small quiet" data-action="cancel-no">Keep it</button></div>`
      : '';
    const btn = cancel && !ask ? `<button class="link" data-action="cancel" data-id="${esc(s.id)}">Cancel</button>` : (cancel ? '<span></span>' : '');
    return `<li><span><b>${esc(to || 'Unknown')}${fail}</b><small>${what} from ${esc(from?.name)} · ${formatDay(s.day, today)}${s.memo ? ' · ' + esc(s.memo) : ''}</small></span>
      <span class="num">${formatMoney(s.amountCents)}</span>${btn}${ask}</li>`;
  }).join('')}</ul>`;
}

export function viewOverview(state, ui, today, hour) {
  const month = monthKey(today);
  const sum = monthSummary(state, month);
  const spend = spendingByCategory(state, month);
  const max = spend[0]?.cents || 1;
  // 11 rows keeps the left column (cash + activity) about as tall as the right (accounts, loans, month, coming up).
  const recent = activity(state).slice(0, 11);
  const monthStart = ui.cashHistory?.find(p => p.day === `${month}-01`) || ui.cashHistory?.[0];
  const change = monthStart ? totalCash(state) - monthStart.cents : 0;
  return `
  <div class="top"><div><h1>${greeting(hour)}, ${esc(state.customer.first)}</h1>
    <p class="sub">${formatLongDay(today)}</p></div>
    <div class="btns"><a class="btn" href="#transfer" style="display:inline-grid;place-items:center;text-decoration:none">Move money</a><a class="btn quiet" href="#pay" style="display:inline-grid;place-items:center;text-decoration:none">Pay a bill</a></div></div>
  <div class="grid ov">
    <div class="stack ov-main">
    <section class="hero ov-hero" aria-label="Cash">
      <div><div class="label">Cash in checking and savings</div>
        <div class="big num" data-testid="total-cash">${formatMoney(totalCash(state))}</div>
        <div class="delta">${formatMoney(change, { signed: true })} since ${monthName(month)} 1 · ${formatMoney(totalOwed(state))} owed on cards</div></div>
      <div class="fig" id="cash-fig"></div>
    </section>
    <section class="panel ov-recent"><header><h2>Recent activity</h2><a href="#activity">See all</a></header>
      <ul class="rows">${recent.map(t => txRow(state, t, today, ui, true)).join('')}</ul></section>
    </div>
    <div class="stack ov-side">
    <div class="stack ov-accts">
    <section class="panel"><header><h2>Accounts</h2><a href="#activity">All activity</a></header>
      <div class="accts">${state.accounts.map(a => accountRow(state, a)).join('')}</div></section>
    ${overviewLoans(state, today)}
    </div>
    <div class="stack side-two ov-more">
      <section class="panel"><header><h2>${monthName(month)} so far</h2></header>
        <div class="facts sum"><div><small>In</small><b class="num in">${formatMoney(sum.inCents)}</b></div>
          <div><small>Spent</small><b class="num">${formatMoney(sum.outCents)}</b></div>
          <div><small>Net</small><b class="num">${formatMoney(sum.netCents, { signed: true })}</b></div></div>
        ${spend.length ? `<ul class="bars">${spend.slice(0, 6).map(r => `<li><span>${esc(r.category)}</span><span class="num">${formatMoney(r.cents)}</span><span class="track"><i style="width:${Math.max(2, Math.round(r.cents / max * 100))}%"></i></span></li>`).join('')}</ul>` : '<p class="empty">No spending yet this month.</p>'}
      </section>
      <section class="panel"><header><h2>Coming up</h2><a href="#pay">Manage</a></header>
        ${upcomingList(state, today, upcoming(state, today, 30))}</section>
    </div>
    </div>
  </div>`;
}

function accountTabs(state, current) {
  const tabs = [['activity', 'All accounts'], ...state.accounts.map(a => [`account-${a.id}`, a.name])];
  return `<nav class="tabs" aria-label="Accounts">${tabs.map(([h, n]) => `<a href="#${h}"${h === current ? ' aria-current="page"' : ''}>${esc(n)}</a>`).join('')}</nav>`;
}

function filterBar(ui) {
  const f = ui.filters;
  return `<form class="filters" data-form="filters" role="search">
    <input type="search" id="f-query" name="query" placeholder="Search by name, category or amount" value="${esc(f.query)}" aria-label="Search activity">
    <select id="f-category" name="category" aria-label="Category"><option value="">All categories</option>${CATEGORIES.map(c => `<option${c === f.category ? ' selected' : ''}>${c}</option>`).join('')}</select>
    <select id="f-range" name="range" aria-label="Date range">${[['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All dates']].map(([v, n]) => `<option value="${v}"${v === f.range ? ' selected' : ''}>${n}</option>`).join('')}</select>
  </form>`;
}

function filtered(rows, ui, today) {
  const f = ui.filters;
  const from = f.range === 'all' ? '' : addDays(today, -Number(f.range));
  return filterRows(rows, { query: f.query, category: f.category, from });
}

export function viewAccount(state, ui, today, id) {
  const a = accountById(state, id);
  if (!a) return viewActivity(state, ui, today);
  const bal = balance(state, a.id);
  const heads = a.kind === 'credit'
    ? [['Balance owed', formatMoney(-bal)], ['Available credit', formatMoney(available(state, a.id))], ['Credit limit', formatMoney(a.creditLimitCents)]]
    : [['Balance', formatMoney(bal)], ['Available', formatMoney(available(state, a.id))], a.kind === 'savings' ? ['Interest rate', `${a.apy.toFixed(2)}% APY`] : ['Account number', `••••${a.last4}`]];
  const rows = filtered(activity(state, a.id), ui, today);
  return `
  <div class="top"><div><h1>${esc(a.name)}</h1><p class="sub">${KIND_LABEL[a.kind]} ••${esc(a.last4)}</p></div>
    <div class="btns"><a class="btn quiet" href="#transfer" style="display:inline-grid;place-items:center;text-decoration:none">${a.kind === 'credit' ? 'Pay this card' : 'Transfer'}</a></div></div>
  ${accountTabs(state, `account-${a.id}`)}
  <div class="acct-head">${heads.map(([k, v]) => `<div><small>${k}</small><b class="num"${k === 'Balance' || k === 'Balance owed' ? ' data-testid="account-balance"' : ''}>${v}</b></div>`).join('')}</div>
  <section class="panel"><header><h2>Activity</h2><span class="sub" style="margin:0">${rows.length} ${rows.length === 1 ? 'item' : 'items'}</span></header>
    ${filterBar(ui)}
    ${rows.length ? `<ul class="rows" data-testid="activity">${rows.map(t => txRow(state, t, today, ui, false)).join('')}</ul>` : '<p class="empty">No activity matches. Try a wider date range or a different search.</p>'}
  </section>`;
}

export function viewActivity(state, ui, today) {
  const rows = filtered(activity(state), ui, today);
  return `
  <div class="top"><div><h1>Activity</h1><p class="sub">Every account, newest first</p></div></div>
  ${accountTabs(state, 'activity')}
  <section class="panel"><header><h2>All accounts</h2><span class="sub" style="margin:0">${rows.length} ${rows.length === 1 ? 'item' : 'items'}</span></header>
    ${filterBar(ui)}
    ${rows.length ? `<ul class="rows" data-testid="activity">${rows.map(t => txRow(state, t, today, ui, true)).join('')}</ul>` : '<p class="empty">No activity matches. Try a wider date range or a different search.</p>'}
  </section>`;
}

function field(id, label, control, error, hint = '') {
  return `<div class="field${error ? ' bad' : ''}"><label for="${id}">${label}</label>${control}${error ? `<span class="err" id="${id}-err">${esc(error)}</span>` : hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
}

function acctOptions(state, list, selected, placeholder) {
  return `<option value="">${placeholder}</option>` + list.map(a => {
    const shown = a.kind === 'credit' ? `${formatMoney(-balance(state, a.id))} owed` : `${formatMoney(available(state, a.id))} available`;
    return `<option value="${a.id}"${a.id === selected ? ' selected' : ''}>${esc(a.name)} ••${esc(a.last4)} · ${shown}</option>`;
  }).join('');
}

function amountInput(id, value, err) {
  return `<div class="money-in"><span>$</span><input id="${id}" name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(value)}"${err ? ` aria-invalid="true" aria-describedby="${id}-err"` : ''}></div>`;
}

function dateInput(id, value, today) {
  return `<input id="${id}" name="day" type="date" min="${today}" max="${addDays(today, MAX_SCHEDULE_DAYS)}" value="${esc(value)}">`;
}

function reviewList(items) {
  return `<dl class="review">${items.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
}

function doneBlock(title, amount, lines, again) {
  return `<div class="done" data-testid="done"><span class="check">${ICONS.check}</span><div class="big num">${amount}</div>
    <h2>${title}</h2>${lines.map(l => `<p class="sub" style="margin:0">${esc(l)}</p>`).join('')}
    <div class="btns" style="margin-top:6px"><button class="btn" data-action="${again}">Make another</button><a class="btn quiet" href="#overview" style="display:inline-grid;place-items:center;text-decoration:none">Back to overview</a></div></div>`;
}

export function viewTransfer(state, ui, today) {
  const f = ui.transfer;
  const e = f.errors || {};
  const fromList = state.accounts.filter(a => a.kind !== 'credit');
  let body;
  if (f.step === 'done') {
    const to = accountById(state, f.toId);
    body = doneBlock(f.scheduled ? 'Transfer scheduled' : 'Transfer complete', formatMoney(f.amountCents),
      [`To ${to.name} ••${to.last4}${f.scheduled ? ' on ' + formatLongDay(f.day) : ''}`, `Confirmation ${f.confirmation}`], 'transfer-again');
  } else if (f.step === 'review') {
    const from = accountById(state, f.fromId), to = accountById(state, f.toId);
    body = `<div class="form">${reviewList([
      ['From', `${from.name} ••${from.last4}`], ['To', `${to.name} ••${to.last4}`], ['Amount', formatMoney(f.amountCents)],
      ['When', f.day === today ? 'Today' : formatLongDay(f.day)], ...(f.memo ? [['Memo', f.memo]] : []),
    ])}<p class="sub" style="margin:0">${f.day === today ? 'Money moves right away between your Acme accounts.' : 'We will move the money on that date. You can cancel before then.'}</p>
      <div class="btns"><button class="btn" data-action="transfer-confirm">${f.day === today ? 'Transfer now' : 'Schedule transfer'}</button><button class="btn quiet" data-action="transfer-edit">Edit</button></div></div>`;
  } else {
    body = `<form class="form" data-form="transfer" novalidate>
      ${field('t-from', 'From', `<select id="t-from" name="fromId">${acctOptions(state, fromList, f.fromId, 'Choose an account')}</select>`, e.fromId)}
      ${accountById(state, f.fromId) ? `<p class="sub" data-testid="daily-limit-left">${formatMoney(transferLimitLeft(state, f.fromId, today))} of your ${formatMoney(DAILY_TRANSFER_LIMIT_CENTS)} daily transfer limit left today</p>` : ''}
      ${field('t-to', 'To', `<select id="t-to" name="toId">${acctOptions(state, state.accounts, f.toId, 'Choose an account')}</select>`, e.toId)}
      <div class="two">${field('t-amount', 'Amount', amountInput('t-amount', f.amount, e.amountCents), e.amountCents)}
        ${field('t-day', 'Date', dateInput('t-day', f.day || today, today), e.day, 'Today, or schedule up to a year ahead')}</div>
      ${field('t-memo', 'Memo (optional)', `<input id="t-memo" name="memo" maxlength="60" value="${esc(f.memo)}" autocomplete="off">`, null)}
      <div class="btns"><button class="btn" type="submit">Review transfer</button></div></form>`;
  }
  return `<div class="top"><div><h1>Move money</h1><p class="sub">Between your Acme accounts, or pay down your card</p></div></div>
    <div class="grid"><section class="panel"><header><h2>${f.step === 'review' ? 'Check the details' : f.step === 'done' ? 'Done' : 'New transfer'}</h2></header>${body}</section>
    <section class="panel"><header><h2>Scheduled transfers</h2></header>${upcomingList(state, today, state.scheduled.filter(s => s.kind === 'transfer').sort((a, b) => a.day.localeCompare(b.day)), { cancel: true, ui })}</section></div>`;
}

export function viewPay(state, ui, today) {
  const f = ui.pay;
  const e = f.errors || {};
  const checking = state.accounts.filter(a => a.kind === 'checking');
  let body;
  if (f.step === 'done') {
    const p = payeeById(state, f.payeeId);
    body = doneBlock(f.scheduled ? 'Payment scheduled' : 'Payment sent', formatMoney(f.amountCents),
      [`To ${p.name}${f.scheduled ? ' on ' + formatLongDay(f.day) : ''}`, `Confirmation ${f.confirmation}`], 'pay-again');
  } else if (f.step === 'review') {
    const p = payeeById(state, f.payeeId), from = accountById(state, f.fromId);
    body = `<div class="form">${reviewList([
      ['Pay', p.name], ['From', `${from.name} ••${from.last4}`], ['Amount', formatMoney(f.amountCents)],
      ['When', f.day === today ? 'Today' : formatLongDay(f.day)], ...(f.memo ? [['Memo', f.memo]] : []),
    ])}<div class="btns"><button class="btn" data-action="pay-confirm">${f.day === today ? 'Pay now' : 'Schedule payment'}</button><button class="btn quiet" data-action="pay-edit">Edit</button></div></div>`;
  } else {
    const payees = `<option value="">Choose who to pay</option>${state.payees.map(p => `<option value="${esc(p.id)}"${p.id === f.payeeId ? ' selected' : ''}>${esc(p.name)} ••${esc(p.last4)}</option>`).join('')}`;
    body = `<form class="form" data-form="pay" novalidate>
      ${field('p-payee', 'Pay', `<select id="p-payee" name="payeeId">${payees}</select>`, e.payeeId)}
      <div><button type="button" class="link" data-action="payee-new">+ Add a payee</button></div>
      ${field('p-from', 'From', `<select id="p-from" name="fromId">${acctOptions(state, checking, f.fromId || checking[0]?.id, 'Choose an account')}</select>`, e.fromId)}
      <div class="two">${field('p-amount', 'Amount', amountInput('p-amount', f.amount, e.amountCents), e.amountCents)}
        ${field('p-day', 'Date', dateInput('p-day', f.day || today, today), e.day, 'Today, or schedule up to a year ahead')}</div>
      ${field('p-memo', 'Memo (optional)', `<input id="p-memo" name="memo" maxlength="60" value="${esc(f.memo)}" autocomplete="off">`, null)}
      <div class="btns"><button class="btn" type="submit">Review payment</button></div></form>`;
  }
  const np = ui.newPayee;
  const payeeForm = np ? `<section class="panel"><header><h2>Add a payee</h2></header><form class="form" data-form="payee" novalidate>
      ${field('n-name', 'Name on the bill', `<input id="n-name" name="name" value="${esc(np.name)}" autocomplete="off">`, np.errors?.name)}
      ${field('n-ref', 'Account number on the bill', `<input id="n-ref" name="accountRef" inputmode="numeric" value="${esc(np.accountRef)}" autocomplete="off">`, np.errors?.accountRef)}
      ${field('n-cat', 'Category', `<select id="n-cat" name="category"><option value="">Choose a category</option>${CATEGORIES.filter(c => !['Income', 'Transfer'].includes(c)).map(c => `<option${c === np.category ? ' selected' : ''}>${c}</option>`).join('')}</select>`, np.errors?.category)}
      <div class="btns"><button class="btn" type="submit">Save payee</button><button class="btn quiet" type="button" data-action="payee-cancel">Cancel</button></div></form></section>` : '';
  return `<div class="top"><div><h1>Pay a bill</h1><p class="sub">From checking, today or on a date you choose</p></div></div>
    <div class="grid"><div class="stack"><section class="panel"><header><h2>${f.step === 'review' ? 'Check the details' : f.step === 'done' ? 'Done' : 'New payment'}</h2></header>${body}</section>${payeeForm}</div>
    <section class="panel"><header><h2>Scheduled payments</h2></header>${upcomingList(state, today, state.scheduled.filter(s => s.kind === 'bill').sort((a, b) => a.day.localeCompare(b.day)), { cancel: true, ui })}</section></div>`;
}

// ---------- Home loans ----------

const linkBtn = (href, text, quiet = false) => `<a class="btn${quiet ? ' quiet' : ''}" href="${href}" style="display:inline-grid;place-items:center;text-decoration:none">${text}</a>`;

function payoffLabel(day) {
  return new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function overviewLoans(state, today) {
  const loans = state.loans || [];
  if (!loans.length) {
    return `<section class="panel" data-testid="overview-loans"><header><h2>Home loans</h2><a href="#loan-apply">Apply</a></header>
      <p class="empty">Buying a home? <a href="#loans">See home loans</a> and get a decision in minutes.</p></section>`;
  }
  return `<section class="panel" data-testid="overview-loans"><header><h2>Home loans</h2><a href="#loans">Manage</a></header>
    <div class="accts">${loans.map(l => {
      const s = loanSummary(state, l.id, today);
      const pct = Math.round(s.principalPaidCents / l.originalPrincipalCents * 100);
      return `<a class="loan-row" href="#loans" data-loan="${esc(l.id)}">
        <span class="ic">${ICONS.house}</span>
        <span><b>${esc(l.name)}</b><small>${l.annualRatePct}% fixed ••${esc(l.last4)}</small>
          <div class="meter" title="${pct}% paid off"><i style="width:${pct}%"></i></div>
          <small>Next ${formatMoney(s.nextPaymentCents)} · ${formatDay(s.nextPaymentDay, today)}</small></span>
        <span class="amt num">${formatMoney(s.balanceCents)}<small>left</small></span></a>`;
    }).join('')}</div></section>`;
}

function loanPayBlock(state, ui, today, loan) {
  const f = ui.loanPay;
  const e = f.errors || {};
  const checking = state.accounts.filter(a => a.kind === 'checking');
  if (f.step === 'done') {
    return doneBlock(f.scheduled ? 'Mortgage payment scheduled' : 'Mortgage payment sent', formatMoney(f.amountCents),
      [`To ${loan.name} ••${loan.last4}${f.scheduled ? ' on ' + formatLongDay(f.day) : ''}`, `Confirmation ${f.confirmation}`], 'loan-pay-again');
  }
  if (f.step === 'review') {
    const from = accountById(state, f.fromId);
    const extra = Math.max(0, f.amountCents - loan.monthlyPaymentCents);
    return `<div class="form">${reviewList([
      ['Pay', `${loan.name} ••${loan.last4}`], ['From', `${from.name} ••${from.last4}`], ['Amount', formatMoney(f.amountCents)],
      ...(extra ? [['Extra to principal', formatMoney(extra)]] : []),
      ['When', f.day === today ? 'Today' : formatLongDay(f.day)], ...(f.memo ? [['Memo', f.memo]] : []),
    ])}<div class="btns"><button class="btn" data-action="loan-pay-confirm">${f.day === today ? 'Pay now' : 'Schedule payment'}</button><button class="btn quiet" data-action="loan-pay-edit">Edit</button></div></div>`;
  }
  const payoff = loanPayoffCents(state, loan.id);
  return `<form class="form" data-form="loan-pay" novalidate>
    ${field('lp-from', 'From', `<select id="lp-from" name="fromId">${acctOptions(state, checking, f.fromId || checking[0]?.id, 'Choose an account')}</select>`, e.fromId)}
    <div class="two">${field('lp-amount', 'Amount', amountInput('lp-amount', f.amount, e.amountCents), e.amountCents, `Monthly payment ${formatMoney(Math.min(loan.monthlyPaymentCents, payoff))}. Anything more goes to principal. Payoff ${formatMoney(payoff)}.`)}
      ${field('lp-day', 'Date', dateInput('lp-day', f.day || today, today), e.day, 'Today, or schedule up to a year ahead')}</div>
    ${field('lp-memo', 'Memo (optional)', `<input id="lp-memo" name="memo" maxlength="60" value="${esc(f.memo)}" autocomplete="off">`, null)}
    <div class="btns"><button class="btn" type="submit">Review payment</button></div></form>`;
}

function extraBlock(state, ui, today, loan) {
  const raw = ui.loanExtra ?? '200';
  const cents = /^\d+(\.\d{1,2})?$/.test(String(raw).replace(/[$,]/g, '').trim()) ? Math.round(Number(String(raw).replace(/[$,]/g, '')) * 100) : 0;
  const w = extraPaymentSavings(state, loan.id, cents, today);
  const out = cents > 0 && w.monthsSaved > 0
    ? `Pay off in <b>${payoffLabel(w.payoffDay)}</b>, <b>${Math.floor(w.monthsSaved / 12)} yr ${w.monthsSaved % 12} mo</b> sooner, and save <b>${formatMoney(w.interestSavedCents)}</b> in interest.`
    : 'Enter an amount to see how much sooner you could be mortgage-free.';
  return `<div class="form" style="padding-top:0">
    ${field('l-extra', 'Extra each month', `<div class="money-in"><span>$</span><input id="l-extra" data-input="loan-extra" inputmode="decimal" autocomplete="off" value="${esc(raw)}"></div>`, null)}
    <p class="whatif" data-testid="loan-whatif" aria-live="polite">${out}</p></div>`;
}

export function viewLoans(state, ui, today) {
  const loans = state.loans || [];
  const head = `<div class="top"><div><h1>Home loans</h1><p class="sub">Fixed-rate mortgages from Acme Bank</p></div>
    <div class="btns">${linkBtn('#loan-apply', 'Apply for a home loan', loans.length > 0)}</div></div>`;
  if (!loans.length) {
    return `${head}<section class="panel"><p class="empty">You don't have a home loan with us yet. Today's fixed rates: ${Object.entries(HOME_LOAN_RATES).map(([t, r]) => `${t} years ${r}%`).join(' · ')}. <a href="#loan-apply">Apply for a home loan</a>.</p></section>`;
  }
  const loan = loanById(state, ui.loanId) || loans[0];
  const s = loanSummary(state, loan.id, today);
  const years = amortizationByYear(loan);
  const pct = Math.round(s.principalPaidCents / loan.originalPrincipalCents * 100);
  const tabs = loans.length > 1 ? `<nav class="tabs" aria-label="Loans">${loans.map(l => `<button class="tab-btn" data-action="loan-pick" data-id="${esc(l.id)}"${l.id === loan.id ? ' aria-current="page"' : ''}>${esc(l.name)} ••${esc(l.last4)}</button>`).join('')}</nav>` : '';
  const scheduled = state.scheduled.filter(x => x.kind === 'loan' && x.loanId === loan.id).sort((a, b) => a.day.localeCompare(b.day));
  const history = [...(loan.payments || [])].reverse();
  const shown = history.slice(0, ui.loanHistoryAll ? history.length : 12);
  return `${head}${tabs}
  <div class="acct-head">
    <div><small>Balance</small><b class="num" data-testid="loan-balance">${formatMoney(s.balanceCents)}</b></div>
    <div><small>Next payment</small><b class="num">${formatMoney(s.nextPaymentCents)}</b><small>${s.paymentsLeft ? formatLongDay(s.nextPaymentDay) : 'Paid off'}</small></div>
    <div><small>Rate</small><b class="num">${loan.annualRatePct}%</b><small>${loan.termMonths / 12}-year fixed ••${esc(loan.last4)}</small></div>
    <div><small>Payoff</small><b class="num">${payoffLabel(s.payoffDay)}</b><small>${s.paymentsLeft} payments left</small></div>
  </div>
  <div class="grid">
    <div class="stack">
      <section class="panel"><header><h2>Where your payments go</h2><span class="legend"><i class="sw int"></i>Interest <i class="sw prin"></i>Principal</span></header>
        <div class="fig loan-fig" id="loan-fig"></div>
        <details class="sched-table"><summary>Yearly schedule</summary>
          <div class="tbl-wrap"><table><caption class="sr">Interest and principal by year</caption><thead><tr><th scope="col">Year</th><th scope="col">Interest</th><th scope="col">Principal</th><th scope="col">Balance</th></tr></thead>
          <tbody>${years.map(y => `<tr><th scope="row">${y.year}</th><td class="num">${formatMoney(y.interestCents)}</td><td class="num">${formatMoney(y.principalCents)}</td><td class="num">${formatMoney(y.balanceCents)}</td></tr>`).join('')}</tbody></table></div></details>
      </section>
      <section class="panel"><header><h2>Payment history</h2><span class="sub" style="margin:0">${history.length} payments</span></header>
        ${history.length ? `<ul class="rows" data-testid="loan-history">${shown.map(p => `<li><div class="row static"><span class="day">${formatDay(p.day, today)}</span>
          <span><b>${formatMoney(p.amountCents)}</b><small>${formatMoney(p.principalCents)} principal · ${formatMoney(p.interestCents)} interest</small></span>
          <span class="amt num"><small>${esc(p.confirmation || '')}</small></span></div></li>`).join('')}</ul>
          ${history.length > shown.length ? '<p style="padding:10px 18px"><button class="link" data-action="loan-history-all">Show all payments</button></p>' : ''}`
          : '<p class="empty">No payments yet. Your first payment is due ' + esc(formatLongDay(loan.firstPaymentDay)) + '.</p>'}
      </section>
    </div>
    <div class="stack">
      <section class="panel"><header><h2>Paid so far</h2><span class="sub" style="margin:0">${pct}% of ${formatMoney(loan.originalPrincipalCents)}</span></header>
        <div class="meter loan-meter" title="${pct}% paid off"><i style="width:${pct}%"></i></div>
        <div class="facts loan-facts"><div><small>Principal</small><b class="num">${formatMoney(s.principalPaidCents)}</b></div>
          <div><small>Interest</small><b class="num">${formatMoney(s.interestPaidCents)}</b></div>
          <div><small>Lifetime interest</small><b class="num">${formatMoney(s.totalInterestCents)}</b></div></div>
        <p class="sub" style="padding:0 18px 16px;margin:0">Principal and interest only. Property taxes and insurance (escrow) aren't included.</p>
      </section>
      <section class="panel"><header><h2>${ui.loanPay.step === 'review' ? 'Check the details' : ui.loanPay.step === 'done' ? 'Done' : 'Make a payment'}</h2></header>${loanPayBlock(state, ui, today, loan)}</section>
      <section class="panel"><header><h2>Pay it off faster</h2></header>${extraBlock(state, ui, today, loan)}</section>
      <section class="panel"><header><h2>Scheduled payments</h2></header>${upcomingList(state, today, scheduled, { cancel: true, ui })}</section>
    </div>
  </div>`;
}

function loanMoneyInput(id, name, value, err) {
  return `<div class="money-in"><span>$</span><input id="${id}" name="${name}" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(value)}"${err ? ` aria-invalid="true" aria-describedby="${id}-err"` : ''}></div>`;
}

export function viewLoanApply(state, ui, today) {
  const f = ui.loanApply;
  const e = f.errors || {};
  const app = (state.applications || []).find(a => a.id === f.applicationId);
  let body;
  if (f.step === 'done' && app) {
    const loan = loanById(state, app.loanId);
    body = `<div class="done" data-testid="done"><span class="check">${ICONS.check}</span><div class="big num">${formatMoney(app.loanAmountCents)}</div>
      <h2>Your home loan is ready</h2>
      <p class="sub" style="margin:0">${esc(loan?.name || '')} at ${app.annualRatePct}% · ${formatMoney(app.monthlyPaymentCents)} a month</p>
      <p class="sub" style="margin:0">First payment ${loan ? esc(formatLongDay(loan.firstPaymentDay)) : ''}</p>
      <p class="sub" style="margin:0">Confirmation ${esc(app.confirmation)}</p>
      <div class="btns" style="margin-top:6px">${linkBtn('#loans', 'See my loan')}<button class="btn quiet" data-action="loan-apply-again">Start another</button></div></div>`;
  } else if (f.step === 'decision' && app) {
    const ok = app.status === 'approved';
    body = `<div class="form"><div class="decision ${ok ? 'yes' : 'no'}" data-testid="loan-decision">
      <h3>${ok ? 'You are approved' : 'We can\'t approve this loan'}</h3>
      ${ok ? '' : `<p>${esc(app.reason)}</p>`}
      ${reviewList([
        ['Loan amount', formatMoney(app.loanAmountCents)], ['Rate', `${app.annualRatePct}% fixed for ${app.termYears} years`],
        ['Monthly payment', formatMoney(app.monthlyPaymentCents)], ['Loan-to-value (LTV)', `${app.ltvPct.toFixed(1)}%`],
        ['Debt-to-income (DTI)', `${app.dtiPct.toFixed(1)}% (limit ${MAX_DTI_PCT}%)`],
        ['Total interest over the term', formatMoney(app.monthlyPaymentCents * app.termMonths - app.loanAmountCents)],
      ])}
      <p class="sub" style="margin:0">Principal and interest only; taxes and insurance not included. Application ${esc(app.confirmation)}.</p></div>
      <div class="btns">${ok ? '<button class="btn" data-action="loan-accept">Accept this offer</button>' : ''}<button class="btn quiet" data-action="loan-apply-edit">Change my answers</button></div></div>`;
  } else {
    body = `<form class="form" data-form="loan-apply" novalidate>
      <div class="two">${field('l-value', "Home's price", loanMoneyInput('l-value', 'value', f.value, e.propertyValueCents), e.propertyValueCents)}
        ${field('l-down', 'Down payment', loanMoneyInput('l-down', 'down', f.down, e.downPaymentCents), e.downPaymentCents, 'At least 3% of the price')}</div>
      ${field('l-term', 'Term', `<select id="l-term" name="term">${Object.entries(HOME_LOAN_RATES).sort((a, b) => b[0] - a[0]).map(([t, r]) => `<option value="${t}"${String(f.term) === t ? ' selected' : ''}>${t}-year fixed · ${r}%</option>`).join('')}</select>`, e.termYears)}
      <div class="two">${field('l-income', 'Yearly income before tax', loanMoneyInput('l-income', 'income', f.income, e.annualIncomeCents), e.annualIncomeCents)}
        ${field('l-debts', 'Monthly debt payments', loanMoneyInput('l-debts', 'debts', f.debts, e.monthlyDebtsCents), e.monthlyDebtsCents, 'Car, student loans, card minimums. 0 if none.')}</div>
      <div class="btns"><button class="btn" type="submit">See my rate</button></div></form>`;
  }
  return `<div class="top"><div><h1>Apply for a home loan</h1><p class="sub">An instant decision with your rate and monthly payment</p></div>
    <div class="btns">${linkBtn('#loans', 'Home loans', true)}</div></div>
    <div class="grid"><section class="panel"><header><h2>${f.step === 'decision' ? 'Your decision' : f.step === 'done' ? 'Done' : 'About the home and you'}</h2></header>${body}</section>
    <section class="panel"><header><h2>Today's rates</h2></header><ul class="sched">${Object.entries(HOME_LOAN_RATES).map(([t, r]) => `<li><span><b>${t}-year fixed</b><small>${t * 12} monthly payments</small></span><span class="num">${r}%</span></li>`).join('')}</ul>
      <p class="sub" style="padding:0 18px 16px;margin:0">We approve when your debt-to-income ratio, including the new payment, is ${MAX_DTI_PCT}% or less. This is a demo: no credit check.</p></section></div>`;
}
