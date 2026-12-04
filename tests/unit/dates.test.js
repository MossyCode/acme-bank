import test from 'node:test';
import assert from 'node:assert/strict';
import { localDay, addDays, daysBetween, isValidDay, formatDay, monthName } from '../../src/dates.js';

test('local day uses the local calendar, not UTC', () => {
  assert.equal(localDay(new Date(2026, 11, 3, 23, 30)), '2026-12-03');
});

test('adds days across month and year ends', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(daysBetween('2026-12-01', '2026-12-25'), 24);
});

test('validates calendar days', () => {
  assert.ok(isValidDay('2028-02-29'));
  assert.ok(!isValidDay('2026-02-30'));
  assert.ok(!isValidDay('12/03/2026'));
});

test('formats days relative to today', () => {
  const today = '2026-12-03';
  assert.equal(formatDay('2026-12-03', today), 'Today');
  assert.equal(formatDay('2026-12-02', today), 'Yesterday');
  assert.equal(formatDay('2026-12-04', today), 'Tomorrow');
  assert.equal(formatDay('2026-11-30', today), 'Mon, Nov 30');
  assert.equal(formatDay('2026-10-09', today), 'Oct 9');
  assert.equal(formatDay('2025-10-09', today), 'Oct 9, 2025');
  assert.equal(monthName('2026-12'), 'December');
});
