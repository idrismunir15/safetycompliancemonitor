/** Alerts Console & Severity Routing Channels View */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime } from '../api.js';

export class AlertsView {
  constructor(app) {
    this.app = app;
    this.tab = 'queue'; // 'queue' | 'channels'
    this.filter = 'ALL'; // 'ALL' | 'ACTIVE' | 'PREEMPTIVE' | 'CRITICAL' | 'RESOLVED'
    this.container = null;
  }

  async render(container) {
    this.container = container;
    await this.draw();
  }

  async draw() {
    if (!this.container) return;
    const siteParam = this.app.currentSiteId ? `?site_id=${encodeURIComponent(this.app.currentSiteId)}&limit=80` : '?limit=80';
    const [alerts, channels, deliveries] = await Promise.all([
      apiRequest(`/api/alerts${siteParam}`),
      apiRequest('/api/alert-channels'),
      apiRequest('/api/alert-deliveries?limit=25'),
    ]);

    const filtered = alerts.filter((a) => {
      if (this.filter === 'ACTIVE') return a.status === 'ACTIVE';
      if (this.filter === 'RESOLVED') return a.status === 'RESOLVED';
      if (this.filter === 'PREEMPTIVE') return a.alert_kind === 'PREEMPTIVE' || a.severity === 'PREEMPTIVE';
      if (this.filter === 'CRITICAL') return a.severity === 'CRITICAL';
      if (this.filter === 'PPE') {
        const cat = String(a.violation_category || '').toLowerCase();
        const rc = String(a.rule_code || '').toUpperCase();
        return cat === 'ppe' || rc.startsWith('PPE_') || rc === 'OG_FR_PPE' || rc === 'HC_CLINICAL_PPE';
      }
      if (this.filter === 'MANUAL') return a.alert_kind === 'MANUAL_FLAG';
      return true;
    });

    this.container.innerHTML = `
      <div class="view-toolbar">
        <div class="segmented">
          <button id="tab-alerts-queue" class="${this.tab === 'queue' ? 'active' : ''}" type="button">Alert Queue (${alerts.length})</button>
          <button id="tab-alerts-channels" class="${this.tab === 'channels' ? 'active' : ''}" type="button">Routing & Channels (${channels.length})</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button id="btn-flag-violation-toolbar" class="btn btn-primary btn-sm" type="button">+ Flag Violation</button>
          <button id="btn-fire-test-alert" class="btn btn-secondary btn-sm" type="button">Simulate Pre-emptive Alert</button>
        </div>
      </div>

      ${this.tab === 'queue' ? this.renderQueueHtml(filtered) : this.renderChannelsHtml(channels, deliveries)}
    `;

    this.bindEvents(alerts, channels);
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
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;">
        ${filters.map((f) => `
          <button class="chip-btn alert-filter-btn ${this.filter === f.id ? 'active' : ''}"
                  style="${this.filter === f.id ? 'border-color:var(--ink-primary);background:var(--ink-primary);color:#fff;' : ''}"
                  data-filter="${f.id}" type="button">${f.label}</button>
        `).join('')}
      </div>

      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Severity</th>
                <th>Event & Zone</th>
                <th>Standard & Framework</th>
                <th>Status</th>
                <th>When</th>
                <th style="text-align:right;">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${alerts.map((a) => `
                <tr class="alert-row" data-alert-id="${escHtml(a.id)}" style="cursor:pointer;">
                  <td>
                    <span class="badge ${badgeClassFor(a.severity)}">${escHtml(a.severity)}${a.tti_seconds != null ? ` · ${a.tti_seconds}s` : ''}</span>
                    ${a.alert_kind === 'MANUAL_FLAG' ? '<div style="margin-top:4px;"><span class="mono-tag" style="font-size:10px;">MANUAL</span></div>' : ''}
                  </td>
                  <td>
                    <div style="font-weight:600;">${escHtml(a.title)}</div>
                    <div style="font-size:12px;color:var(--ink-muted);">
                      ${escHtml(a.zone_name)} · Risk ${Math.round(a.risk_score)}
                      ${a.violation_category ? ` · <span class="mono-tag" style="font-size:10px;">${escHtml(String(a.violation_category).toUpperCase())}</span>` : ''}
                    </div>
                  </td>
                  <td>
                    <div><span class="mono-tag">${escHtml(a.regulatory_ref)}</span></div>
                    <div style="font-size:11px;color:var(--ink-muted);margin-top:3px;">${escHtml(this.app.standardShort(a.standard_framework || 'osha_ansi'))}</div>
                  </td>
                  <td><span class="badge ${badgeClassFor(a.status)}">${escHtml(a.status)}</span></td>
                  <td style="color:var(--ink-muted);">${formatRelativeTime(a.created_at)}</td>
                  <td style="text-align:right;" onclick="event.stopPropagation();">
                    ${a.status === 'ACTIVE' ? `
                      <button class="btn btn-secondary btn-sm act-ack-btn" data-id="${escHtml(a.id)}" type="button">Acknowledge</button>
                      <button class="btn btn-primary btn-sm act-res-btn" data-id="${escHtml(a.id)}" type="button">Resolve</button>
                    ` : a.status === 'ACKNOWLEDGED' ? `
                      <button class="btn btn-primary btn-sm act-res-btn" data-id="${escHtml(a.id)}" type="button">Resolve</button>
                    ` : `<span style="font-size:12px;color:var(--ink-muted);">${escHtml(a.acknowledged_by || 'Closed')}</span>`}
                  </td>
                </tr>
              `).join('')}
              ${alerts.length === 0 ? `
                <tr><td colspan="6" style="text-align:center;color:var(--ink-muted);padding:24px;">No alerts matching this filter.</td></tr>
              ` : ''}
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
            <h2 class="card-title">Configured Dispatch Channels</h2>
            <button id="btn-new-channel" class="btn btn-primary btn-sm" type="button">+ Add Channel</button>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:12px;">
            ${channels.map((ch) => `
              <div style="border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:12px;display:flex;align-items:center;justify-content:space-between;gap:10px;">
                <div>
                  <div style="font-weight:600;font-size:13.5px;">${escHtml(ch.name)} <span class="mono-tag">${escHtml(ch.channel_type)}</span></div>
                  <div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">
                    Min Severity: <strong>${escHtml(ch.min_severity)}</strong> · ${ch.endpoint_url ? escHtml(ch.endpoint_url) : 'Built-in internal pipeline'}
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <button class="btn btn-secondary btn-sm test-ch-btn" data-ch-id="${escHtml(ch.id)}" type="button">Test</button>
                  <label class="switch">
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
            <h2 class="card-title">Recent Delivery Audit Log</h2>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr><th>Channel</th><th>Status</th><th>Detail</th><th>When</th></tr>
              </thead>
              <tbody>
                ${deliveries.map((d) => `
                  <tr>
                    <td><strong>${escHtml(d.channel_name)}</strong></td>
                    <td><span class="badge ${badgeClassFor(d.delivery_status)}">${escHtml(d.delivery_status)}</span></td>
                    <td style="font-size:12px;color:var(--ink-secondary);">${escHtml(d.detail)}</td>
                    <td style="color:var(--ink-muted);font-size:12px;">${formatRelativeTime(d.delivered_at)}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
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
        this.draw();
      });
    });

    this.container.querySelectorAll('.act-ack-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/alerts/${encodeURIComponent(btn.getAttribute('data-id'))}`, {
          method: 'PATCH',
          body: { status: 'ACKNOWLEDGED', acknowledged_by: 'Shift Supervisor' },
        });
        this.app.refreshAlertBadge();
        await this.draw();
      });
    });

    this.container.querySelectorAll('.act-res-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/alerts/${encodeURIComponent(btn.getAttribute('data-id'))}`, {
          method: 'PATCH',
          body: { status: 'RESOLVED', acknowledged_by: 'HSE Officer' },
        });
        this.app.refreshAlertBadge();
        await this.draw();
      });
    });

    this.container.querySelectorAll('.alert-row').forEach((row) => {
      row.addEventListener('click', () => this.openAlertModal(row.getAttribute('data-alert-id')));
    });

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
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="badge ${badgeClassFor(a.severity)}">${escHtml(a.severity)}</span>
          <span class="badge ${badgeClassFor(a.status)}">${escHtml(a.status)}</span>
          ${a.violation_category ? `<span class="mono-tag">${escHtml(String(a.violation_category).toUpperCase())}</span>` : ''}
        </div>
        <button id="modal-close-btn" class="btn-icon" type="button">✕</button>
      </div>
      <div class="card-body" style="display:flex;flex-direction:column;gap:12px;">
        <h3 style="margin:0;font-size:16px;">${escHtml(a.title)}</h3>
        <div style="font-size:13px;color:var(--ink-secondary);">${escHtml(a.description)}</div>
        ${a.snapshot_url ? `<img src="${escHtml(a.snapshot_url)}" alt="Evidence snapshot" style="width:100%;border-radius:6px;border:1px solid var(--border-subtle);" />` : ''}
        <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;font-size:12.5px;background:var(--bg-subtle);padding:10px;border-radius:6px;">
          <div><strong>Zone:</strong> ${escHtml(a.zone_name)}</div>
          <div><strong>Category:</strong> ${escHtml((a.violation_category || 'safety').toUpperCase())}</div>
          <div><strong>Framework:</strong> ${escHtml(this.app.standardLabel(a.standard_framework || 'osha_ansi'))}</div>
          <div><strong>Cited Clause:</strong> ${escHtml(a.regulatory_ref)}</div>
          <div><strong>Risk Score:</strong> ${a.risk_score}</div>
          <div><strong>TTI Forecast:</strong> ${a.tti_seconds != null ? `${a.tti_seconds}s` : 'N/A'}</div>
        </div>
        <div>
          <div style="font-size:12px;font-weight:600;margin-bottom:4px;">Routed Targets</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${(a.routed_targets || []).map((t) => `<span class="mono-tag">${escHtml(t)}</span>`).join('')}
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:8px;border-top:1px solid var(--border-subtle);">
          ${a.status !== 'RESOLVED' ? `<button id="modal-resolve-btn" class="btn btn-primary btn-sm" type="button">Mark Resolved</button>` : ''}
          <button id="modal-fp-btn" class="btn btn-secondary btn-sm" type="button">False Positive</button>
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
        <h3 class="card-title">Add Alert Routing Channel</h3>
        <button id="modal-close-btn" class="btn-icon" type="button">✕</button>
      </div>
      <form id="new-channel-form" class="card-body" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field">
          <label for="ch-name">Channel Name</label>
          <input id="ch-name" class="input" required placeholder="e.g., Operations Slack #hse-alerts" />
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
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button class="btn btn-primary" type="submit">Save Channel</button>
        </div>
      </form>
    `;
    this.app.openModal(html);
    document.getElementById('modal-close-btn')?.addEventListener('click', () => this.app.closeModal());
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
