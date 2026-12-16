/** Executive Compliance Reports & Analytics View */

import { apiRequest, escHtml, renderMarkdown } from '../api.js';
import { renderRuleBars, renderTrendSvg } from '../components/charts.js';

export class ReportsView {
  constructor(app) {
    this.app = app;
    this.generatedReport = null;
    this.container = null;
  }

  async render(container) {
    this.container = container;
    const siteParam = this.app.currentSiteId ? `?site_id=${encodeURIComponent(this.app.currentSiteId)}` : '';
    const overview = await apiRequest(`/api/reports/overview${siteParam}`);
    const k = overview.kpis;

    this.container.innerHTML = `
      <div class="view-toolbar">
        <div style="font-size:13px;color:var(--ink-secondary);">
          Automated compliance telemetry, pre-emptive hazard savings, and OSHA/ISO export tools.
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn btn-secondary btn-sm" href="/api/reports/export?format=csv${this.app.currentSiteId ? '&site_id=' + encodeURIComponent(this.app.currentSiteId) : ''}" download>Export CSV</a>
          <a class="btn btn-secondary btn-sm" href="/api/reports/export?format=json${this.app.currentSiteId ? '&site_id=' + encodeURIComponent(this.app.currentSiteId) : ''}" download>Export JSON</a>
          <a class="btn btn-secondary btn-sm" href="/api/reports/export?format=md${this.app.currentSiteId ? '&site_id=' + encodeURIComponent(this.app.currentSiteId) : ''}" download>Export .MD</a>
          <button id="btn-gen-shift-report" class="btn btn-primary btn-sm" type="button">Generate Shift Audit Report</button>
        </div>
      </div>

      <section class="kpi-strip" aria-label="Safety Compliance KPIs">
        <div class="kpi-card">
          <div class="kpi-label">Compliance Score</div>
          <div class="kpi-value" style="color:${k.compliance_score >= 85 ? 'var(--status-safe)' : 'var(--accent-primary)'};">${k.compliance_score}%</div>
          <div class="kpi-sub">Across ${k.total_inspections} media audits</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Pre-emptive Interventions</div>
          <div class="kpi-value" style="color:var(--status-preemptive);">${k.preemptive_prevented}</div>
          <div class="kpi-sub">Caught before collision/breach</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Open Safety Alerts</div>
          <div class="kpi-value" style="color:${k.active_alerts ? 'var(--status-critical)' : 'var(--status-safe)'};">${k.active_alerts}</div>
          <div class="kpi-sub">${k.ppe_violations ?? 0} PPE · ${k.resolved_alerts} resolved</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Monitored Cameras</div>
          <div class="kpi-value">${k.cameras_online} / ${k.cameras_total}</div>
          <div class="kpi-sub">Live 2 Hz pre-emption active</div>
        </div>
      </section>

      <div class="charts-grid">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">7-Day Compliance Score Trend</h2>
            <span class="mono-tag">ISO 45001 KPI</span>
          </div>
          <div class="card-body" id="chart-trend-host"></div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">Events by Safety Policy</h2>
            <span class="mono-tag">Deduplicated</span>
          </div>
          <div class="card-body" id="chart-rules-host"></div>
        </section>
      </div>

      <section class="card" id="shift-report-card">
        <div class="card-header">
          <h2 class="card-title">${this.generatedReport ? escHtml(this.generatedReport.title) : 'Executive Shift Compliance Audit'}</h2>
          <button id="btn-print-report" class="btn btn-secondary btn-sm ${this.generatedReport ? '' : 'hidden'}" type="button">Print / PDF</button>
        </div>
        <div class="card-body">
          ${this.generatedReport
            ? `<div class="markdown-body">${renderMarkdown(this.generatedReport.markdown)}</div>`
            : `<div style="color:var(--ink-muted);font-size:13px;">Click <strong>Generate Shift Audit Report</strong> above to synthesize a formal HSE executive audit grounded in active site telemetry and media inspections.</div>`
          }
        </div>
      </section>
    `;

    renderTrendSvg(document.getElementById('chart-trend-host'), overview.trend_7d);
    renderRuleBars(document.getElementById('chart-rules-host'), overview.rule_breakdown);

    document.getElementById('btn-gen-shift-report')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-gen-shift-report');
      btn.disabled = true;
      btn.textContent = 'Generating...';
      try {
        this.generatedReport = await apiRequest('/api/reports/generate', {
          method: 'POST',
          body: { site_id: this.app.currentSiteId || null, hours: 24 },
        });
        await this.render(this.container);
        this.app.toast('Shift compliance audit report synthesized.');
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('btn-print-report')?.addEventListener('click', () => window.print());
  }
}
