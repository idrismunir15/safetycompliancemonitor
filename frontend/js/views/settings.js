/** Settings View: Multi-Industry Safety Policies, AI Vision Engine, Sites & Cameras, SCaaS API Keys */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime } from '../api.js';

export class SettingsView {
  constructor(app) {
    this.app = app;
    this.tab = 'policies'; // 'policies' | 'provider' | 'sites' | 'apikeys'
    this.ruleIndustryFilter = 'all';
    this.previewFramework = 'osha_ansi';
    this.revealedApiKey = null;
    this.container = null;
  }

  async render(container) {
    this.container = container;
    await this.draw();
  }

  async draw() {
    if (!this.container) return;
    const ruleParams = [`standard_framework=${encodeURIComponent(this.previewFramework)}`];
    if (this.ruleIndustryFilter !== 'all') {
      ruleParams.push(`industry=${encodeURIComponent(this.ruleIndustryFilter)}`);
    }
    const ruleQuery = `?${ruleParams.join('&')}`;
    const [rules, provider, sites, cameras, apiKeys] = await Promise.all([
      apiRequest(`/api/rules${ruleQuery}`),
      apiRequest('/api/settings/provider'),
      apiRequest('/api/sites'),
      apiRequest('/api/cameras'),
      apiRequest('/api/api-keys'),
    ]);

    this.container.innerHTML = `
      <div class="view-toolbar">
        <div class="segmented" role="tablist">
          <button id="tab-set-policies" class="${this.tab === 'policies' ? 'active' : ''}" type="button">Safety Policies</button>
          <button id="tab-set-provider" class="${this.tab === 'provider' ? 'active' : ''}" type="button">AI & Vision Engine</button>
          <button id="tab-set-sites" class="${this.tab === 'sites' ? 'active' : ''}" type="button">Sites & Cameras</button>
          <button id="tab-set-keys" class="${this.tab === 'apikeys' ? 'active' : ''}" type="button">SCaaS API Keys</button>
        </div>
      </div>

      <div id="settings-panel">
        ${this.tab === 'policies' ? this.renderPoliciesHtml(rules) : ''}
        ${this.tab === 'provider' ? this.renderProviderHtml(provider) : ''}
        ${this.tab === 'sites' ? this.renderSitesHtml(sites, cameras) : ''}
        ${this.tab === 'apikeys' ? this.renderApiKeysHtml(apiKeys) : ''}
      </div>
    `;

    this.bindEvents(provider);
  }

