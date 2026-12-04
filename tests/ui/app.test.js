// Browser tests: the app as a person uses it. Runs headless Chromium through Playwright.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../../tools/serve.mjs';
import { build } from '../../tools/build_page.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

let browser, server, base;

test.before(async () => {
  ({ server, url: base } = await serve(0));
  browser = await chromium.launch();
});

test.after(async () => {
  await browser?.close();
  server?.close();
});

async function open(hash = '', { width = 1280, height = 900 } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.location().url || '') && errors.push(m.text()));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto(base + hash);
  await page.waitForSelector('#main h1');
  return { page, errors };
}

const money = s => Number(s.replace(/[^0-9.-]/g, ''));

test('overview shows the cash total, accounts and the chart', async () => {
  const { page, errors } = await open();
  assert.equal(await page.textContent('[data-testid=total-cash]'), '$24,764.97');
  assert.equal(await page.locator('.acct').count(), 3);
  await page.waitForSelector('#cash-fig svg path');
  assert.ok(await page.locator('.rows .row').count() >= 8);
  assert.deepEqual(errors, []);
  await page.close();
});

test('a transfer to savings moves the money and shows a confirmation', async () => {
  const { page } = await open('#transfer');
  await page.selectOption('#t-from', 'chk');
  await page.selectOption('#t-to', 'sav');
  await page.fill('#t-amount', '250');
  await page.fill('#t-memo', 'Ski trip');
  await page.click('button[type=submit]');
  await page.waitForSelector('.review');
  await page.click('[data-action=transfer-confirm]');
  await page.waitForSelector('[data-testid=done]');
  assert.match(await page.textContent('[data-testid=done]'), /Transfer complete[\s\S]*Confirmation AB\d{6}/);
  await page.goto(base + '#account-sav');
  await page.waitForSelector('[data-testid=account-balance]');
  assert.equal(money(await page.textContent('[data-testid=account-balance]')), 18524.66 + 250);
  await page.close();
});

test('an overdraft is refused with a clear message next to the amount', async () => {
  const { page } = await open('#transfer');
  await page.selectOption('#t-to', 'sav');
  await page.fill('#t-amount', '9,999,999');
  await page.click('button[type=submit]');
  assert.match(await page.textContent('#t-amount-err'), /more than the available balance/);
  assert.equal(await page.locator('.review').count(), 0);
  await page.close();
});

test('a bill paid next week is scheduled and can be cancelled', async () => {
  const { page } = await open('#pay');
  await page.selectOption('#p-payee', { label: 'Bay Water District ••0067' });
  await page.fill('#p-amount', '48.10');
  const day = await page.$eval('#p-day', el => { const d = new Date(); d.setDate(d.getDate() + 7); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await page.fill('#p-day', day);
  await page.click('button[type=submit]');
  await page.click('[data-action=pay-confirm]');
  assert.match(await page.textContent('[data-testid=done]'), /Payment scheduled/);
  const row = page.locator('.sched li', { hasText: 'Bay Water District' });
  await row.locator('[data-action=cancel]').click();
  await page.click('[data-action=cancel-yes]');
  assert.equal(await page.locator('.sched li', { hasText: 'Bay Water District' }).count(), 0);
  await page.close();
});

test('adding a payee selects it for payment', async () => {
  const { page } = await open('#pay');
  await page.click('[data-action=payee-new]');
  await page.fill('#n-name', 'Summit Climbing Gym');
  await page.fill('#n-ref', '4410 2291');
  await page.selectOption('#n-cat', 'Health');
  await page.click('form[data-form=payee] button[type=submit]');
  assert.match(await page.$eval('#p-payee', el => el.selectedOptions[0].textContent), /Summit Climbing Gym ••2291/);
  await page.close();
});

test('activity search narrows the list and opens a detail', async () => {
  const { page } = await open('#activity');
  await page.fill('#f-query', 'water');
  await page.waitForFunction(() => [...document.querySelectorAll('.row b')].every(b => /Water/.test(b.textContent)));
  await page.locator('.row').first().click();
  assert.match(await page.textContent('.detail'), /Utilities[\s\S]*Posted/);
  await page.close();
});

test('works at phone width with no sideways scroll', async () => {
  const { page } = await open('', { width: 390, height: 844 });
  assert.ok(await page.isVisible('.tabbar'));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.close();
});

test('home loans: pay the mortgage with review and confirmation; the what-if updates as you type', async () => {
  const { page, errors } = await open('#loans');
  await page.waitForSelector('#loan-fig svg [data-series=principal]');
  const before = money(await page.textContent('[data-testid=loan-balance]'));
  const first = await page.textContent('[data-testid=loan-whatif]');
  await page.fill('#l-extra', '1000');
  const after = await page.textContent('[data-testid=loan-whatif]');
  assert.notEqual(after, first);
  assert.match(after, /save \$[\d,]+\.\d\d/);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'l-extra', 'the box keeps focus');
  await page.fill('#lp-amount', '3,500.00');
  await page.click('form[data-form=loan-pay] button[type=submit]');
  assert.match(await page.textContent('.review'), /Extra to principal/);
  await page.click('[data-action=loan-pay-confirm]');
  assert.match(await page.textContent('[data-testid=done]'), /AB\d{6}/);
  assert.ok(money(await page.textContent('[data-testid=loan-balance]')) < before);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the single-file preview runs on its own', async () => {
  const file = await build();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto('file://' + file);
  await page.waitForSelector('[data-testid=total-cash]');
  assert.deepEqual(errors, []);
  await page.close();
});
