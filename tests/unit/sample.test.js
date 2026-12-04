// Which demo data a visitor sees on load: sampleFingerprint and restoreDemo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSample, sampleFingerprint, restoreDemo } from '../../src/sample.js';
import { addDays } from '../../src/dates.js';

const TODAY = '2026-12-04';
const clone = v => JSON.parse(JSON.stringify(v));

test('fingerprint is a 16-character hex string, the same for the same builder on every day', () => {
  const fp = sampleFingerprint();
  assert.match(fp, /^[0-9a-f]{16}$/);
  for (let i = 0; i < 10; i++) {
    const day = addDays(TODAY, i * 41);
    assert.equal(restoreDemo(null, day).fingerprint, fp, `fresh sample on ${day}`);
  }
  // A different function object that builds the same sample hashes the same.
  assert.equal(sampleFingerprint(d => makeSample(d)), fp);
});

test('fingerprint changes when the sample changes (3 of 3 mutations)', () => {
  const fp = sampleFingerprint();
  const mutations = [
    d => ({ ...makeSample(d), loans: [] }),
    d => ({ ...makeSample(d), newField: true }),
    d => { const s = makeSample(d); s.accounts[0] = { ...s.accounts[0], name: s.accounts[0].name + '!' }; return s; },
  ];
  for (const build of mutations) assert.notEqual(sampleFingerprint(build), fp);
});

test('restoreDemo: nothing saved or junk gives a fresh sample for today with the fingerprint', () => {
  const fresh = restoreDemo(null, TODAY);
  assert.equal(fresh.builtOn, TODAY);
  assert.equal(fresh.fingerprint, sampleFingerprint());
  const { builtOn, fingerprint, ...rest } = fresh;
  assert.deepEqual(rest, clone(makeSample(TODAY)));
  for (const junk of [undefined, null, 'x', 7, true, [], {}]) assert.deepEqual(restoreDemo(junk, TODAY), fresh);
});

test('restoreDemo: a different or missing fingerprint is replaced, even when touched', () => {
  const fresh = restoreDemo(null, TODAY);
  assert.deepEqual(restoreDemo({ ...fresh, fingerprint: 'old', touched: true, loans: [] }, TODAY), fresh);
  const { fingerprint, ...noFp } = fresh;
  assert.deepEqual(restoreDemo({ ...noFp, touched: true }, TODAY), fresh);
});

test('restoreDemo: the version field is not consulted', () => {
  const fresh = restoreDemo(null, TODAY);
  const mine = { ...fresh, version: 99, touched: true };
  assert.equal(restoreDemo(mine, TODAY), mine);
  assert.deepEqual(restoreDemo({ ...fresh, fingerprint: 'old', version: 1 }, TODAY), fresh);
});

test('restoreDemo: current fingerprint keeps touched data on any day and untouched data built today', () => {
  const fresh = restoreDemo(null, TODAY);
  const mine = { ...fresh, touched: true, payees: [...fresh.payees, { id: 'p9', name: 'Mine' }] };
  assert.equal(restoreDemo(mine, TODAY), mine);
  assert.equal(restoreDemo(mine, addDays(TODAY, 30)), mine);
  assert.equal(restoreDemo(fresh, TODAY), fresh);
});

test('restoreDemo: current fingerprint, untouched, built earlier is rebuilt for today', () => {
  const old = restoreDemo(null, addDays(TODAY, -2));
  assert.deepEqual(restoreDemo(old, TODAY), restoreDemo(null, TODAY));
});

test('restoreDemo: a custom builder is used for both the fingerprint and the fresh sample', () => {
  const future = d => ({ ...makeSample(d), rewards: [1] });
  const saved = { ...restoreDemo(null, TODAY), touched: true };
  const got = restoreDemo(saved, TODAY, future);
  assert.deepEqual(got.rewards, [1]);
  assert.equal(got.fingerprint, sampleFingerprint(future));
});

test('restoreDemo is fast: under 50 ms per call', () => {
  const builder = d => ({ ...makeSample(d), timing: true });
  const t0 = performance.now();
  restoreDemo(null, TODAY, builder); // includes the one-off fingerprint
  assert.ok(performance.now() - t0 < 50);
  const saved = { fingerprint: 'old' };
  const t1 = performance.now();
  for (let i = 0; i < 5; i++) restoreDemo(saved, TODAY, builder);
  assert.ok((performance.now() - t1) / 5 < 50);
});