  renderPoliciesHtml(rules) {
    const sectors = [
      { id: 'all', label: 'All Industries' },
      { id: 'construction', label: 'Construction' },
      { id: 'oil_gas', label: 'Oil & Gas' },
      { id: 'healthcare', label: 'Healthcare' },
      { id: 'environment', label: 'Environment' },
      { id: 'logistics', label: 'Logistics' },
    ];
    const standards = this.app.standards || [];

    return `
      <section class="card">
        <div class="card-header" style="flex-wrap:wrap;gap:10px;">
          <div>
            <h2 class="card-title">Multi-Industry EHS Policies & Pre-emption Thresholds</h2>
            <div style="font-size:12px;color:var(--ink-muted);">Configure OSHA, ISO, IOGP/API, NUPRC/NESREA, UK HSE, WHO/CDC, or custom industry policies</div>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <label style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:var(--ink-secondary);">
              <span>Preview Standard Framework:</span>
              <select id="policies-framework-select" class="select-compact">
                ${standards.map((fw) => `
                  <option value="${escHtml(fw.id)}" ${this.previewFramework === fw.id ? 'selected' : ''}>${escHtml(fw.label)}</option>
                `).join('')}
              </select>
            </label>
            <button id="btn-add-policy" class="btn btn-primary btn-sm" type="button">+ Add Custom Policy</button>
          </div>
        </div>
        <div style="padding:10px 16px;border-bottom:1px solid var(--border-subtle);display:flex;gap:6px;flex-wrap:wrap;background:var(--bg-subtle);">
          ${sectors.map((s) => `
            <button class="chip-btn rule-ind-filter"
                    style="${this.ruleIndustryFilter === s.id ? 'border-color:var(--ink-primary);background:var(--ink-primary);color:#fff;' : ''}"
                    data-ind="${escHtml(s.id)}" type="button">${escHtml(s.label)}</button>
          `).join('')}
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Policy & Category</th>
                <th>Sector</th>
                <th>Resolved Clause (${escHtml(this.app.standardShort(this.previewFramework))})</th>
                <th>TTI (s)</th>
                <th>Cooldown (s)</th>
                <th>Enabled</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${rules.map((r) => `
                <tr>
                  <td>
                    <div style="font-weight:600;">
                      ${escHtml(r.name)}
                      <span class="mono-tag">${escHtml(r.code)}</span>
                      <span class="mono-tag">${escHtml(String(r.category || 'safety').toUpperCase())}</span>
                    </div>
                    <div style="font-size:12px;color:var(--ink-muted);">${escHtml(r.description)}</div>
                  </td>
                  <td><span class="mono-tag">${escHtml(this.app.industryShort(r.industry))}</span></td>
                  <td><span class="mono-tag">${escHtml(r.resolved_standard || r.regulatory_ref)}</span></td>
                  <td>
                    <input class="input rule-tti-input" data-rule-id="${escHtml(r.id)}" type="number" step="0.5" min="1" max="12" value="${r.preemptive_threshold_sec}" style="width:74px;" />
                  </td>
                  <td>
                    <input class="input rule-cd-input" data-rule-id="${escHtml(r.id)}" type="number" step="5" min="5" max="300" value="${r.cooldown_sec}" style="width:74px;" />
                  </td>
                  <td>
                    <label class="switch">
                      <input type="checkbox" class="rule-en-chk" data-rule-id="${escHtml(r.id)}" ${r.enabled ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </label>
                  </td>
                  <td>
                    <button class="btn btn-ghost btn-sm del-rule-btn" data-rule-id="${escHtml(r.id)}" title="Remove policy" type="button">✕</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  renderProviderHtml(p) {
    return `
      <section class="card" style="max-width:760px;">
        <div class="card-header">
          <h2 class="card-title">Vision & HSE Agent Provider Configuration</h2>
          <span class="mono-tag">Active: ${escHtml(p.active_provider)}</span>
        </div>
        <form id="provider-form" class="card-body" style="display:flex;flex-direction:column;gap:16px;">
          <div class="form-grid">
            <div class="field">
              <label for="prov-active">Active Vision Engine</label>
              <select id="prov-active" class="select">
                <option value="local" ${p.active_provider === 'local' ? 'selected' : ''}>Built-in Local HSE Engine (Zero Key)</option>
                <option value="openai" ${p.active_provider === 'openai' ? 'selected' : ''}>OpenAI Vision (GPT-4o / GPT-4o-mini)</option>
                <option value="gemini" ${p.active_provider === 'gemini' ? 'selected' : ''}>Google Gemini Vision (2.5 Flash)</option>
                <option value="roboflow" ${p.active_provider === 'roboflow' ? 'selected' : ''}>Roboflow PPE Detection</option>
              </select>
            </div>
            <div class="field">
              <label for="prov-esc">Critical Alert Escalation SLA (seconds)</label>
              <input id="prov-esc" class="input" type="number" min="15" max="3600" value="${p.escalation_timeout_sec}" />
            </div>
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="prov-openai-key">OpenAI API Key ${p.has_openai_key ? '(Configured)' : '(Not Set)'}</label>
              <input id="prov-openai-key" class="input" type="password" value="${escHtml(p.openai_api_key_masked)}" placeholder="sk-..." />
            </div>
            <div class="field">
              <label for="prov-openai-model">OpenAI Vision Model</label>
              <input id="prov-openai-model" class="input" value="${escHtml(p.openai_model)}" />
            </div>
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="prov-gemini-key">Gemini API Key ${p.has_gemini_key ? '(Configured)' : '(Not Set)'}</label>
              <input id="prov-gemini-key" class="input" type="password" value="${escHtml(p.gemini_api_key_masked)}" placeholder="AIza..." />
            </div>
            <div class="field">
              <label for="prov-gemini-model">Gemini Model</label>
              <input id="prov-gemini-model" class="input" value="${escHtml(p.gemini_model)}" />
            </div>
          </div>

          <div class="form-grid">
            <div class="field">
              <label for="prov-rf-key">Roboflow API Key ${p.has_roboflow_key ? '(Configured)' : '(Not Set)'}</label>
              <input id="prov-rf-key" class="input" type="password" value="${escHtml(p.roboflow_api_key_masked)}" placeholder="rf_..." />
            </div>
            <div class="field">
              <label for="prov-rf-model">Roboflow Model ID</label>
              <input id="prov-rf-model" class="input" value="${escHtml(p.roboflow_model_id)}" />
            </div>
          </div>

          <div style="display:flex;justify-content:flex-end;">
            <button class="btn btn-primary" type="submit">Save Engine Settings</button>
          </div>
        </form>
      </section>
    `;
  }

  renderSitesHtml(sites, cameras) {
    const industries = this.app.industries || [];
    const standards = this.app.standards || [];
    return `
      <div class="charts-grid">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">Facilities & Compliance Standards</h2>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:10px;">
            ${sites.map((s) => `
              <div style="border:1px solid var(--border-subtle);border-radius:var(--radius-sm);padding:12px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong>${escHtml(s.name)}</strong>
                  <div style="display:flex;gap:6px;align-items:center;">
                    <span class="mono-tag">${escHtml(this.app.industryShort(s.industry))}</span>
                    <span class="badge badge-safe">${escHtml(s.status)}</span>
                  </div>
                </div>
                <div style="font-size:12px;color:var(--ink-muted);margin-top:3px;">${escHtml(s.facility_type)} · ${escHtml(s.location)}</div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px;padding-top:8px;border-top:1px solid var(--border-subtle);">
                  <span style="font-size:11.5px;color:var(--ink-secondary);font-weight:600;">Active Standard:</span>
                  <select class="select-compact site-fw-select" data-site-id="${escHtml(s.id)}">
                    ${standards.map((fw) => `
                      <option value="${escHtml(fw.id)}" ${(s.standard_framework || 'osha_ansi') === fw.id ? 'selected' : ''}>${escHtml(fw.label)}</option>
                    `).join('')}
                  </select>
                </div>
              </div>
            `).join('')}

            <form id="new-site-form" style="border-top:1px solid var(--border-subtle);padding-top:12px;display:flex;flex-direction:column;gap:8px;">
              <div style="font-size:12.5px;font-weight:600;">Register New Facility (Any Industry)</div>
              <input id="site-name-in" class="input" required placeholder="Facility name (e.g., West Refinery Unit 3 / Regional ICU)" />
              <div class="form-grid">
                <select id="site-ind-in" class="select">
                  ${industries.map((ind) => `<option value="${escHtml(ind.id)}">${escHtml(ind.label)}</option>`).join('')}
                  <option value="mining">Mining & Extraction</option>
                  <option value="manufacturing">Discrete Manufacturing</option>
                  <option value="energy">Power & Utilities</option>
                </select>
                <select id="site-fw-in" class="select" aria-label="Compliance Standard Framework">
                  ${standards.map((fw) => `<option value="${escHtml(fw.id)}">${escHtml(fw.label)}</option>`).join('')}
                </select>
              </div>
              <div class="form-grid">
                <input id="site-type-in" class="input" required placeholder="Facility type (e.g., Offshore Platform)" />
                <input id="site-loc-in" class="input" required placeholder="Location (e.g., Lagos, Houston, Rotterdam)" />
              </div>
              <button class="btn btn-secondary btn-sm" type="submit" style="align-self:flex-start;">+ Add Site</button>
            </form>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">Registered Cameras (${cameras.length})</h2>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Camera</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${cameras.map((c) => `
                  <tr>
                    <td>
                      <div style="font-weight:600;">${escHtml(c.name)}</div>
                      <div style="font-size:12px;color:var(--ink-muted);">${escHtml(c.zone_name)} · ${escHtml(this.app.industryShort(c.industry))} · ${escHtml(this.app.standardShort(c.standard_framework || 'osha_ansi'))}</div>
                    </td>
                    <td><span class="badge ${badgeClassFor(c.status)}">${escHtml(c.status)}</span></td>
                    <td>
                      <button class="btn btn-danger btn-sm del-cam-btn" data-cam-id="${escHtml(c.id)}" type="button">Remove</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    `;
  }

  renderApiKeysHtml(keys) {
    const sampleKey = this.revealedApiKey || 'aegis_live_9f8e7d6c5b4a3210fedcba9876543210';
    const curlSnippet = `curl -X POST ${window.location.origin}/api/v1/inspect \\\n  -H "X-API-Key: ${sampleKey}" \\\n  -F "industry=oil_gas" \\\n  -F "file=@site_capture.jpg"`;

    return `
      <div class="charts-grid">
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">SCaaS External API Keys</h2>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:12px;">
            <form id="create-key-form" style="display:flex;gap:8px;">
              <input id="key-name-in" class="input" style="flex:1;" required placeholder="Gateway / Partner name (e.g., Offshore Edge NVR)" />
              <button class="btn btn-primary btn-sm" type="submit">Issue API Key</button>
            </form>

            ${this.revealedApiKey ? `
              <div style="background:var(--status-safe-bg);border:1px solid hsl(142,40%,72%);padding:10px 12px;border-radius:var(--radius-sm);font-size:12.5px;">
                <strong>New API Key Created (copy now):</strong><br/>
                <code style="font-family:var(--font-mono);user-select:all;">${escHtml(this.revealedApiKey)}</code>
              </div>
            ` : ''}

            <div class="table-wrap">
              <table class="data-table" style="font-size:12.5px;">
                <thead>
                  <tr>
                    <th style="padding:9px 10px;">Name</th>
                    <th style="padding:9px 10px;">Prefix</th>
                    <th style="padding:9px 10px;">Status</th>
                    <th style="padding:9px 10px;text-align:right;">Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${keys.map((k) => `
                    <tr>
                      <td style="padding:10px;">
                        <div style="font-weight:600;">${escHtml(k.name)}</div>
                        <div style="font-size:11px;color:var(--ink-muted);">Used: ${formatRelativeTime(k.last_used_at)}</div>
                      </td>
                      <td style="padding:10px;"><span class="mono-tag">${escHtml(k.key_prefix)}...</span></td>
                      <td style="padding:10px;"><span class="badge ${badgeClassFor(k.status === 'ACTIVE' ? 'SAFE' : 'CRITICAL')}">${escHtml(k.status)}</span></td>
                      <td style="padding:10px;text-align:right;">
                        ${k.status === 'ACTIVE' ? `<button class="btn btn-secondary btn-sm revoke-key-btn" data-key-id="${escHtml(k.id)}" type="button">Revoke</button>` : ''}
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">SCaaS REST Integration</h2>
            <span class="mono-tag">POST /api/v1/inspect</span>
          </div>
          <div class="card-body">
            <p style="font-size:13px;color:var(--ink-secondary);margin-top:0;">
              External edge gateways, VMS bridges, hospital systems, or environmental monitors can submit photos or videos via the authenticated SCaaS endpoint:
            </p>
            <pre style="background:var(--bg-viewport);color:#e2e8f0;padding:12px 14px;border-radius:6px;font-family:var(--font-mono);font-size:12px;overflow-x:auto;">${escHtml(curlSnippet)}</pre>
          </div>
        </section>
      </div>
    `;
  }

  openAddPolicyModal() {
    const html = `
      <div class="card-header">
        <h3 class="card-title">Add Custom Industry Safety Policy</h3>
        <button id="modal-close-btn" class="btn-icon" type="button">✕</button>
      </div>
      <form id="new-policy-form" class="card-body" style="display:flex;flex-direction:column;gap:12px;">
        <div class="form-grid">
          <div class="field">
            <label for="pol-code">Rule Code</label>
            <input id="pol-code" class="input" required placeholder="e.g., MIN_RESPIRATOR" />
          </div>
          <div class="field">
            <label for="pol-ind">Industry Sector</label>
            <input id="pol-ind" class="input" required value="all" placeholder="e.g., oil_gas, healthcare, mining" />
          </div>
        </div>
        <div class="field">
          <label for="pol-name">Policy Name</label>
          <input id="pol-name" class="input" required placeholder="e.g., Confined Space Gas Check" />
        </div>
        <div class="field">
          <label for="pol-desc">Description</label>
          <input id="pol-desc" class="input" required placeholder="Brief compliance requirement description" />
        </div>
        <div class="form-grid">
          <div class="field">
            <label for="pol-ref">Regulatory Standard</label>
            <input id="pol-ref" class="input" required placeholder="e.g., OSHA 1910.146 / ISO 45001" />
          </div>
          <div class="field">
            <label for="pol-sev">Severity</label>
            <select id="pol-sev" class="select">
              <option value="PREEMPTIVE">PREEMPTIVE</option>
              <option value="HIGH" selected>HIGH</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="MEDIUM">MEDIUM</option>
            </select>
          </div>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
          <button id="modal-cancel-btn" class="btn btn-secondary" type="button">Cancel</button>
          <button class="btn btn-primary" type="submit">Create Policy</button>
        </div>
      </form>
    `;
    this.app.openModal(html);
    document.getElementById('modal-close-btn')?.addEventListener('click', () => this.app.closeModal());
    document.getElementById('modal-cancel-btn')?.addEventListener('click', () => this.app.closeModal());
    document.getElementById('new-policy-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiRequest('/api/rules', {
          method: 'POST',
          body: {
            code: document.getElementById('pol-code').value.trim(),
            industry: document.getElementById('pol-ind').value.trim(),
            name: document.getElementById('pol-name').value.trim(),
            description: document.getElementById('pol-desc').value.trim(),
            regulatory_ref: document.getElementById('pol-ref').value.trim(),
            severity: document.getElementById('pol-sev').value,
          },
        });
        this.app.closeModal();
        this.app.toast('Custom policy created.');
        await this.draw();
      } catch (err) {
        this.app.toast(`Policy error: ${err.message}`);
      }
    });
  }

