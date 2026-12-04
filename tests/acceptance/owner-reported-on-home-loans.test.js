// Acceptance tests: a returning visitor always sees what a first-time visitor sees.
// Saved demo data from an older version never hides new features or sample data;
// current-version work is kept. See REQUIREMENTS.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as sample from '../../src/sample.js';
import { makeSample } from '../../src/sample.js';
import { transfer } from '../../src/ledger.js';
import { addDays } from '../../src/dates.js';
import { serve } from '../../tools/serve.mjs';

const TODAY = '2026-12-04';
const fn = name => { assert.equal(typeof sample[name], 'function', `sample.js should export ${name}()`); return sample[name]; };
const clone = v => JSON.parse(JSON.stringify(v));

// The version before Home Loans: same sample, no mortgage, saved the way the old app saved it.
const previousBuild = day => { const s = makeSample(day); delete s.loans; delete s.applications; return s; };
const savedByPrevious = (day, extra = {}) => clone({ ...previousBuild(day), builtOn: day, ...extra });

test('the fingerprint is automatic: stable across days, changes whenever the sample changes', () => {
  const fp = fn('sampleFingerprint');
  const now = fp();
  assert.equal(typeof now, 'string');
  assert.ok(now.length >= 6, 'fingerprint should be a non-trivial string');
  assert.equal(fp(makeSample), now, 'default builder is makeSample');
  for (let i = 0; i < 10; i++) assert.equal(fp(makeSample), now, 'same builder, same fingerprint, every call');
  const mutations = {
    'one loan removed': d => ({ ...makeSample(d), loans: [] }),
    'one field added': d => ({ ...makeSample(d), rewards: [] }),
    'one cent changed': d => { const s = makeSample(d); s.transactions[0] = { ...s.transactions[0], amountCents: s.transactions[0].amountCents + 1 }; return s; },
  };
  for (const [what, build] of Object.entries(mutations)) assert.notEqual(fp(build), now, `${what} must change the fingerprint`);
  assert.notEqual(fp(previousBuild), now, 'the version before Home Loans has a different fingerprint');
});

test('the fingerprint does not depend on the day the app is opened', () => {
  const fp = fn('sampleFingerprint');
  const restore = fn('restoreDemo');
  const now = fp();
  for (let i = 0; i < 10; i++) {
    const day = addDays(TODAY, i * 37);
    assert.equal(restore(null, day).fingerprint, now, `fresh sample on ${day} carries the current fingerprint`);
  }
});

test('a first-time visitor gets today\'s sample with Jordan\'s mortgage and the current fingerprint', () => {
  const restore = fn('restoreDemo');
  const s = restore(null, TODAY);
  assert.equal(s.builtOn, TODAY);
  assert.equal(s.fingerprint, fn('sampleFingerprint')());
  assert.ok(s.loans.some(l => l.id === 'm1' && l.name === 'Home Mortgage'), 'Jordan\'s Home Mortgage is in the sample');
  const { builtOn, fingerprint, ...rest } = s;
  assert.deepEqual(rest, clone(makeSample(TODAY)));
});

test('saved data from an older version is replaced by what a first-time visitor sees (5 of 5 cases)', () => {
  const restore = fn('restoreDemo');
  const first = restore(null, TODAY);
  const oldTouched = savedByPrevious(TODAY);
  const moved = transfer(oldTouched, { fromId: 'chk', toId: 'sav', amountCents: 25000, day: TODAY, memo: 'old work' }, TODAY);
  assert.equal(moved.ok, true);
  const cases = {
    'previous version, saved today, untouched (the reported bug)': savedByPrevious(TODAY),
    'previous version, saved today, with a transfer': clone({ ...moved.state, touched: true }),
    'previous version, saved on an earlier day': savedByPrevious(addDays(TODAY, -3)),
    'current-looking data with no fingerprint': clone({ ...makeSample(TODAY), builtOn: TODAY, touched: true, loans: [] }),
    'data from a different fingerprint': clone({ ...first, fingerprint: 'not-this-version', loans: [], touched: true }),
  };
  for (const [what, saved] of Object.entries(cases)) {
    const got = restore(saved, TODAY);
    assert.deepEqual(got, first, `${what}: should equal a first-time visitor's state`);
    assert.ok(got.loans.some(l => l.id === 'm1'), `${what}: mortgage must show`);
  }
  for (const junk of [undefined, 'garbage', 42, [], {}]) assert.deepEqual(restore(junk, TODAY), first, `unreadable saved data ${JSON.stringify(junk)}`);
});

