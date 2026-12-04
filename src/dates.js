// Dates are local calendar days written as 'YYYY-MM-DD'. Never use toISOString for "today":
// it is UTC and is a day off in the evening in the Americas.

export function localDay(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// 'YYYY-MM-DD' -> Date at local midnight (new Date('YYYY-MM-DD') would be UTC midnight).
export function parseDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(day, n) {
  const date = parseDay(day);
  date.setDate(date.getDate() + n);
  return localDay(date);
}

export function daysBetween(a, b) {
  return Math.round((parseDay(b) - parseDay(a)) / 86400000);
}

export function isValidDay(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) return false;
  return localDay(parseDay(day)) === day;
}

export function monthKey(day) {
  return day.slice(0, 7);
}

const SHORT = { month: 'short', day: 'numeric' };

// 'Today', 'Yesterday', 'Mon, Nov 30' within a week, 'Nov 3' this year, 'Nov 3, 2025' otherwise.
export function formatDay(day, today) {
  const diff = daysBetween(day, today);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff === -1) return 'Tomorrow';
  const date = parseDay(day);
  if (diff > 1 && diff < 7) return date.toLocaleDateString('en-US', { weekday: 'short', ...SHORT });
  if (day.slice(0, 4) === today.slice(0, 4)) return date.toLocaleDateString('en-US', SHORT);
  return date.toLocaleDateString('en-US', { ...SHORT, year: 'numeric' });
}

export function formatLongDay(day) {
  return parseDay(day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

// 'YYYY-MM-DD' plus n calendar months, keeping the day of the month (clamped to the month's last day).
export function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const last = new Date(y, m - 1 + n + 1, 0).getDate();
  return localDay(new Date(y, m - 1 + n, Math.min(d, last)));
}

// The first 1st of a month strictly after `day`.
export function nextFirstAfter(day) {
  const [y, m] = day.split('-').map(Number);
  return localDay(new Date(y, m, 1));
}

export function monthName(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long' });
}
