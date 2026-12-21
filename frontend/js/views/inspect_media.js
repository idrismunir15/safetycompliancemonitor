/** Inspect Media View: Multi-industry photo/video analysis through the HSE Compliance Agent */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime, renderMarkdown } from '../api.js';

const ICON_UPLOAD = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>';
const ICON_VIDEO = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
const ICON_IMAGE = '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
const ICON_FLAG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';

function findingSevClass(sev) {
  const s = String(sev || '').toUpperCase();
  if (s === 'CRITICAL' || s === 'HIGH') return 'sev-critical';
  if (s === 'PREEMPTIVE' || s === 'WATCH') return 'sev-preemptive';
  if (s === 'SAFE') return 'sev-safe';
  return '';
}

export class InspectMediaView {
  constructor(app) {
    this.app = app;
    this.currentInspection = null;
    this.selectedFrameIdx = 0;
    this.selectedIndustry = 'auto';
    this.selectedStandard = 'auto';
    this.viewMode = 'annotated'; // 'annotated' | 'source'
    this.container = null;
  }

  async render(container) {
    this.container = container;
    const [samples, history] = await Promise.all([
      apiRequest('/api/samples'),
      apiRequest('/api/inspections?limit=8'),
    ]);
    if (!this.currentInspection && history.length) {
      this.currentInspection = history[0];
    }
    this.draw(samples, history);
  }

  renderScoreGauge(score) {
    const clamped = Math.max(0, Math.min(100, Math.round(score || 0)));
    const r = 27;
    const circ = 2 * Math.PI * r;
    const offset = circ - (clamped / 100) * circ;
    const cls = clamped >= 85 ? 'is-safe' : clamped < 60 ? 'is-critical' : '';
    return `
      <div class="score-ring-wrap" aria-label="Compliance score ${clamped} out of 100">
        <svg class="score-ring-svg" viewBox="0 0 64 64" aria-hidden="true">
          <circle class="score-ring-track" cx="32" cy="32" r="${r}" />
          <circle class="score-ring-fill ${cls}" cx="32" cy="32" r="${r}"
                  stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" />
        </svg>
        <div class="score-ring-num">${clamped}</div>
      </div>
    `;
  }

