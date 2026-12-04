// Money is always whole cents (integers). Never do arithmetic on dollar floats.

// Parse what a person typed into an amount box. Returns { cents } or { error }.
export function parseAmount(text) {
  const raw = String(text ?? '').trim().replace(/^\$/, '').replace(/,/g, '');
  if (raw === '') return { error: 'Enter an amount.' };
  if (!/^\d+(\.\d{0,2})?$/.test(raw)) {
    if (/^\d+\.\d{3,}$/.test(raw)) return { error: 'Use at most two decimal places.' };
    if (raw.startsWith('-')) return { error: 'Enter a positive amount.' };
    return { error: 'Enter an amount like 125.00.' };
  }
  const [whole, frac = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) return { error: 'That amount is too large.' };
  if (cents === 0) return { error: 'Enter an amount greater than $0.00.' };
  return { cents };
}

// 123456 -> "$1,234.56"; -500 -> "-$5.00". signed: true adds "+" to positive amounts.
export function formatMoney(cents, { signed = false } = {}) {
  const neg = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const text = `$${dollars}.${String(abs % 100).padStart(2, '0')}`;
  if (neg) return `-${text}`;
  return signed && cents > 0 ? `+${text}` : text;
}

// Whole dollars for chart labels: 123456 -> "$1,235"
export function formatDollars(cents) {
  const neg = cents < 0;
  const text = '$' + Math.round(Math.abs(cents) / 100).toLocaleString('en-US');
  return neg ? `-${text}` : text;
}
