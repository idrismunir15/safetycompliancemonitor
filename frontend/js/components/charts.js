/** Theme-aware SVG charts for 7-day compliance trend & rule breakdown */

import { escHtml } from '../api.js';

export function renderTrendSvg(container, series) {
  if (!container) return;
  if (!series || !series.length) {
    container.innerHTML = '<div class="rail-empty">No trend data yet.</div>';
    return;
  }
  const w = 540;
  const h = 204;
  const padL = 46;
  const padR = 24;
  const plotInsetX = 14;
  const padT = 24;
  const padB = 30;
  const innerW = w - padL - padR - plotInsetX * 2;
  const innerH = h - padT - padB;

  const minY = 50;
  const maxY = 100;
  const coords = series.map((pt, idx) => {
    const x = padL + plotInsetX + (series.length > 1 ? (idx / (series.length - 1)) * innerW : innerW / 2);
    const y = padT + ((maxY - Math.max(minY, Math.min(maxY, pt.compliance_score))) / (maxY - minY)) * innerH;
    return { x, y, ...pt };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padT + innerH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  const gridLines = [60, 75, 90, 100].map((v) => {
    const gy = padT + ((maxY - v) / (maxY - minY)) * innerH;
    return `
      <line class="chart-grid-line" x1="${padL}" y1="${gy.toFixed(1)}" x2="${w - padR}" y2="${gy.toFixed(1)}" />
      <text class="chart-axis-text" x="${padL - 10}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end">${v}</text>
    `;
  }).join('');

  const dots = coords.map((c) => `
    <circle class="chart-dot" cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4">
      <title>${escHtml(c.date)}: ${c.compliance_score}%</title>
    </circle>
    <text class="chart-val-label" x="${c.x.toFixed(1)}" y="${(c.y - 10).toFixed(1)}" text-anchor="middle">${Math.round(c.compliance_score)}%</text>
    <text class="chart-axis-text" x="${c.x.toFixed(1)}" y="${h - 8}" text-anchor="middle">${escHtml(c.date)}</text>
  `).join('');

  const latest = series[series.length - 1];
  const caption = `7-day compliance score trend ending ${latest.date} at ${Math.round(latest.compliance_score)} percent.`;

  container.innerHTML = `
    <figure class="chart-figure">
      <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${escHtml(caption)}">
        <defs>
          <linearGradient id="aegisScoreArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style="stop-color: var(--accent-primary); stop-opacity: 0.22;" />
            <stop offset="100%" style="stop-color: var(--accent-primary); stop-opacity: 0.01;" />
          </linearGradient>
        </defs>
        ${gridLines}
        <path class="chart-area" d="${areaPath}" />
        <path class="chart-line" d="${linePath}" />
        ${dots}
      </svg>
      <figcaption class="sr-only">${escHtml(caption)}</figcaption>
    </figure>
  `;
}

export function renderRuleBars(container, items) {
  if (!container) return;
  if (!items || !items.length) {
    container.innerHTML = '<div class="rail-empty">Zero violations recorded.</div>';
    return;
  }
  const maxVal = Math.max(1, ...items.map((i) => i.count));
  container.innerHTML = items.map((item) => {
    const pct = Math.max(3, Math.round((item.count / maxVal) * 100));
    return `
      <div class="rule-bar-row">
        <div class="rule-bar-head">
          <span class="rule-bar-label">
            <span>${escHtml(item.label)}</span>
            <span class="mono-tag mono-tag-sm">${escHtml(item.rule_code)}</span>
          </span>
          <span class="rule-bar-count">${item.count}</span>
        </div>
        <div class="rule-bar-track">
          <div class="rule-bar-fill" style="width:${pct}%;"></div>
        </div>
      </div>
    `;
  }).join('');
}
