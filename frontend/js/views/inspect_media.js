/** Inspect Media View: Multi-industry photo/video analysis through the HSE Compliance Agent */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime, renderMarkdown } from '../api.js';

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

  draw(samples, history) {
    const insp = this.currentInspection;
    const timeline = insp?.timeline || [];
    const activeFrame = timeline[this.selectedFrameIdx] || timeline[0] || null;
    const displayImgUrl = activeFrame?.snapshot_url || insp?.annotated_media_url || '';
    const industries = this.app.industries || [];
    const standards = this.app.standards || [];

    this.container.innerHTML = `
      <div class="card card-body" style="margin-bottom:18px;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
          <div style="font-size:13px;color:var(--ink-secondary);">
            Evaluate any workplace photo or video against sector-specific PPE, process, clinical, or environmental standards.
          </div>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--ink-secondary);">
              <span>Industry Profile:</span>
              <select id="inspect-industry-select" class="select-compact">
                <option value="auto" ${this.selectedIndustry === 'auto' ? 'selected' : ''}>Auto (Detect / Site Default)</option>
                ${industries.map((ind) => `
                  <option value="${escHtml(ind.id)}" ${this.selectedIndustry === ind.id ? 'selected' : ''}>${escHtml(ind.label)}</option>
                `).join('')}
              </select>
            </label>
            <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--ink-secondary);">
              <span>Compliance Standard:</span>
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
          <div style="font-weight:600;font-size:15px;margin-bottom:4px;">Drop any workplace photo or video here, or click to select</div>
          <div style="color:var(--ink-muted);font-size:12.5px;">Supports JPG, PNG, WEBP, MP4, MOV, AVI · Construction, Oil & Gas, Healthcare, Environment, Logistics & Custom</div>
          <input id="media-file-input" type="file" accept="image/*,video/*" class="hidden" />
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-top:12px;">
          <div class="sample-strip" style="margin-top:0;">
            <span style="font-size:12px;color:var(--ink-muted);align-self:center;margin-right:4px;">Quick Samples:</span>
            ${samples.map((s) => `
              <button class="chip-btn sample-run-btn" data-sample-id="${escHtml(s.id)}" type="button">
                ${s.media_type === 'video' ? '▶ ' : '◫ '}${escHtml(s.title)}
              </button>
            `).join('')}
          </div>
          <span id="inspect-progress" style="font-size:12.5px;color:var(--accent-primary);font-weight:600;"></span>
        </div>
      </div>

      ${insp ? `
        <div class="agent-trace" aria-label="HSE Agent Execution Pipeline">
          ${(insp.agent_steps || []).map((st, idx) => `
            <div class="trace-step">
              <div class="trace-step-label">0${idx + 1} · ${escHtml(st.stage)}</div>
              <div style="font-size:12px;color:var(--ink-secondary);margin-top:4px;">${escHtml(st.detail)}</div>
            </div>
          `).join('')}
        </div>

        <div class="split-inspect">
          <section class="card">
            <div class="card-header">
              <div>
                <h2 class="card-title">
                  ${escHtml(insp.source_filename)}
                  <span class="mono-tag">${escHtml(this.app.industryShort(insp.industry))}</span>
                  <span class="mono-tag">${escHtml(this.app.standardShort(insp.standard_framework || 'osha_ansi'))}</span>
                </h2>
                <div style="font-size:12px;color:var(--ink-muted);">${escHtml(insp.summary_text)}</div>
              </div>
              <div class="segmented">
                <button id="btn-mode-annotated" class="${this.viewMode === 'annotated' ? 'active' : ''}" type="button">Annotated</button>
                <button id="btn-mode-source" class="${this.viewMode === 'source' ? 'active' : ''}" type="button">${insp.media_type === 'video' ? 'Play Video' : 'Original'}</button>
              </div>
            </div>
            <div class="card-body">
              <div style="background:var(--bg-viewport);border-radius:var(--radius-sm);overflow:hidden;aspect-ratio:16/9;display:grid;place-items:center;">
                ${this.viewMode === 'source' && insp.media_type === 'video'
                  ? `<video src="${escHtml(insp.input_media_url)}" controls autoplay muted loop style="width:100%;height:100%;object-fit:contain;"></video>`
                  : `<img src="${escHtml(this.viewMode === 'source' ? insp.input_media_url : displayImgUrl)}" alt="Annotated HSE inspection evidence" style="width:100%;height:100%;object-fit:contain;" />`
                }
              </div>

              ${timeline.length > 1 ? `
                <div style="margin-top:12px;">
                  <div style="font-size:12px;font-weight:600;color:var(--ink-secondary);margin-bottom:4px;">Video Frame Timeline Scrubber (${timeline.length} sampled keyframes)</div>
                  <div class="timeline-strip">
                    ${timeline.map((fr, idx) => `
                      <button class="timeline-frame-btn ${idx === this.selectedFrameIdx ? 'active' : ''}" data-frame-idx="${idx}" type="button">
                        <img src="${escHtml(fr.snapshot_url)}" alt="Frame ${fr.frame}" />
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
            <div class="card-header" style="flex-wrap:wrap;gap:8px;">
              <div>
                <h2 class="card-title">Compliance Audit & Report</h2>
                <div style="font-size:12px;color:var(--ink-muted);">
                  Engine: <span class="mono-tag">${escHtml(insp.provider_used)}</span>
                  · Standard: <span class="mono-tag">${escHtml(this.app.standardShort(insp.standard_framework || 'osha_ansi'))}</span>
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <button id="btn-flag-inspection-violation" class="btn btn-secondary btn-sm" type="button">+ Flag Violation</button>
                <span class="badge ${badgeClassFor(insp.risk_state)}">Score ${Math.round(insp.compliance_score)} / 100 · ${escHtml(insp.risk_state)}</span>
              </div>
            </div>
            <div class="card-body">
              <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px;">
                <div style="background:var(--bg-subtle);padding:10px;border-radius:var(--radius-sm);">
                  <div style="font-size:11px;color:var(--ink-muted);">Raw Detections</div>
                  <div style="font-family:var(--font-mono);font-size:18px;font-weight:700;">${insp.raw_detections_count}</div>
                </div>
                <div style="background:var(--bg-subtle);padding:10px;border-radius:var(--radius-sm);">
                  <div style="font-size:11px;color:var(--ink-muted);">Pre-emptive</div>
                  <div style="font-family:var(--font-mono);font-size:18px;font-weight:700;color:var(--status-preemptive);">${insp.preemptive_count}</div>
                </div>
                <div style="background:var(--bg-subtle);padding:10px;border-radius:var(--radius-sm);">
                  <div style="font-size:11px;color:var(--ink-muted);">Violations</div>
                  <div style="font-family:var(--font-mono);font-size:18px;font-weight:700;color:var(--status-critical);">${insp.deduped_violations_count}</div>
                </div>
              </div>

              ${(insp.findings || []).length ? `
                <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:14px;">
                  ${insp.findings.map((f) => `
                    <div style="border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:10px 12px;">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                        <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                          <span class="badge ${badgeClassFor(f.severity)}">${escHtml(f.severity)}${f.tti_seconds != null ? ` · TTI ${f.tti_seconds}s` : ''}</span>
                          ${f.violation_category ? `<span class="mono-tag">${escHtml(String(f.violation_category).toUpperCase())}</span>` : ''}
                          ${f.alert_kind === 'MANUAL_FLAG' ? `<span class="mono-tag">MANUAL FLAG</span>` : ''}
                        </div>
                        <span class="mono-tag">${escHtml(f.regulatory_ref)}</span>
                      </div>
                      <div style="font-weight:600;font-size:13px;margin-top:6px;">${escHtml(f.title)}</div>
                      <div style="font-size:12.5px;color:var(--ink-secondary);margin-top:2px;">${escHtml(f.description)}</div>
                    </div>
                  `).join('')}
                </div>
              ` : ''}

              <div class="markdown-body" style="border-top:1px solid var(--border-subtle);padding-top:12px;max-height:280px;overflow-y:auto;">
                ${renderMarkdown(insp.report_markdown)}
              </div>

              <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);">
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
          <h2 class="card-title">Recent Media Audits</h2>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Source File</th>
                <th>Industry & Standard</th>
                <th>Type</th>
                <th>Score</th>
                <th>State</th>
                <th>Findings</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              ${history.map((h) => `
                <tr class="history-row" data-insp-id="${escHtml(h.id)}" style="cursor:pointer;">
                  <td><strong>${escHtml(h.source_filename)}</strong></td>
                  <td>
                    <span class="mono-tag">${escHtml(this.app.industryShort(h.industry))}</span>
                    <span class="mono-tag">${escHtml(this.app.standardShort(h.standard_framework || 'osha_ansi'))}</span>
                  </td>
                  <td><span class="mono-tag">${escHtml(h.media_type)}</span></td>
                  <td style="font-family:var(--font-mono);font-weight:600;">${Math.round(h.compliance_score)}/100</td>
                  <td><span class="badge ${badgeClassFor(h.risk_state)}">${escHtml(h.risk_state)}</span></td>
                  <td>${(h.findings || []).length}</td>
                  <td style="color:var(--ink-muted);">${formatRelativeTime(h.created_at)}</td>
                </tr>
              `).join('')}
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
