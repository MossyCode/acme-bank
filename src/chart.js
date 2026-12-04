// The cash chart: one solid mass for 90 days of cash, drawn at the box's real pixel size.
import { parseDay, formatDay } from './dates.js';
import { formatDollars, formatMoney } from './money.js';
import { cashPointAt } from './insights.js';

const observers = new WeakMap();

function niceStep(range) {
  const raw = range / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
}

export function drawCash(box, series, today) {
  let plot = null;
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
      <g class="cash-hover" visibility="hidden">
        <line x1="0" x2="0" y1="${top}" y2="${H - bottom}" stroke="var(--mass)" stroke-opacity=".5"/>
        <circle cx="0" cy="0" r="4.5" fill="var(--mint)" stroke="var(--mass)" stroke-width="2.5"/>
      </g>
    </svg><div class="cash-tip" data-testid="cash-tip" hidden><span class="cash-tip-day"></span> · <b class="cash-tip-amt"></b></div>`;
    plot = { W, right, x, y };
  };
  const hide = () => {
    box.querySelector('.cash-hover')?.setAttribute('visibility', 'hidden');
    const tip = box.querySelector('.cash-tip');
    if (tip) tip.hidden = true;
  };
  const move = e => {
    const g = box.querySelector('.cash-hover'), tip = box.querySelector('.cash-tip');
    if (!plot || !g || !tip) return;
    const rect = box.getBoundingClientRect();
    const p = cashPointAt(series, (e.clientX - rect.left) / (plot.W - plot.right));
    if (!p) return hide();
    const mx = plot.x(p.index), my = plot.y(p.cents);
    const [ln, dot] = g.children;
    ln.setAttribute('x1', mx); ln.setAttribute('x2', mx);
    dot.setAttribute('cx', mx); dot.setAttribute('cy', my);
    g.setAttribute('visibility', 'visible');
    tip.querySelector('.cash-tip-day').textContent = today ? formatDay(p.day, today) : p.day;
    tip.querySelector('.cash-tip-amt').textContent = formatMoney(p.cents);
    tip.hidden = false;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let left = mx + 12;
    if (left + tw > plot.W - 4) left = mx - 12 - tw;
    left = Math.max(4, Math.min(left, plot.W - tw - 4));
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(4, Math.min(my - th - 10, box.clientHeight - th - 4))}px`;
  };
  box.addEventListener('pointermove', move);
  box.addEventListener('pointerleave', hide);
  observers.get(box)?.disconnect();
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  observers.set(box, ro);
  draw();
}