  bindEvents() {
    document.getElementById('tab-set-policies')?.addEventListener('click', () => { this.tab = 'policies'; this.draw(); });
    document.getElementById('tab-set-provider')?.addEventListener('click', () => { this.tab = 'provider'; this.draw(); });
    document.getElementById('tab-set-sites')?.addEventListener('click', () => { this.tab = 'sites'; this.draw(); });
    document.getElementById('tab-set-keys')?.addEventListener('click', () => { this.tab = 'apikeys'; this.draw(); });

    document.getElementById('btn-add-policy')?.addEventListener('click', () => this.openAddPolicyModal());

    document.getElementById('policies-framework-select')?.addEventListener('change', (e) => {
      this.previewFramework = e.target.value || 'osha_ansi';
      this.draw();
    });

    this.container.querySelectorAll('.rule-ind-filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.ruleIndustryFilter = btn.getAttribute('data-ind') || 'all';
        this.draw();
      });
    });

    this.container.querySelectorAll('.del-rule-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/rules/${encodeURIComponent(btn.getAttribute('data-rule-id'))}`, { method: 'DELETE' });
        this.app.toast('Policy removed.');
        await this.draw();
      });
    });

    this.container.querySelectorAll('.rule-en-chk').forEach((chk) => {
      chk.addEventListener('change', async () => {
        await apiRequest(`/api/rules/${encodeURIComponent(chk.getAttribute('data-rule-id'))}`, {
          method: 'PATCH',
          body: { enabled: chk.checked },
        });
        this.app.toast('Safety policy updated.');
      });
    });

    this.container.querySelectorAll('.rule-tti-input').forEach((inp) => {
      inp.addEventListener('change', async () => {
        await apiRequest(`/api/rules/${encodeURIComponent(inp.getAttribute('data-rule-id'))}`, {
          method: 'PATCH',
          body: { preemptive_threshold_sec: Number(inp.value) },
        });
        this.app.toast('Pre-emptive TTI threshold saved.');
      });
    });

    this.container.querySelectorAll('.rule-cd-input').forEach((inp) => {
      inp.addEventListener('change', async () => {
        await apiRequest(`/api/rules/${encodeURIComponent(inp.getAttribute('data-rule-id'))}`, {
          method: 'PATCH',
          body: { cooldown_sec: Number(inp.value) },
        });
        this.app.toast('Deduplication cooldown saved.');
      });
    });

    document.getElementById('provider-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = {
        active_provider: document.getElementById('prov-active').value,
        escalation_timeout_sec: Number(document.getElementById('prov-esc').value),
        openai_api_key: document.getElementById('prov-openai-key').value,
        openai_model: document.getElementById('prov-openai-model').value,
        gemini_api_key: document.getElementById('prov-gemini-key').value,
        gemini_model: document.getElementById('prov-gemini-model').value,
        roboflow_api_key: document.getElementById('prov-rf-key').value,
        roboflow_model_id: document.getElementById('prov-rf-model').value,
      };
      const updated = await apiRequest('/api/settings/provider', { method: 'PUT', body });
      document.getElementById('provider-pill').textContent = updated.active_provider;
      this.app.toast(`Vision engine set to "${updated.active_provider}".`);
      await this.draw();
    });

    this.container.querySelectorAll('.site-fw-select').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const sid = sel.getAttribute('data-site-id');
        const fw = sel.value;
        await apiRequest(`/api/sites/${encodeURIComponent(sid)}`, {
          method: 'PATCH',
          body: { standard_framework: fw },
        });
        await this.app.refreshSites();
        this.app.toast(`Updated site compliance standard to ${this.app.standardShort(fw)}.`);
        await this.draw();
      });
    });

    document.getElementById('new-site-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      await apiRequest('/api/sites', {
        method: 'POST',
        body: {
          name: document.getElementById('site-name-in').value.trim(),
          industry: document.getElementById('site-ind-in').value,
          standard_framework: document.getElementById('site-fw-in')?.value || 'osha_ansi',
          facility_type: document.getElementById('site-type-in').value.trim(),
          location: document.getElementById('site-loc-in').value.trim(),
        },
      });
      await this.app.refreshSites();
      this.app.toast('Facility registered.');
      await this.draw();
    });

    this.container.querySelectorAll('.del-cam-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/cameras/${encodeURIComponent(btn.getAttribute('data-cam-id'))}`, { method: 'DELETE' });
        this.app.toast('Camera removed.');
        await this.draw();
      });
    });

    document.getElementById('create-key-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const created = await apiRequest('/api/api-keys', {
        method: 'POST',
        body: {
          name: document.getElementById('key-name-in').value.trim(),
          site_id: this.app.currentSiteId || 'site-alpha',
        },
      });
      this.revealedApiKey = created.api_key;
      this.app.toast('SCaaS API key issued.');
      await this.draw();
    });

    this.container.querySelectorAll('.revoke-key-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/api-keys/${encodeURIComponent(btn.getAttribute('data-key-id'))}`, { method: 'DELETE' });
        this.app.toast('API key revoked.');
        await this.draw();
      });
    });
  }
}
