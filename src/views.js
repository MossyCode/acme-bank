// Each view returns HTML for the main area. Anything a person typed is escaped with esc().
import { formatMoney } from './money.js';
import { formatDay, formatLongDay, monthKey, monthName, addDays } from './dates.js';
import {
  accountById, payeeById, balance, available, totalCash, totalOwed, upcoming, MAX_SCHEDULE_DAYS,
  transferLimitLeft, DAILY_TRANSFER_LIMIT_CENTS,
} from './ledger.js';
import { spendingByCategory, monthSummary, activity, filterRows, CATEGORIES } from './insights.js';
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
    const to = s.kind === 'bill' ? payeeById(state, s.payeeId)?.name : accountById(state, s.toId)?.name;
    const from = accountById(state, s.fromId);
    const what = s.kind === 'bill' ? 'Bill payment' : 'Transfer';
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
  const recent = activity(state).slice(0, 8);
  const monthStart = ui.cashHistory?.find(p => p.day === `${month}-01`) || ui.cashHistory?.[0];
  const change = monthStart ? totalCash(state) - monthStart.cents : 0;
  return `
  <div class="top"><div><h1>${greeting(hour)}, ${esc(state.customer.first)}</h1>
    <p class="sub">${formatLongDay(today)}</p></div>
    <div class="btns"><a class="btn" href="#transfer" style="display:inline-grid;place-items:center;text-decoration:none">Move money</a><a class="btn quiet" href="#pay" style="display:inline-grid;place-items:center;text-decoration:none">Pay a bill</a></div></div>
  <div class="grid">
    <section class="hero" aria-label="Cash">
      <div><div class="label">Cash in checking and savings</div>
        <div class="big num" data-testid="total-cash">${formatMoney(totalCash(state))}</div>
        <div class="delta">${formatMoney(change, { signed: true })} since ${monthName(month)} 1 · ${formatMoney(totalOwed(state))} owed on cards</div></div>
      <div class="fig" id="cash-fig"></div>
    </section>
    <section class="panel"><header><h2>Accounts</h2><a href="#activity">All activity</a></header>
      <div class="accts">${state.accounts.map(a => accountRow(state, a)).join('')}</div></section>
  </div>
  <div class="grid" style="margin-top:20px">
    <section class="panel"><header><h2>Recent activity</h2><a href="#activity">See all</a></header>
      <ul class="rows">${recent.map(t => txRow(state, t, today, ui, true)).join('')}</ul></section>
    <div class="stack side-two">
      <section class="panel"><header><h2>${monthName(month)} so far</h2></header>
        <div class="facts"><div><small>In</small><b class="num in">${formatMoney(sum.inCents)}</b></div>
          <div><small>Spent</small><b class="num">${formatMoney(sum.outCents)}</b></div>
          <div><small>Net</small><b class="num">${formatMoney(sum.netCents, { signed: true })}</b></div></div>
        ${spend.length ? `<ul class="bars">${spend.slice(0, 6).map(r => `<li><span>${esc(r.category)}</span><span class="num">${formatMoney(r.cents)}</span><span class="track"><i style="width:${Math.max(2, Math.round(r.cents / max * 100))}%"></i></span></li>`).join('')}</ul>` : '<p class="empty">No spending yet this month.</p>'}
      </section>
      <section class="panel"><header><h2>Coming up</h2><a href="#pay">Manage</a></header>
        ${upcomingList(state, today, upcoming(state, today, 30))}</section>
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