test('a future sample change also replaces data saved by today\'s version, with no manual bump', () => {
  const restore = fn('restoreDemo');
  const future = d => ({ ...makeSample(d), rewards: [{ id: 'r1', points: 1200 }] });
  const savedToday = clone({ ...restore(null, TODAY), touched: true });
  const got = restore(savedToday, TODAY, future);
  assert.deepEqual(got.rewards, [{ id: 'r1', points: 1200 }], 'new sample data must show for a returning visitor');
  assert.equal(got.fingerprint, fn('sampleFingerprint')(future));
  assert.equal(got.builtOn, TODAY);
});

test('current-version work is kept exactly; untouched data follows today\'s daily rebuild', () => {
  const restore = fn('restoreDemo');
  const first = restore(null, TODAY);
  const r = transfer(first, { fromId: 'chk', toId: 'sav', amountCents: 25000, day: TODAY, memo: 'mine' }, TODAY);
  assert.equal(r.ok, true);
  const mine = clone({ ...r.state, touched: true, applications: [{ id: 'app1', status: 'approved' }] });
  assert.deepEqual(restore(clone(mine), TODAY), mine, 'touched, same day');
  assert.deepEqual(restore(clone(mine), addDays(TODAY, 5)), mine, 'touched, later day: still kept');
  assert.deepEqual(restore(clone(first), TODAY), first, 'untouched, same day');
  const later = addDays(TODAY, 1);
  assert.deepEqual(restore(clone(first), later), restore(null, later), 'untouched, next day: rebuilt for the new day');
});

test('restoring is fast: under 50 ms per load', () => {
  const restore = fn('restoreDemo');
  restore(null, TODAY);
  const saved = savedByPrevious(TODAY);
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) restore(clone(saved), TODAY);
  const per = (performance.now() - t0) / 5;
  assert.ok(per < 50, `restoreDemo took ${per.toFixed(1)} ms per load`);
});

// ---- In the browser: the visitor who opened the previous version earlier today. ----
const require = createRequire(import.meta.url);
let browser, server, base;

test.before(async () => {
  ({ server, url: base } = await serve(0));
  browser = await require('playwright').chromium.launch();
});
test.after(async () => { await browser?.close(); server?.close(); });

async function openFresh() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.location().url || '') && errors.push(m.text()));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await page.goto(base);
  await page.waitForSelector('#main h1');
  return { page, errors };
}

// The old version saved under the app's storage key; seed every key the app uses with that data.
async function seedPrevious(page, touched) {
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const old = savedByPrevious(today, touched ? { touched: true } : {});
  await page.evaluate(data => {
    const keys = new Set(['acme-bank:v1', ...Object.keys(localStorage).filter(k => k.startsWith('acme-bank'))]);
    localStorage.clear();
    for (const k of keys) localStorage.setItem(k, data);
  }, JSON.stringify(old));
}

for (const touched of [false, true]) {
  test(`browser: a returning visitor with previous-version data (${touched ? 'with own changes' : 'untouched'}) sees the mortgage without resetting`, async () => {
    const { page: firstPage } = await openFresh();
    const firstTotal = await firstPage.textContent('[data-testid=total-cash]');
    await firstPage.close();

    const { page, errors } = await openFresh();
    await seedPrevious(page, touched);
    await page.reload();
    await page.waitForSelector('#main h1');
    assert.equal(await page.textContent('[data-testid=total-cash]'), firstTotal, 'same cash total as a first-time visitor');
    await page.goto(base + '#loans');
    await page.waitForSelector('#main :text("Home Mortgage")');
    assert.ok((await page.textContent('#main')).includes('6604'), 'Jordan\'s mortgage (…6604) is listed');
    assert.deepEqual(errors, []);
    await page.close();
  });
}

test('browser: a current-version visitor\'s transfer survives a reload', async () => {
  const { page, errors } = await openFresh();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('#main h1');
  const before = await page.textContent('[data-testid=total-cash]');
  await page.goto(base + '#transfer');
  await page.selectOption('#t-from', 'chk');
  await page.selectOption('#t-to', 'crd');
  await page.fill('#t-amount', '100');
  await page.click('button[type=submit]');
  await page.click('[data-action=transfer-confirm]');
  await page.goto(base + '#overview');
  await page.reload();
  await page.waitForSelector('#main h1');
  assert.notEqual(await page.textContent('[data-testid=total-cash]'), before, 'the payment to the card is still there after reload');
  await page.goto(base + '#loans');
  await page.waitForSelector('#main :text("Home Mortgage")');
  assert.deepEqual(errors, []);
  await page.close();
});