// Smooth path through points (Catmull-Rom turned into cubic Béziers).
function smoothPath(pts) {
  if (!pts.length) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

// Interest vs principal in every monthly payment over the whole term (rows from amortizationSchedule:
// { day, interestCents, principalCents, balanceCents }), with the crossover month and today marked.
export function drawLoan(box, rows, today) {
  const years = rows.map(r => ({ ...r, year: Number(r.day.slice(0, 4)) }));
  const ci0 = years.findIndex(p => p.principalCents > p.interestCents);
  const crossover = ci0 < 0 ? null : years[ci0].year;
  const monthLabel = day => parseDay(day).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  let geo = null;
  const draw = () => {
    const W = box.clientWidth, H = box.clientHeight;
    if (!W || !H || !years.length) return;
    const top = 18, bottom = 26, left = W < 520 ? 8 : 12, right = W < 520 ? 12 : 56;
    const hi = Math.max(...years.map(p => Math.max(p.interestCents, p.principalCents)), 100);
    const step = niceStep(hi);
    const y1 = Math.ceil(hi / step) * step;
    const last = Math.max(1, years.length - 1);
    const x = i => left + (i / last) * (W - left - right);
    const y = v => top + (1 - v / y1) * (H - top - bottom);
    const base = H - bottom;
    const line = key => smoothPath(years.map((p, i) => [x(i), y(p[key])]));
    const area = key => `${line(key)}L${x(years.length - 1).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z`;
    let grid = '';
    for (let v = step; v <= y1; v += step) {
      const yy = y(v).toFixed(1);
      grid += `<line x1="${left}" x2="${W - right}" y1="${yy}" y2="${yy}" stroke="currentColor" stroke-opacity=".12"/>`;
      if (right > 20) grid += `<text x="${W - right + 8}" y="${yy}" dy="4">${formatDollars(v).replace(/,\d{3}$/, 'k')}</text>`;
    }
    const every = W < 520 ? 10 : 5;
    let ticks = '';
    years.forEach((p, i) => {
      const jan = p.day.slice(5, 7) === '01';
      if (jan && p.year % every === 0 && x(i) > 20 && x(i) < W - right - 20) {
        ticks += `<line x1="${x(i)}" x2="${x(i)}" y1="${base}" y2="${base + 4}" stroke="currentColor" stroke-opacity=".5"/><text x="${x(i)}" y="${H - 6}" text-anchor="middle">${p.year}</text>`;
      }
    });
    const ci = ci0;
    const flip = ci >= 0 && x(ci) > W / 2;
    const cross = ci < 0 ? '' : `<g data-marker="crossover"><line x1="${x(ci)}" x2="${x(ci)}" y1="${top}" y2="${base}" stroke="currentColor" stroke-dasharray="4 4" stroke-opacity=".6"/>
      <text x="${x(ci) + (flip ? -6 : 6)}" y="${top + 12}" text-anchor="${flip ? 'end' : 'start'}" font-weight="600">${crossover}: principal overtakes interest</text></g>`;
    const ti = today ? years.findIndex(p => p.day >= today) : -1;
    const now = ti < 0 ? '' : `<g data-marker="today"><line x1="${x(ti)}" x2="${x(ti)}" y1="${base}" y2="${base - 8}" stroke="currentColor" stroke-width="2"/><text x="${x(ti)}" y="${base - 12}" text-anchor="middle" font-weight="600">Today</text></g>`;
    const first = years[0], end = years.at(-1);
    const label = `How each monthly payment splits between interest and principal, ${monthLabel(first.day)} to ${monthLabel(end.day)}. Interest falls from ${formatMoney(first.interestCents)} a month while principal rises from ${formatMoney(first.principalCents)}${crossover ? `; principal overtakes interest in ${crossover}` : ''}. The yearly schedule below has the figures.`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">
      ${grid}
      <path data-series="interest" d="${area('interestCents')}" fill="var(--loan-int)" fill-opacity=".2" stroke="var(--loan-int)" stroke-width="2.5"/>
      <path data-series="principal" d="${area('principalCents')}" fill="var(--loan-prin)" fill-opacity=".2" stroke="var(--loan-prin)" stroke-width="2.5"/>
      ${cross}${now}${ticks}
      <g class="loan-hover" visibility="hidden">
        <line x1="0" x2="0" y1="${top}" y2="${base}" stroke="currentColor" stroke-opacity=".45"/>
        <circle r="4.5" fill="var(--loan-int)" stroke="var(--bg)" stroke-width="2"/>
        <circle r="4.5" fill="var(--loan-prin)" stroke="var(--bg)" stroke-width="2"/>
      </g>
    </svg><div class="cash-tip loan-tip" data-testid="loan-tip" hidden></div>`;
    geo = { W, left, right, x, y };
  };
  const hide = () => {
    box.querySelector('.loan-hover')?.setAttribute('visibility', 'hidden');
    const tip = box.querySelector('.loan-tip');
    if (tip) tip.hidden = true;
  };
  const move = e => {
    const g = box.querySelector('.loan-hover'), tip = box.querySelector('.loan-tip');
    if (!geo || !g || !tip) return;
    const rect = box.getBoundingClientRect();
    const points = years.map(p => ({ day: p.day, cents: p.balanceCents }));
    const hit = cashPointAt(points, (e.clientX - rect.left - geo.left) / (geo.W - geo.left - geo.right));
    if (!hit) return hide();
    const p = years[hit.index];
    const mx = geo.x(hit.index);
    const [ln, di, dp] = g.children;
    ln.setAttribute('x1', mx); ln.setAttribute('x2', mx);
    di.setAttribute('cx', mx); di.setAttribute('cy', geo.y(p.interestCents));
    dp.setAttribute('cx', mx); dp.setAttribute('cy', geo.y(p.principalCents));
    g.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${monthLabel(p.day)}</b> · Interest <b>${formatMoney(p.interestCents)}</b> · Principal <b>${formatMoney(p.principalCents)}</b> · Balance <b>${formatMoney(p.balanceCents)}</b>`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    let lx = mx + 12;
    if (lx + tw > geo.W - 4) lx = mx - 12 - tw;
    tip.style.left = `${Math.max(4, Math.min(lx, geo.W - tw - 4))}px`;
    tip.style.top = '4px';
  };
  box.addEventListener('pointermove', move);
  box.addEventListener('pointerleave', hide);
  observers.get(box)?.disconnect();
  const ro = new ResizeObserver(draw);
  ro.observe(box);
  observers.set(box, ro);
  draw();
}
