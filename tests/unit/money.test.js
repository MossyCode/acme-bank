import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, formatMoney, formatDollars } from '../../src/money.js';

test('parses typed amounts into cents', () => {
  assert.deepEqual(parseAmount('125'), { cents: 12500 });
  assert.deepEqual(parseAmount('$1,234.5'), { cents: 123450 });
  assert.deepEqual(parseAmount(' 0.07 '), { cents: 7 });
  assert.deepEqual(parseAmount('19.'), { cents: 1900 });
});

test('rejects amounts a bank should not accept', () => {
  assert.match(parseAmount('').error, /Enter an amount/);
  assert.match(parseAmount('0').error, /greater than/);
  assert.match(parseAmount('12.345').error, /two decimal/);
  assert.match(parseAmount('-5').error, /positive/);
  assert.match(parseAmount('abc').error, /like 125.00/);
  assert.match(parseAmount('99999999999999999999').error, /too large/);
});

test('formats cents as dollars', () => {
  assert.equal(formatMoney(123456), '$1,234.56');
  assert.equal(formatMoney(-500), '-$5.00');
  assert.equal(formatMoney(7), '$0.07');
  assert.equal(formatMoney(2500, { signed: true }), '+$25.00');
  assert.equal(formatMoney(0, { signed: true }), '$0.00');
  assert.equal(formatDollars(123456), '$1,235');
  assert.equal(formatDollars(-99), '-$1');
});
