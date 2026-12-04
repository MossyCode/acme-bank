// Acceptance tests: hovering over the Overview cash chart shows the balance for the day under the pointer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from '../../tools/serve.mjs';
import { cashHistory } from '../../src/insights.js';
import { formatMoney } from '../../src/money.js';
import { formatDay } from '../../src/dates.js';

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

async function openOverview() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.location().url || '') && errors.push(m.text()));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto(base);
  await page.waitForSelector('#cash-fig svg path');
  // The app's own saved state and today's local date, so expected values come from src/insights.js.
  const { state, today } = await page.evaluate(() => {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { state: JSON.parse(localStorage.getItem('acme-bank:v1')), today };
  });
  const series = cashHistory(state, today, 90);
  return { page, errors, series, today };
}

// Plot area: x runs from 0 to (width - right margin); right margin is 56px on wide screens (see src/chart.js).
async function plotBox(page) {
  const box = await page.locator('#cash-fig').boundingBox();
  const right = box.width < 520 ? 12 : 56;
  return { ...box, plotW: box.width - right };
}

async function hoverAt(page, fraction) {
  const b = await plotBox(page);
  await page.mouse.move(b.x + fraction * b.plotW, b.y + b.height * 0.6);
  const tip = page.locator('[data-testid=cash-tip]');
  await tip.waitFor({ state: 'visible', timeout: 2000 });
  return (await tip.textContent()).replace(/\s+/g, ' ');
}

test('hovering at the right edge shows today and today\'s balance', async () => {
  const { page, errors, series, today } = await openOverview();
  const text = await hoverAt(page, 0.999);
  const last = series.at(-1);
  assert.ok(text.includes(formatMoney(last.cents)), `readout "${text}" should show ${formatMoney(last.cents)}`);
  assert.ok(text.includes(formatDay(last.day, today)), `readout "${text}" should say ${formatDay(last.day, today)}`);
  assert.deepEqual(errors, []);
  await page.close();
});

test('hovering at the left edge shows the first day of the 90 and its balance', async () => {
  const { page, series, today } = await openOverview();
  const text = await hoverAt(page, 0.001);
  const first = series[0];
  assert.ok(text.includes(formatMoney(first.cents)), `readout "${text}" should show ${formatMoney(first.cents)}`);
  assert.ok(text.includes(formatDay(first.day, today)), `readout "${text}" should say ${formatDay(first.day, today)}`);
  await page.close();
});

test('hovering in the middle shows the day nearest the pointer, in exact cents', async () => {
  const { page, series, today } = await openOverview();
  for (const fraction of [0.25, 0.5, 0.8]) {
    const text = await hoverAt(page, fraction);
    const i = Math.round(fraction * (series.length - 1));
    // Allow one day either side for pixel rounding; the readout must match one of them exactly.
    const near = series.slice(Math.max(0, i - 1), i + 2);
    const hit = near.find(p => text.includes(formatMoney(p.cents)) && text.includes(formatDay(p.day, today)));
    assert.ok(hit, `readout "${text}" at ${fraction} should show the date and balance of ${near.map(p => p.day).join(' / ')}`);
  }
  await page.close();
});

test('moving the pointer off the chart hides the readout; the chart itself is unchanged', async () => {
  const { page, errors } = await openOverview();
  await hoverAt(page, 0.5);
  await page.mouse.move(5, 5);
  await page.locator('[data-testid=cash-tip]').waitFor({ state: 'hidden', timeout: 2000 });
  assert.match(await page.getAttribute('#cash-fig svg', 'aria-label'), /^Cash over the last 90 days, from \$[\d,]+ to \$[\d,]+$/);
  assert.ok(await page.locator('#cash-fig svg text', { hasText: 'Today' }).count() >= 1);
  assert.deepEqual(errors, []);
  await page.close();
});
