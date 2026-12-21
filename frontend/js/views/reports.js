/** Executive Compliance Reports & Analytics View (Stripe Analytics pattern) */

import { apiRequest, escHtml, renderMarkdown } from '../api.js';
import { renderRuleBars, renderTrendSvg } from '../components/charts.js';

const ICON_SHIELD = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2L4 5.5v6.2c0 5.1 3.4 9.7 8 11 4.6-1.3 8-5.9 8-11V5.5L12 2z"/><path d="M9 12l2 2 4-4"/></svg>';
const ICON_CLOCK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';
const ICON_ALERT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
const ICON_CAM = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="14" rx="2"/><circle cx="12" cy="11" r="3"/></svg>';
const ICON_DL = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';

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
    const exportSuffix = this.app.currentSiteId ? `&site_id=${encodeURIComponent(this.app.currentSiteId)}` : '';

    this.container.innerHTML = `
      <div class="view-toolbar">
        <div class="card-sub" style="margin:0;">
          Executive compliance telemetry, pre-emptive hazard savings, and OSHA/ISO/API/NUPRC export tools.
        </div>
        <div class="toolbar-group">
          <a class="btn btn-secondary btn-sm" href="/api/reports/export?format=csv${exportSuffix}" download>${ICON_DL}<span>CSV</span></a>
          <a class="btn btn-secondary btn-sm" href="/api/reports/export?format=json${exportSuffix}" download>${ICON_DL}<span>JSON</span></a>
          <a class="btn btn-secondary btn-sm" href="/api/reports/export?format=md${exportSuffix}" download>${ICON_DL}<span>.MD</span></a>
          <button id="btn-gen-shift-report" class="btn btn-primary btn-sm" type="button">Generate Shift Audit Report</button>
        </div>
      </div>

      <section class="kpi-strip" aria-label="Safety Compliance KPIs">
        <div class="kpi-card">
          <div class="kpi-head">
            <span class="kpi-label">Compliance Score</span>
            <span class="kpi-icon">${ICON_SHIELD}</span>
          </div>
          <div class="kpi-value ${k.compliance_score >= 85 ? 'is-safe' : 'is-accent'}">${k.compliance_score}%</div>
          <div class="kpi-sub">Across ${k.total_inspections} media audits</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-head">
            <span class="kpi-label">Pre-emptive Interventions</span>
            <span class="kpi-icon">${ICON_CLOCK}</span>
          </div>
          <div class="kpi-value is-preemptive">${k.preemptive_prevented}</div>
          <div class="kpi-sub">Caught before collision or breach</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-head">
            <span class="kpi-label">Open Safety Alerts</span>
            <span class="kpi-icon">${ICON_ALERT}</span>
          </div>
          <div class="kpi-value ${k.active_alerts ? 'is-critical' : 'is-safe'}">${k.active_alerts}</div>
          <div class="kpi-sub">${k.ppe_violations ?? 0} PPE · ${k.resolved_alerts} resolved</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-head">
            <span class="kpi-label">Monitored Cameras</span>
            <span class="kpi-icon">${ICON_CAM}</span>
          </div>
          <div class="kpi-value">${k.cameras_online} / ${k.cameras_total}</div>
          <div class="kpi-sub">Live 2 Hz pre-emption active</div>
        </div>
      </section>

      <div class="charts-grid">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">7-Day Compliance Score Trend</h2>
              <div class="card-sub">Daily weighted audit score across active feeds</div>
            </div>
            <span class="mono-tag mono-tag-sm">ISO 45001 KPI</span>
          </div>
          <div class="card-body" id="chart-trend-host"></div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Events by Safety Policy</h2>
              <div class="card-sub">Deduplicated incidents grouped by policy code</div>
            </div>
            <span class="mono-tag mono-tag-sm">Deduplicated</span>
          </div>
          <div class="card-body" id="chart-rules-host"></div>
        </section>
      </div>

      <section class="card" id="shift-report-card">
        <div class="card-header">
          <div>
            <h2 class="card-title">${this.generatedReport ? escHtml(this.generatedReport.title) : 'Executive Shift Compliance Audit'}</h2>
            <div class="card-sub">${this.generatedReport ? 'Synthesized audit ready for shift handover or regulatory export' : 'Generate a formal audit grounded in live telemetry and inspections'}</div>
          </div>
          <button id="btn-print-report" class="btn btn-secondary btn-sm ${this.generatedReport ? '' : 'hidden'}" type="button">Print / PDF</button>
        </div>
        <div class="card-body">
          ${this.generatedReport
            ? `<div class="markdown-body">${renderMarkdown(this.generatedReport.markdown)}</div>`
            : `<div class="rail-empty" style="padding:20px;">Click <strong>Generate Shift Audit Report</strong> above to synthesize a formal HSE executive audit grounded in active site telemetry and media inspections.</div>`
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
