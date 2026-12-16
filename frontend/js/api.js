/** Lightweight REST API wrapper & formatting helpers */

export async function apiRequest(path, options = {}) {
  const opts = { ...options };
  if (opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object') {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const resp = await fetch(path, opts);
  const text = await resp.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!resp.ok) {
    const detail = (data && data.detail) || `HTTP ${resp.status}`;
    throw new Error(detail);
  }
  return data;
}

export function escHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderMarkdown(md) {
  const lines = String(md || '').split('\n');
  let html = '';
  let inList = false;

  const fmtInline = (txt) =>
    escHtml(txt)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      if (inList) { html += '</ul>'; inList = false; }
      continue;
    }
    if (line.startsWith('### ')) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h3>${fmtInline(line.slice(4))}</h3>`;
    } else if (line.startsWith('## ')) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h2>${fmtInline(line.slice(3))}</h2>`;
    } else if (line.startsWith('# ')) {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<h1>${fmtInline(line.slice(2))}</h1>`;
    } else if (/^[-*]\s+/.test(line.trim())) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${fmtInline(line.trim().replace(/^[-*]\s+/, ''))}</li>`;
    } else if (/^\d+\.\s+/.test(line.trim())) {
      if (!inList) { html += '<ul>'; inList = true; }
      html += `<li>${fmtInline(line.trim().replace(/^\d+\.\s+/, ''))}</li>`;
    } else {
      if (inList) { html += '</ul>'; inList = false; }
      html += `<p style="margin:6px 0;">${fmtInline(line)}</p>`;
    }
  }
  if (inList) html += '</ul>';
  return html;
}

export function badgeClassFor(val) {
  const v = String(val || '').toUpperCase();
  if (v === 'SAFE' || v === 'RESOLVED' || v === 'ONLINE' || v === 'DELIVERED' || v === 'DISPATCHED') return 'badge-safe';
  if (v === 'PREEMPTIVE' || v === 'WATCH' || v === 'ACKNOWLEDGED') return 'badge-preemptive';
  if (v === 'CRITICAL' || v === 'HIGH' || v === 'FAILED' || v === 'ACTIVE') return 'badge-critical';
  if (v === 'MEDIUM') return 'badge-medium';
  return 'badge-neutral';
}

export function formatRelativeTime(isoStr) {
  if (!isoStr) return '—';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  const diffSec = Math.max(0, Math.round((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return dt.toLocaleDateString();
}
