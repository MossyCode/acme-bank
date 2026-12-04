// The cash chart: one solid mass for 90 days of cash, drawn at the box's real pixel size.
import { parseDay } from './dates.js';
import { formatDollars } from './money.js';

const observers = new WeakMap();

function niceStep(range) {
  const raw = range / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
}

export function drawCash(box, series) {
  const draw = () => {
    const W = box.clientWidth, H = box.clientHeight;
    if (!W || !H || !series.length) return;
    const top = 26, bottom = 24, right = W < 520 ? 12 : 56;
    const vals = series.map(p => p.cents);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const step = niceStep(Math.max(hi - lo, 100000));
    const y0 = Math.floor((lo - step * 0.6) / step) * step;
    const y1 = Math.ceil(hi / step) * step;
    const x = i => (i / (series.length - 1)) * (W - right);
    const y = v => top + (1 - (v - y0) / (y1 - y0)) * (H - top - bottom);
    let line = '';
    series.forEach((p, i) => { line += `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.cents).toFixed(1)}`; });
    const area = `${line}L${x(series.length - 1).toFixed(1)},${H - bottom}L0,${H - bottom}Z`;
    let grid = '';
    for (let v = y0 + step; v <= y1; v += step) {
      const yy = y(v).toFixed(1);
      grid += `<line x1="0" x2="${W - right}" y1="${yy}" y2="${yy}" stroke="currentColor" stroke-opacity=".14"/>`;
      if (right > 20) grid += `<text x="${W - right + 8}" y="${yy}" dy="4">${formatDollars(v).replace(/,\d{3}$/, 'k')}</text>`;
    }
    let months = '';
    series.forEach((p, i) => {
      if (p.day.endsWith('-01') && x(i) > 24 && x(i) < W - right - 24) {
        const name = parseDay(p.day).toLocaleDateString('en-US', { month: 'short' });
        months += `<line x1="${x(i)}" x2="${x(i)}" y1="${H - bottom}" y2="${H - bottom + 5}" stroke="currentColor" stroke-opacity=".5"/><text x="${x(i)}" y="${H - 6}" text-anchor="middle">${name}</text>`;
      }
    });
    const lx = x(series.length - 1), ly = y(vals.at(-1));
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cash over the last ${series.length} days, from ${formatDollars(vals[0])} to ${formatDollars(vals.at(-1))}" style="color:var(--mint-ink)">
      ${grid}
      <path d="${area}" fill="var(--mass)"/>
      ${months}
      <circle cx="${lx}" cy="${ly}" r="5" fill="var(--mint)" stroke="var(--mass)" stroke-width="3"/>
      <text x="${lx - 10}" y="${Math.max(ly - 12, 14)}" text-anchor="end" font-weight="600">Today</text>
    </svg>`;
  };
  observers.get(box)?.disconnect();
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  observers.set(box, ro);
  draw();
}