  draw(samples, history) {
    const insp = this.currentInspection;
    const timeline = insp?.timeline || [];
    const activeFrame = timeline[this.selectedFrameIdx] || timeline[0] || null;
    const displayImgUrl = activeFrame?.snapshot_url || insp?.annotated_media_url || '';
    const industries = this.app.industries || [];
    const standards = this.app.standards || [];

    this.container.innerHTML = `
      <div class="card card-body" style="margin-bottom:18px;">
        <div class="studio-controls">
          <div class="card-sub" style="margin:0;">
            Audit any workplace photo or video against sector-specific PPE, process safety, clinical, or environmental standards.
          </div>
          <div class="studio-select-row">
            <label class="studio-select-label" for="inspect-industry-select">
              <span>Industry Profile</span>
              <select id="inspect-industry-select" class="select-compact">
                <option value="auto" ${this.selectedIndustry === 'auto' ? 'selected' : ''}>Auto (Detect / Site Default)</option>
                ${industries.map((ind) => `
                  <option value="${escHtml(ind.id)}" ${this.selectedIndustry === ind.id ? 'selected' : ''}>${escHtml(ind.label)}</option>
                `).join('')}
              </select>
            </label>
            <label class="studio-select-label" for="inspect-standard-select">
              <span>Compliance Standard</span>
              <select id="inspect-standard-select" class="select-compact">
                <option value="auto" ${this.selectedStandard === 'auto' ? 'selected' : ''}>Site Default Standard</option>
                ${standards.map((fw) => `
                  <option value="${escHtml(fw.id)}" ${this.selectedStandard === fw.id ? 'selected' : ''}>${escHtml(fw.label)}</option>
                `).join('')}
              </select>
            </label>
          </div>
        </div>

        <div id="media-dropzone" class="dropzone" tabindex="0" role="button" aria-label="Upload picture or video for HSE inspection">
          <div class="dropzone-icon">${ICON_UPLOAD}</div>
          <div class="dropzone-title">Drop a workplace photo or video here, or click to browse</div>
          <div class="dropzone-sub">Construction, Oil &amp; Gas, Healthcare, Environment, Logistics &amp; Custom Sectors</div>
          <div class="format-strip">
            <span class="mono-tag mono-tag-sm">JPG</span>
            <span class="mono-tag mono-tag-sm">PNG</span>
            <span class="mono-tag mono-tag-sm">WEBP</span>
            <span class="mono-tag mono-tag-sm">MP4</span>
            <span class="mono-tag mono-tag-sm">MOV</span>
            <span class="mono-tag mono-tag-sm">AVI</span>
          </div>
          <input id="media-file-input" type="file" accept="image/*,video/*" class="hidden" />
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;">
          <div class="sample-strip">
            <span class="sample-strip-label">Quick Samples:</span>
            ${samples.map((s) => `
              <button class="chip-btn sample-run-btn" data-sample-id="${escHtml(s.id)}" type="button">
                ${s.media_type === 'video' ? ICON_VIDEO : ICON_IMAGE}
                <span>${escHtml(s.title)}</span>
              </button>
            `).join('')}
          </div>
          <span id="inspect-progress" class="inspect-progress" aria-live="polite"></span>
        </div>
      </div>

      ${insp ? `
        <div class="pipeline-stepper" aria-label="HSE Agent Execution Pipeline">
          ${(insp.agent_steps || []).map((st, idx) => `
            <div class="pipeline-step">
              <div class="step-num" aria-hidden="true">${idx + 1}</div>
              <div>
                <div class="trace-step-label">${escHtml(st.stage)}</div>
                <div class="trace-step-detail">${escHtml(st.detail)}</div>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="split-inspect">
          <section class="card">
            <div class="card-header card-header-wrap">
              <div>
                <h2 class="card-title">
                  <span>${escHtml(insp.source_filename)}</span>
                  <span class="mono-tag mono-tag-sm">${escHtml(this.app.industryShort(insp.industry))}</span>
                  <span class="mono-tag mono-tag-sm">${escHtml(this.app.standardShort(insp.standard_framework || 'osha_ansi'))}</span>
                </h2>
                <div class="card-sub">${escHtml(insp.summary_text)}</div>
              </div>
              <div class="segmented" role="group" aria-label="Evidence display mode">
                <button id="btn-mode-annotated" class="${this.viewMode === 'annotated' ? 'active' : ''}" type="button">Annotated</button>
                <button id="btn-mode-source" class="${this.viewMode === 'source' ? 'active' : ''}" type="button">${insp.media_type === 'video' ? 'Play Video' : 'Original'}</button>
              </div>
            </div>
            <div class="card-body">
              <div class="evidence-frame">
                ${this.viewMode === 'source' && insp.media_type === 'video'
                  ? `<video src="${escHtml(insp.input_media_url)}" controls autoplay muted loop></video>`
                  : `<img src="${escHtml(this.viewMode === 'source' ? insp.input_media_url : displayImgUrl)}" alt="Annotated HSE inspection evidence" />`
                }
              </div>

              ${timeline.length > 1 ? `
                <div style="margin-top:12px;">
                  <div class="card-sub" style="font-weight:600;color:var(--ink-secondary);margin-bottom:4px;">
                    Video Frame Timeline (${timeline.length} sampled keyframes)
                  </div>
                  <div class="timeline-strip">
                    ${timeline.map((fr, idx) => `
                      <button class="timeline-frame-btn ${idx === this.selectedFrameIdx ? 'active' : ''}" data-frame-idx="${idx}" type="button">
                        <img src="${escHtml(fr.snapshot_url)}" alt="Frame ${fr.frame} at ${fr.timestamp_sec}s" />
                        <div class="timeline-frame-meta">
                          <span>F${fr.frame} (${fr.timestamp_sec}s)</span>
                          <span style="color:${fr.risk_state === 'SAFE' ? 'var(--status-safe)' : 'var(--accent-primary)'};font-weight:600;">${escHtml(fr.risk_state)}</span>
                        </div>
                      </button>
                    `).join('')}
                  </div>
                </div>
              ` : ''}
            </div>
          </section>

          <section class="card">
            <div class="card-header card-header-wrap">
              <div>
                <h2 class="card-title">Compliance Audit &amp; Report</h2>
                <div class="card-sub">
                  Engine: <span class="mono-tag mono-tag-sm">${escHtml(insp.provider_used)}</span>
                  · Standard: <span class="mono-tag mono-tag-sm">${escHtml(this.app.standardShort(insp.standard_framework || 'osha_ansi'))}</span>
                </div>
              </div>
              <div class="toolbar-group">
                <button id="btn-flag-inspection-violation" class="btn btn-secondary btn-sm" type="button">
                  ${ICON_FLAG}<span>Flag Violation</span>
                </button>
                <span class="badge ${badgeClassFor(insp.risk_state)}">${escHtml(insp.risk_state)}</span>
              </div>
            </div>
            <div class="card-body">
              <div class="score-summary-row">
                ${this.renderScoreGauge(insp.compliance_score)}
                <div class="metric-mini-grid">
                  <div class="metric-mini">
                    <div class="metric-mini-label">Detections</div>
                    <div class="metric-mini-val">${insp.raw_detections_count}</div>
                  </div>
                  <div class="metric-mini">
                    <div class="metric-mini-label">Pre-emptive</div>
                    <div class="metric-mini-val is-preemptive">${insp.preemptive_count}</div>
                  </div>
                  <div class="metric-mini">
                    <div class="metric-mini-label">Violations</div>
                    <div class="metric-mini-val is-critical">${insp.deduped_violations_count}</div>
                  </div>
                </div>
              </div>

              ${(insp.findings || []).length ? `
                <div class="findings-list">
                  ${insp.findings.map((f) => `
                    <div class="finding-card ${findingSevClass(f.severity)}">
                      <div class="finding-head">
                        <div class="toolbar-group" style="gap:4px;">
                          <span class="badge ${badgeClassFor(f.severity)}">${escHtml(f.severity)}${f.tti_seconds != null ? ` · TTI ${f.tti_seconds}s` : ''}</span>
                          ${f.violation_category ? `<span class="mono-tag mono-tag-sm">${escHtml(String(f.violation_category).toUpperCase())}</span>` : ''}
                          ${f.alert_kind === 'MANUAL_FLAG' ? '<span class="mono-tag mono-tag-sm">MANUAL</span>' : ''}
                        </div>
                        <span class="mono-tag mono-tag-sm">${escHtml(f.regulatory_ref)}</span>
                      </div>
                      <div class="finding-title">${escHtml(f.title)}</div>
                      <div class="finding-desc">${escHtml(f.description)}</div>
                    </div>
                  `).join('')}
                </div>
              ` : '<div class="rail-empty" style="padding:14px 0;">Zero compliance violations detected in this media.</div>'}

              <div class="markdown-body" style="border-top:1px solid var(--border-subtle);padding-top:12px;max-height:260px;overflow-y:auto;">
                ${renderMarkdown(insp.report_markdown)}
              </div>

              <div class="toolbar-group" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);">
                <a class="btn btn-secondary btn-sm" href="/api/inspections/${encodeURIComponent(insp.id)}/report?format=md" download>Download .MD</a>
                <a class="btn btn-secondary btn-sm" href="/api/inspections/${encodeURIComponent(insp.id)}/report?format=json" download>Download .JSON</a>
                <button id="btn-ask-about-insp" class="btn btn-primary btn-sm" type="button">Ask HSE Agent</button>
              </div>
            </div>
          </section>
        </div>
      ` : ''}

      <section class="card" style="margin-top:20px;">
        <div class="card-header">
          <h2 class="card-title" id="recent-audits-title">Recent Media Audits</h2>
          <span class="mono-tag mono-tag-sm">${history.length} records</span>
        </div>
        <div class="table-wrap" tabindex="0" role="region" aria-labelledby="recent-audits-title">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col">Source File</th>
                <th scope="col">Industry &amp; Standard</th>
                <th scope="col">Type</th>
                <th scope="col">Score</th>
                <th scope="col">State</th>
                <th scope="col">Findings</th>
                <th scope="col">When</th>
              </tr>
            </thead>
            <tbody>
              ${history.map((h) => {
                const sc = Math.round(h.compliance_score);
                const selected = insp && h.id === insp.id;
                return `
                  <tr class="history-row ${selected ? 'is-selected' : ''}" data-insp-id="${escHtml(h.id)}" style="cursor:pointer;">
                    <td><span class="cell-title">${escHtml(h.source_filename)}</span></td>
                    <td>
                      <div class="toolbar-group" style="gap:4px;">
                        <span class="mono-tag mono-tag-sm">${escHtml(this.app.industryShort(h.industry))}</span>
                        <span class="mono-tag mono-tag-sm">${escHtml(this.app.standardShort(h.standard_framework || 'osha_ansi'))}</span>
                      </div>
                    </td>
                    <td><span class="mono-tag mono-tag-sm">${escHtml(h.media_type)}</span></td>
                    <td>
                      <span class="score-inline-meter">
                        <span>${sc}</span>
                        <span class="score-inline-track" aria-hidden="true">
                          <span class="score-inline-fill ${sc >= 85 ? 'is-safe' : ''}" style="display:block;width:${sc}%;"></span>
                        </span>
                      </span>
                    </td>
                    <td><span class="badge ${badgeClassFor(h.risk_state)}">${escHtml(h.risk_state)}</span></td>
                    <td style="font-variant-numeric:tabular-nums;">${(h.findings || []).length}</td>
                    <td style="color:var(--ink-muted);white-space:nowrap;">${formatRelativeTime(h.created_at)}</td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;

    this.bindEvents(samples, history);
  }

  bindEvents(samples, history) {
    const dz = document.getElementById('media-dropzone');
    const fi = document.getElementById('media-file-input');
    const prog = document.getElementById('inspect-progress');

    document.getElementById('inspect-industry-select')?.addEventListener('change', (e) => {
      this.selectedIndustry = e.target.value;
    });
    document.getElementById('inspect-standard-select')?.addEventListener('change', (e) => {
      this.selectedStandard = e.target.value;
    });

    dz?.addEventListener('click', () => fi?.click());
    dz?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') fi?.click();
      if (e.key === ' ') e.preventDefault();
    });
    dz?.addEventListener('keyup', (e) => {
      if (e.key === ' ') fi?.click();
    });
    dz?.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz?.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz?.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (e.dataTransfer.files?.length) {
        this.uploadAndAnalyze(e.dataTransfer.files[0], prog, samples);
      }
    });
    fi?.addEventListener('change', () => {
      if (fi.files?.length) {
        this.uploadAndAnalyze(fi.files[0], prog, samples);
      }
    });

    this.container.querySelectorAll('.sample-run-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sid = btn.getAttribute('data-sample-id');
        if (prog) prog.textContent = 'HSE Agent analyzing sample media...';
        btn.disabled = true;
        try {
          const payload = {
            sample_id: sid,
            site_id: this.app.currentSiteId || 'site-alpha',
            create_alerts: true,
          };
          if (this.selectedIndustry !== 'auto') payload.industry = this.selectedIndustry;
          if (this.selectedStandard !== 'auto') payload.standard_framework = this.selectedStandard;
          const res = await apiRequest('/api/inspections/analyze-sample', {
            method: 'POST',
            body: payload,
          });
          this.currentInspection = res;
          this.selectedFrameIdx = 0;
          this.viewMode = 'annotated';
          this.app.refreshAlertBadge();
          const newHistory = await apiRequest('/api/inspections?limit=8');
          this.draw(samples, newHistory);
          this.app.toast(`Inspection complete: Score ${Math.round(res.compliance_score)}/100`);
        } catch (err) {
          this.app.toast(`Inspection failed: ${err.message}`);
        } finally {
          btn.disabled = false;
        }
      });
    });

    document.getElementById('btn-flag-inspection-violation')?.addEventListener('click', () => {
      const insp = this.currentInspection;
      if (!insp) return;
      this.app.openFlagModal({
        site_id: insp.site_id || this.app.currentSiteId || 'site-alpha',
        camera_id: insp.camera_id || null,
        inspection_id: insp.id,
        zone_name: `${this.app.industryShort(insp.industry)} Inspection Zone`,
        standard_framework: insp.standard_framework || (this.selectedStandard !== 'auto' ? this.selectedStandard : 'osha_ansi'),
        snapshot_url: insp.annotated_media_url || '',
      }, async (res) => {
        if (res.inspection) {
          this.currentInspection = res.inspection;
        } else {
          this.currentInspection = await apiRequest(`/api/inspections/${encodeURIComponent(insp.id)}`);
        }
        const newHistory = await apiRequest('/api/inspections?limit=8');
        this.draw(samples, newHistory);
      });
    });

    document.getElementById('btn-mode-annotated')?.addEventListener('click', () => {
      this.viewMode = 'annotated';
      this.draw(samples, history);
    });
    document.getElementById('btn-mode-source')?.addEventListener('click', () => {
      this.viewMode = 'source';
      this.draw(samples, history);
    });

    this.container.querySelectorAll('.timeline-frame-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedFrameIdx = Number(btn.getAttribute('data-frame-idx') || 0);
        this.viewMode = 'annotated';
        this.draw(samples, history);
      });
    });

    document.getElementById('btn-ask-about-insp')?.addEventListener('click', () => {
      this.app.agentDrawer.open(`Analyze inspection ${this.currentInspection.source_filename} and list top corrective actions.`);
    });

    this.container.querySelectorAll('.history-row').forEach((row) => {
      row.addEventListener('click', async () => {
        const iid = row.getAttribute('data-insp-id');
        const full = await apiRequest(`/api/inspections/${encodeURIComponent(iid)}`);
        this.currentInspection = full;
        this.selectedFrameIdx = 0;
        this.viewMode = 'annotated';
        this.draw(samples, history);
      });
    });
  }

  async uploadAndAnalyze(file, progEl, samples) {
    if (progEl) progEl.textContent = `Uploading & inspecting ${file.name}...`;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('site_id', this.app.currentSiteId || 'site-alpha');
    if (this.selectedIndustry && this.selectedIndustry !== 'auto') {
      fd.append('industry', this.selectedIndustry);
    }
    if (this.selectedStandard && this.selectedStandard !== 'auto') {
      fd.append('standard_framework', this.selectedStandard);
    }
    fd.append('create_alerts', 'true');
    try {
      const res = await apiRequest('/api/inspections/analyze', { method: 'POST', body: fd });
      this.currentInspection = res;
      this.selectedFrameIdx = 0;
      this.viewMode = 'annotated';
      this.app.refreshAlertBadge();
      const newHistory = await apiRequest('/api/inspections?limit=8');
      this.draw(samples, newHistory);
      this.app.toast(`Analyzed ${file.name} — Score ${Math.round(res.compliance_score)}/100`);
    } catch (err) {
      if (progEl) progEl.textContent = '';
      this.app.toast(`Upload failed: ${err.message}`);
    }
  }
}
