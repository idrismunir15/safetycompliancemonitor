/** Alerts Console & Severity Routing Channels View (Linear Triage + Verkada Alerts pattern) */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime } from '../api.js';

const ICON_SEARCH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
const ICON_WEBHOOK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';
const ICON_CHAT = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
const ICON_AUDIO = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';

function channelIconFor(type) {
  if (type === 'pa_audio') return ICON_AUDIO;
  if (type === 'slack' || type === 'teams') return ICON_CHAT;
  return ICON_WEBHOOK;
}

export class AlertsView {
  constructor(app) {
    this.app = app;
    this.tab = 'queue'; // 'queue' | 'channels'
    this.filter = 'ALL';
    this.searchQuery = '';
    this.container = null;
    this.cachedAlerts = [];
  }

  async render(container) {
    this.container = container;
    await this.draw();
  }

  applyFilters(alerts) {
    const q = this.searchQuery.trim().toLowerCase();
    return alerts.filter((a) => {
      if (this.filter === 'ACTIVE' && a.status !== 'ACTIVE') return false;
      if (this.filter === 'RESOLVED' && a.status !== 'RESOLVED') return false;
      if (this.filter === 'PREEMPTIVE' && !(a.alert_kind === 'PREEMPTIVE' || a.severity === 'PREEMPTIVE')) return false;
      if (this.filter === 'CRITICAL' && a.severity !== 'CRITICAL') return false;
      if (this.filter === 'PPE') {
        const cat = String(a.violation_category || '').toLowerCase();
        const rc = String(a.rule_code || '').toUpperCase();
        if (!(cat === 'ppe' || rc.startsWith('PPE_') || rc === 'OG_FR_PPE' || rc === 'HC_CLINICAL_PPE')) return false;
      }
      if (this.filter === 'MANUAL' && a.alert_kind !== 'MANUAL_FLAG') return false;

      if (q) {
        const hay = `${a.title || ''} ${a.zone_name || ''} ${a.rule_code || ''} ${a.regulatory_ref || ''} ${a.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  async draw() {
    if (!this.container) return;
    const siteParam = this.app.currentSiteId ? `?site_id=${encodeURIComponent(this.app.currentSiteId)}&limit=80` : '?limit=80';
    const [alerts, channels, deliveries] = await Promise.all([
      apiRequest(`/api/alerts${siteParam}`),
      apiRequest('/api/alert-channels'),
      apiRequest('/api/alert-deliveries?limit=25'),
    ]);

    this.cachedAlerts = alerts;
    const filtered = this.applyFilters(alerts);

    this.container.innerHTML = `
      <div class="tab-strip" role="tablist" aria-label="Alerts sections">
        <button id="tab-alerts-queue" class="tab-btn" role="tab" aria-selected="${this.tab === 'queue' ? 'true' : 'false'}" type="button">
          <span>Alert Queue</span>
          <span class="tab-count">${alerts.length}</span>
        </button>
        <button id="tab-alerts-channels" class="tab-btn" role="tab" aria-selected="${this.tab === 'channels' ? 'true' : 'false'}" type="button">
          <span>Routing &amp; Channels</span>
          <span class="tab-count">${channels.length}</span>
        </button>
        <div style="margin-inline-start:auto;display:flex;gap:8px;padding-bottom:6px;flex-shrink:0;">
          <button id="btn-fire-test-alert" class="btn btn-secondary btn-sm" type="button">Simulate Pre-emptive Alert</button>
          <button id="btn-flag-violation-toolbar" class="btn btn-primary btn-sm" type="button">+ Flag Violation</button>
        </div>
      </div>

      ${this.tab === 'queue' ? this.renderQueueHtml(filtered) : this.renderChannelsHtml(channels, deliveries)}
    `;

    this.bindEvents();
  }

  renderQueueRowsHtml(alerts) {
    if (!alerts.length) {
      return '<tr><td colspan="6" class="rail-empty">No alerts matching this filter or search query.</td></tr>';
    }
    return alerts.map((a) => `
      <tr class="alert-row" data-alert-id="${escHtml(a.id)}" style="cursor:pointer;">
        <td>
          <div class="toolbar-group" style="gap:4px;">
            <span class="badge ${badgeClassFor(a.severity)}">${escHtml(a.severity)}${a.tti_seconds != null ? ` · ${a.tti_seconds}s` : ''}</span>
            ${a.alert_kind === 'MANUAL_FLAG' ? '<span class="mono-tag mono-tag-sm">MANUAL</span>' : ''}
          </div>
        </td>
        <td>
          <div class="cell-title">${escHtml(a.title)}</div>
          <div class="cell-sub">
            <span>${escHtml(a.zone_name)}</span>
            <span>· Risk ${Math.round(a.risk_score)}</span>
            ${a.violation_category ? `<span class="mono-tag mono-tag-sm">${escHtml(String(a.violation_category).toUpperCase())}</span>` : ''}
          </div>
        </td>
        <td>
          <div><span class="mono-tag mono-tag-sm">${escHtml(a.regulatory_ref)}</span></div>
          <div class="cell-sub">${escHtml(this.app.standardShort(a.standard_framework || 'osha_ansi'))}</div>
        </td>
        <td><span class="badge ${badgeClassFor(a.status)}">${escHtml(a.status)}</span></td>
        <td style="color:var(--ink-muted);white-space:nowrap;">${formatRelativeTime(a.created_at)}</td>
        <td class="cell-actions" data-stop-row="true">
          ${a.status === 'ACTIVE' ? `
            <button class="btn btn-secondary btn-xs act-ack-btn" data-id="${escHtml(a.id)}" type="button">Acknowledge</button>
            <button class="btn btn-primary btn-xs act-res-btn" data-id="${escHtml(a.id)}" type="button">Resolve</button>
          ` : a.status === 'ACKNOWLEDGED' ? `
            <button class="btn btn-primary btn-xs act-res-btn" data-id="${escHtml(a.id)}" type="button">Resolve</button>
          ` : `<span style="font-size:12px;color:var(--ink-muted);">${escHtml(a.acknowledged_by || 'Closed')}</span>`}
        </td>
      </tr>
    `).join('');
  }

  renderQueueHtml(alerts) {
    const filters = [
      { id: 'ALL', label: 'All' },
      { id: 'ACTIVE', label: 'Active' },
      { id: 'PPE', label: 'PPE Violations' },
      { id: 'MANUAL', label: 'Manual Flags' },
      { id: 'PREEMPTIVE', label: 'Pre-emptive' },
      { id: 'CRITICAL', label: 'Critical' },
      { id: 'RESOLVED', label: 'Resolved' },
    ];
    return `
      <div class="alerts-filter-bar">
        <div class="chip-group" role="group" aria-label="Filter alerts">
          ${filters.map((f) => `
            <button class="chip-btn alert-filter-btn ${this.filter === f.id ? 'active' : ''}" data-filter="${f.id}" type="button">${f.label}</button>
          `).join('')}
        </div>
        <div class="search-wrap">
          ${ICON_SEARCH}
          <label for="alert-search-input" class="sr-only">Search alerts</label>
          <input id="alert-search-input" class="input" type="search" value="${escHtml(this.searchQuery)}" placeholder="Filter by title, zone, rule, clause..." />
        </div>
      </div>

      <div class="card">
        <div class="table-wrap" tabindex="0" role="region" aria-label="Safety alert queue">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col">Severity</th>
                <th scope="col">Event &amp; Zone</th>
                <th scope="col">Standard &amp; Framework</th>
                <th scope="col">Status</th>
                <th scope="col">When</th>
                <th scope="col" style="text-align:end;">Actions</th>
              </tr>
            </thead>
            <tbody id="alerts-table-body">
              ${this.renderQueueRowsHtml(alerts)}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  renderChannelsHtml(channels, deliveries) {
    return `
      <div class="charts-grid">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Configured Dispatch Channels</h2>
              <div class="card-sub">Route alerts by severity across webhooks, chat, and PA audio</div>
            </div>
            <button id="btn-new-channel" class="btn btn-primary btn-sm" type="button">+ Add Channel</button>
          </div>
          <div>
            ${channels.map((ch) => `
              <div class="channel-row">
                <div class="channel-left">
                  <div class="channel-icon">${channelIconFor(ch.channel_type)}</div>
                  <div>
                    <div class="cell-title" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span>${escHtml(ch.name)}</span>
                      <span class="mono-tag mono-tag-sm">${escHtml(ch.channel_type)}</span>
                    </div>
                    <div class="cell-sub">
                      <span>Min Severity: <strong>${escHtml(ch.min_severity)}</strong></span>
                      <span>· ${ch.endpoint_url ? escHtml(ch.endpoint_url) : 'Built-in internal pipeline'}</span>
                    </div>
                  </div>
                </div>
                <div class="toolbar-group" style="flex-wrap:nowrap;">
                  <button class="btn btn-secondary btn-xs test-ch-btn" data-ch-id="${escHtml(ch.id)}" type="button">Test</button>
                  <label class="switch" aria-label="Toggle ${escHtml(ch.name)}">
                    <input type="checkbox" class="toggle-ch-chk" data-ch-id="${escHtml(ch.id)}" ${ch.enabled ? 'checked' : ''} />
                    <span class="switch-slider"></span>
                  </label>
                </div>
              </div>
            `).join('')}
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="delivery-log-title">Recent Delivery Audit Log</h2>
              <div class="card-sub">Latest webhook &amp; PA notification dispatches</div>
            </div>
          </div>
          <div class="table-wrap" tabindex="0" role="region" aria-labelledby="delivery-log-title">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Channel</th>
                  <th scope="col">Status</th>
                  <th scope="col">Detail</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                ${deliveries.map((d) => `
                  <tr>
                    <td><span class="cell-title">${escHtml(d.channel_name)}</span></td>
                    <td><span class="badge ${badgeClassFor(d.delivery_status)}">${escHtml(d.delivery_status)}</span></td>
                    <td style="font-size:12px;color:var(--ink-secondary);">${escHtml(d.detail)}</td>
                    <td style="color:var(--ink-muted);white-space:nowrap;">${formatRelativeTime(d.delivered_at)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
  }

  bindRowActions() {
    this.container?.querySelectorAll('[data-stop-row="true"]').forEach((cell) => {
      cell.addEventListener('click', (e) => e.stopPropagation());
    });
    this.container?.querySelectorAll('.act-ack-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/alerts/${encodeURIComponent(btn.getAttribute('data-id'))}`, {
          method: 'PATCH',
          body: { status: 'ACKNOWLEDGED', acknowledged_by: 'Shift Supervisor' },
        });
        this.app.refreshAlertBadge();
        await this.draw();
      });
    });
    this.container?.querySelectorAll('.act-res-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/alerts/${encodeURIComponent(btn.getAttribute('data-id'))}`, {
          method: 'PATCH',
          body: { status: 'RESOLVED', acknowledged_by: 'HSE Officer' },
        });
        this.app.refreshAlertBadge();
        await this.draw();
      });
    });
    this.container?.querySelectorAll('.alert-row').forEach((row) => {
      row.addEventListener('click', () => this.openAlertModal(row.getAttribute('data-alert-id')));
    });
  }

  bindEvents() {
    document.getElementById('tab-alerts-queue')?.addEventListener('click', () => { this.tab = 'queue'; this.draw(); });
    document.getElementById('tab-alerts-channels')?.addEventListener('click', () => { this.tab = 'channels'; this.draw(); });

    document.getElementById('btn-flag-violation-toolbar')?.addEventListener('click', () => {
      this.app.openFlagModal({
        site_id: this.app.currentSiteId || (this.app.sites[0]?.id || 'site-alpha'),
        zone_name: 'Monitored Work Zone',
      }, async () => {
        await this.draw();
      });
    });

    document.getElementById('btn-fire-test-alert')?.addEventListener('click', async () => {
      await apiRequest('/api/alerts/test', {
        method: 'POST',
        body: {
          site_id: this.app.currentSiteId || 'site-alpha',
          camera_id: 'cam-02',
          severity: 'PREEMPTIVE',
          title: 'Pre-emptive Forklift Crossing Test (TTI 2.8s)',
          description: 'Verification alert triggered from Alerts Console.',
        },
      });
      this.app.refreshAlertBadge();
      await this.draw();
    });

    this.container.querySelectorAll('.alert-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filter = btn.getAttribute('data-filter');
        this.container.querySelectorAll('.alert-filter-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        const tbody = document.getElementById('alerts-table-body');
        if (tbody) {
          tbody.innerHTML = this.renderQueueRowsHtml(this.applyFilters(this.cachedAlerts));
          this.bindRowActions();
        }
      });
    });

    document.getElementById('alert-search-input')?.addEventListener('input', (e) => {
      this.searchQuery = e.target.value;
      const tbody = document.getElementById('alerts-table-body');
      if (tbody) {
        tbody.innerHTML = this.renderQueueRowsHtml(this.applyFilters(this.cachedAlerts));
        this.bindRowActions();
      }
    });

    this.bindRowActions();

    this.container.querySelectorAll('.test-ch-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await apiRequest(`/api/alert-channels/${encodeURIComponent(btn.getAttribute('data-ch-id'))}/test`, { method: 'POST' });
        this.app.toast(`${res.channel_name}: ${res.delivery_status} (${res.detail})`);
      });
    });

    this.container.querySelectorAll('.toggle-ch-chk').forEach((chk) => {
      chk.addEventListener('change', async () => {
        await apiRequest(`/api/alert-channels/${encodeURIComponent(chk.getAttribute('data-ch-id'))}`, {
          method: 'PATCH',
          body: { enabled: chk.checked },
        });
        this.app.toast('Channel status updated.');
      });
    });

    document.getElementById('btn-new-channel')?.addEventListener('click', () => this.openNewChannelModal());
  }

  async openAlertModal(alertId) {
    const a = await apiRequest(`/api/alerts/${encodeURIComponent(alertId)}`);
    const html = `
      <div class="card-header">
        <div class="toolbar-group" style="gap:6px;">
          <span class="badge ${badgeClassFor(a.severity)}">${escHtml(a.severity)}</span>
          <span class="badge ${badgeClassFor(a.status)}">${escHtml(a.status)}</span>
          ${a.violation_category ? `<span class="mono-tag mono-tag-sm">${escHtml(String(a.violation_category).toUpperCase())}</span>` : ''}
        </div>
        <button id="modal-close-btn" class="btn-icon" type="button" aria-label="Close modal">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <div class="card-body" style="display:flex;flex-direction:column;gap:12px;">
        <h1 id="modal-title" style="margin:0;font-size:16px;font-weight:650;letter-spacing:-0.015em;">${escHtml(a.title)}</h1>
        <div style="font-size:13px;color:var(--ink-secondary);">${escHtml(a.description)}</div>
        ${a.snapshot_url ? `<img src="${escHtml(a.snapshot_url)}" alt="Evidence snapshot" style="width:100%;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);" />` : ''}
        <div class="detail-kv-grid">
          <div><strong>Zone:</strong> ${escHtml(a.zone_name)}</div>
          <div><strong>Category:</strong> ${escHtml((a.violation_category || 'safety').toUpperCase())}</div>
          <div><strong>Framework:</strong> ${escHtml(this.app.standardLabel(a.standard_framework || 'osha_ansi'))}</div>
          <div><strong>Cited Clause:</strong> ${escHtml(a.regulatory_ref)}</div>
          <div><strong>Risk Score:</strong> ${a.risk_score}</div>
          <div><strong>TTI Forecast:</strong> ${a.tti_seconds != null ? `${a.tti_seconds}s` : 'N/A'}</div>
        </div>
        <div>
          <div class="card-sub" style="font-weight:600;color:var(--ink-secondary);margin-bottom:5px;">Routed Targets</div>
          <div class="toolbar-group" style="gap:5px;">
            ${(a.routed_targets || []).map((t) => `<span class="mono-tag mono-tag-sm">${escHtml(t)}</span>`).join('')}
          </div>
        </div>
        <div class="modal-footer">
          <button id="modal-fp-btn" class="btn btn-secondary btn-sm" type="button">False Positive</button>
          ${a.status !== 'RESOLVED' ? '<button id="modal-resolve-btn" class="btn btn-primary btn-sm" type="button">Mark Resolved</button>' : ''}
        </div>
      </div>
    `;
    this.app.openModal(html);
    document.getElementById('modal-close-btn')?.addEventListener('click', () => this.app.closeModal());
    document.getElementById('modal-resolve-btn')?.addEventListener('click', async () => {
      await apiRequest(`/api/alerts/${encodeURIComponent(a.id)}`, { method: 'PATCH', body: { status: 'RESOLVED', acknowledged_by: 'HSE Officer' } });
      this.app.closeModal();
      this.app.refreshAlertBadge();
      await this.draw();
    });
    document.getElementById('modal-fp-btn')?.addEventListener('click', async () => {
      await apiRequest(`/api/alerts/${encodeURIComponent(a.id)}`, { method: 'PATCH', body: { status: 'FALSE_POSITIVE', acknowledged_by: 'HSE Officer' } });
      this.app.closeModal();
      this.app.refreshAlertBadge();
      await this.draw();
    });
  }

  openNewChannelModal() {
    const html = `
      <div class="card-header">
        <div>
          <h1 id="modal-title" class="card-title">Add Alert Routing Channel</h1>
          <div class="card-sub">Dispatch real-time safety notifications by severity threshold</div>
        </div>
        <button id="modal-close-btn" class="btn-icon" type="button" aria-label="Close modal">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <form id="new-channel-form" class="card-body" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field">
          <label for="ch-name">Channel Name</label>
          <input id="ch-name" class="input" required autofocus placeholder="e.g., Operations Slack #hse-alerts" />
        </div>
        <div class="form-grid">
          <div class="field">
            <label for="ch-type">Channel Type</label>
            <select id="ch-type" class="select">
              <option value="webhook">HTTPS Webhook</option>
              <option value="slack">Slack Incoming Webhook</option>
              <option value="teams">Microsoft Teams Webhook</option>
              <option value="pa_audio">Floor PA Audio</option>
            </select>
          </div>
          <div class="field">
            <label for="ch-sev">Minimum Severity</label>
            <select id="ch-sev" class="select">
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH" selected>HIGH</option>
              <option value="PREEMPTIVE">PREEMPTIVE</option>
              <option value="CRITICAL">CRITICAL</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="ch-url">Webhook Endpoint URL (optional for PA Audio)</label>
          <input id="ch-url" class="input" placeholder="https://hooks.example.com/services/..." />
        </div>
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn btn-secondary" type="button">Cancel</button>
          <button class="btn btn-primary" type="submit">Save Channel</button>
        </div>
      </form>
    `;
    this.app.openModal(html);
    document.getElementById('modal-close-btn')?.addEventListener('click', () => this.app.closeModal());
    document.getElementById('modal-cancel-btn')?.addEventListener('click', () => this.app.closeModal());
    document.getElementById('new-channel-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiRequest('/api/alert-channels', {
        method: 'POST',
        body: {
          name: document.getElementById('ch-name').value.trim(),
          channel_type: document.getElementById('ch-type').value,
          min_severity: document.getElementById('ch-sev').value,
          endpoint_url: document.getElementById('ch-url').value.trim(),
          enabled: true,
        },
      });
      this.app.closeModal();
      this.app.toast('Alert channel saved.');
      await this.draw();
    });
  }
}
