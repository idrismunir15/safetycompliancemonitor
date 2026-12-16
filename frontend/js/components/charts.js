/** Minimal, crisp SVG charts for 7-day compliance trend & rule breakdown */

import { escHtml } from '../api.js';

export function renderTrendSvg(container, series) {
  if (!container) return;
  if (!series || !series.length) {
    container.innerHTML = '<div style="color:var(--ink-muted);font-size:13px;">No trend data yet.</div>';
    return;
  }
  const w = 520;
  const h = 190;
  const padL = 36;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const minY = 50;
  const maxY = 100;
  const coords = series.map((pt, idx) => {
    const x = padL + (series.length > 1 ? (idx / (series.length - 1)) * innerW : innerW / 2);
    const y = padT + ((maxY - Math.max(minY, Math.min(maxY, pt.compliance_score))) / (maxY - minY)) * innerH;
    return { x, y, ...pt };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  const gridLines = [60, 75, 90, 100].map((v) => {
    const gy = padT + ((maxY - v) / (maxY - minY)) * innerH;
    return `
      <line x1="${padL}" y1="${gy.toFixed(1)}" x2="${w - padR}" y2="${gy.toFixed(1)}" stroke="hsl(60,6%,90%)" stroke-width="1" />
      <text x="${padL - 8}" y="${(gy + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="hsl(220,8%,54%)" font-family="JetBrains Mono, monospace">${v}</text>
    `;
  }).join('');

  const dots = coords.map((c) => `
    <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.5" fill="hsl(20,76%,48%)" stroke="#fff" stroke-width="1.5">
      <title>${escHtml(c.date)}: ${c.compliance_score}%</title>
    </circle>
    <text x="${c.x.toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="10" fill="hsl(220,8%,54%)">${escHtml(c.date)}</text>
  `).join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" style="width:100%;height:auto;display:block;">
      <defs>
        <linearGradient id="scoreArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="hsl(20,76%,48%)" stop-opacity="0.22" />
          <stop offset="100%" stop-color="hsl(20,76%,48%)" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridLines}
      <path d="${areaPath}" fill="url(#scoreArea)" />
      <path d="${linePath}" fill="none" stroke="hsl(20,76%,48%)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      ${dots}
    </svg>
  `;
}

export function renderRuleBars(container, items) {
  if (!container) return;
  if (!items || !items.length) {
    container.innerHTML = '<div style="color:var(--ink-muted);font-size:13px;">Zero violations recorded.</div>';
    return;
  }
  const maxVal = Math.max(1, ...items.map((i) => i.count));
  container.innerHTML = items.map((item) => {
    const pct = Math.round((item.count / maxVal) * 100);
    return `
      <div style="margin-bottom:12px;">
        <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px;">
          <span style="font-weight:550;">${escHtml(item.label)} <span class="mono-tag">${escHtml(item.rule_code)}</span></span>
          <span style="font-family:var(--font-mono);font-weight:600;font-variant-numeric:tabular-nums;">${item.count}</span>
        </div>
        <div style="height:8px;background:var(--bg-subtle);border-radius:4px;overflow:hidden;">
          <div style="height:100%;width:${pct}%;background:var(--accent-primary);border-radius:4px;"></div>
        </div>
      </div>
    `;
  }).join('');
}
