/** Settings View: Safety Policies, AI Vision Engine, Sites & Cameras, SCaaS API Keys, Appearance & Shortcuts */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime } from '../api.js';
import { getStoredTheme, getSystemTheme, setThemePreference } from '../theme.js';

export class SettingsView {
  constructor(app) {
    this.app = app;
    this.tab = 'policies'; // 'policies' | 'provider' | 'sites' | 'apikeys' | 'appearance'
    this.ruleIndustryFilter = 'all';
    this.previewFramework = 'osha_ansi';
    this.revealedApiKey = null;
    this.container = null;
    this.onThemeChange = () => {
      if (this.tab === 'appearance' && this.app.currentView === 'settings' && this.container) {
        this.syncAppearanceUI();
      }
    };
    window.addEventListener('aegis:theme-change', this.onThemeChange);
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
      <div class="tab-strip" role="tablist" aria-label="Settings sections">
        <button id="tab-set-policies" class="tab-btn" role="tab" aria-selected="${this.tab === 'policies' ? 'true' : 'false'}" type="button">
          <span>Safety Policies</span>
          <span class="tab-count">${rules.length}</span>
        </button>
        <button id="tab-set-provider" class="tab-btn" role="tab" aria-selected="${this.tab === 'provider' ? 'true' : 'false'}" type="button">AI &amp; Vision Engine</button>
        <button id="tab-set-sites" class="tab-btn" role="tab" aria-selected="${this.tab === 'sites' ? 'true' : 'false'}" type="button">
          <span>Sites &amp; Cameras</span>
          <span class="tab-count">${sites.length}</span>
        </button>
        <button id="tab-set-keys" class="tab-btn" role="tab" aria-selected="${this.tab === 'apikeys' ? 'true' : 'false'}" type="button">SCaaS API Keys</button>
        <button id="tab-set-appearance" class="tab-btn" role="tab" aria-selected="${this.tab === 'appearance' ? 'true' : 'false'}" type="button">Appearance</button>
      </div>

      <div id="settings-panel">
        ${this.tab === 'policies' ? this.renderPoliciesHtml(rules) : ''}
        ${this.tab === 'provider' ? this.renderProviderHtml(provider) : ''}
        ${this.tab === 'sites' ? this.renderSitesHtml(sites, cameras) : ''}
        ${this.tab === 'apikeys' ? this.renderApiKeysHtml(apiKeys) : ''}
        ${this.tab === 'appearance' ? this.renderAppearanceHtml() : ''}
      </div>
    `;

    this.bindEvents();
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
        <div class="card-header card-header-wrap">
          <div>
            <h2 class="card-title" id="policies-table-title">Multi-Industry EHS Policies &amp; Pre-emption Thresholds</h2>
            <div class="card-sub">Configure OSHA, ISO, IOGP/API, NUPRC/NESREA, UK HSE, WHO/CDC, or custom industry policies</div>
          </div>
          <div class="toolbar-group">
            <label class="studio-select-label" for="policies-framework-select">
              <span>Preview Framework</span>
              <select id="policies-framework-select" class="select-compact">
                ${standards.map((fw) => `
                  <option value="${escHtml(fw.id)}" ${this.previewFramework === fw.id ? 'selected' : ''}>${escHtml(fw.label)}</option>
                `).join('')}
              </select>
            </label>
            <button id="btn-add-policy" class="btn btn-primary btn-sm" type="button">+ Add Custom Policy</button>
          </div>
        </div>
        <div style="padding:10px 16px;border-bottom:1px solid var(--border-subtle);background:var(--bg-rail);">
          <div class="chip-group" role="group" aria-label="Filter policies by industry">
            ${sectors.map((s) => `
              <button class="chip-btn rule-ind-filter ${this.ruleIndustryFilter === s.id ? 'active' : ''}" data-ind="${escHtml(s.id)}" type="button">${escHtml(s.label)}</button>
            `).join('')}
          </div>
        </div>
        <div class="table-wrap" tabindex="0" role="region" aria-labelledby="policies-table-title">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col">Policy &amp; Category</th>
                <th scope="col">Sector</th>
                <th scope="col">Resolved Clause (${escHtml(this.app.standardShort(this.previewFramework))})</th>
                <th scope="col">TTI (s)</th>
                <th scope="col">Cooldown (s)</th>
                <th scope="col">Enabled</th>
                <th scope="col" aria-label="Remove"></th>
              </tr>
            </thead>
            <tbody>
              ${rules.map((r) => `
                <tr>
                  <td>
                    <div class="cell-title" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span>${escHtml(r.name)}</span>
                      <span class="mono-tag mono-tag-sm">${escHtml(r.code)}</span>
                      <span class="mono-tag mono-tag-sm">${escHtml(String(r.category || 'safety').toUpperCase())}</span>
                    </div>
                    <div class="cell-sub">${escHtml(r.description)}</div>
                  </td>
                  <td><span class="mono-tag mono-tag-sm">${escHtml(this.app.industryShort(r.industry))}</span></td>
                  <td><span class="mono-tag mono-tag-sm">${escHtml(r.resolved_standard || r.regulatory_ref)}</span></td>
                  <td>
                    <input class="input input-compact rule-tti-input" aria-label="TTI threshold for ${escHtml(r.code)}" data-rule-id="${escHtml(r.id)}" type="number" step="0.5" min="1" max="12" value="${r.preemptive_threshold_sec}" style="width:70px;" />
                  </td>
                  <td>
                    <input class="input input-compact rule-cd-input" aria-label="Cooldown seconds for ${escHtml(r.code)}" data-rule-id="${escHtml(r.id)}" type="number" step="5" min="5" max="300" value="${r.cooldown_sec}" style="width:70px;" />
                  </td>
                  <td>
                    <label class="switch" aria-label="Enable ${escHtml(r.code)}">
                      <input type="checkbox" class="rule-en-chk" data-rule-id="${escHtml(r.id)}" ${r.enabled ? 'checked' : ''} />
                      <span class="switch-slider"></span>
                    </label>
                  </td>
                  <td class="cell-actions">
                    <button class="btn btn-ghost btn-xs del-rule-btn" data-rule-id="${escHtml(r.id)}" aria-label="Remove ${escHtml(r.code)}" title="Remove policy" type="button">✕</button>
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
      <section class="card" style="max-width:780px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Vision &amp; HSE Agent Provider Configuration</h2>
            <div class="card-sub">Switch between local CV inspection or cloud multimodal providers</div>
          </div>
          <span class="badge badge-info">Active: ${escHtml(p.active_provider)}</span>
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

          <div class="form-grid" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
            <div class="field">
              <label for="prov-openai-key">OpenAI API Key <span class="badge ${p.has_openai_key ? 'badge-safe' : 'badge-neutral'}" style="margin-inline-start:4px;">${p.has_openai_key ? 'Configured' : 'Not Set'}</span></label>
              <input id="prov-openai-key" class="input" type="password" value="${escHtml(p.openai_api_key_masked)}" placeholder="sk-..." autocomplete="off" />
            </div>
            <div class="field">
              <label for="prov-openai-model">OpenAI Vision Model</label>
              <input id="prov-openai-model" class="input" value="${escHtml(p.openai_model)}" />
            </div>
          </div>

          <div class="form-grid" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
            <div class="field">
              <label for="prov-gemini-key">Gemini API Key <span class="badge ${p.has_gemini_key ? 'badge-safe' : 'badge-neutral'}" style="margin-inline-start:4px;">${p.has_gemini_key ? 'Configured' : 'Not Set'}</span></label>
              <input id="prov-gemini-key" class="input" type="password" value="${escHtml(p.gemini_api_key_masked)}" placeholder="AIza..." autocomplete="off" />
            </div>
            <div class="field">
              <label for="prov-gemini-model">Gemini Model</label>
              <input id="prov-gemini-model" class="input" value="${escHtml(p.gemini_model)}" />
            </div>
          </div>

          <div class="form-grid" style="padding-top:12px;border-top:1px solid var(--border-subtle);">
            <div class="field">
              <label for="prov-rf-key">Roboflow API Key <span class="badge ${p.has_roboflow_key ? 'badge-safe' : 'badge-neutral'}" style="margin-inline-start:4px;">${p.has_roboflow_key ? 'Configured' : 'Not Set'}</span></label>
              <input id="prov-rf-key" class="input" type="password" value="${escHtml(p.roboflow_api_key_masked)}" placeholder="rf_..." autocomplete="off" />
            </div>
            <div class="field">
              <label for="prov-rf-model">Roboflow Model ID</label>
              <input id="prov-rf-model" class="input" value="${escHtml(p.roboflow_model_id)}" />
            </div>
          </div>

          <div class="modal-footer">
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
            <div>
              <h2 class="card-title">Facilities &amp; Compliance Standards</h2>
              <div class="card-sub">Assign active regulatory framework per site</div>
            </div>
          </div>
          <div>
            ${sites.map((s) => `
              <div class="site-item-row">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <span class="cell-title">${escHtml(s.name)}</span>
                  <div class="toolbar-group" style="gap:5px;">
                    <span class="mono-tag mono-tag-sm">${escHtml(this.app.industryShort(s.industry))}</span>
                    <span class="badge badge-safe">${escHtml(s.status)}</span>
                  </div>
                </div>
                <div class="cell-sub" style="margin:0;">${escHtml(s.facility_type)} · ${escHtml(s.location)}</div>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <span style="font-size:11.5px;color:var(--ink-secondary);font-weight:600;">Active Standard</span>
                  <select class="select-compact site-fw-select" aria-label="Compliance framework for ${escHtml(s.name)}" data-site-id="${escHtml(s.id)}">
                    ${standards.map((fw) => `
                      <option value="${escHtml(fw.id)}" ${(s.standard_framework || 'osha_ansi') === fw.id ? 'selected' : ''}>${escHtml(fw.label)}</option>
                    `).join('')}
                  </select>
                </div>
              </div>
            `).join('')}
          </div>

          <form id="new-site-form" class="card-body" style="border-top:1px solid var(--border-subtle);background:var(--bg-rail);display:flex;flex-direction:column;gap:9px;">
            <div class="cell-title">Register New Facility (Any Industry)</div>
            <label for="site-name-in" class="sr-only">Facility name</label>
            <input id="site-name-in" class="input" required placeholder="Facility name (e.g., West Refinery Unit 3 / Regional ICU)" />
            <div class="form-grid">
              <select id="site-ind-in" class="select" aria-label="Facility industry">
                ${industries.map((ind) => `<option value="${escHtml(ind.id)}">${escHtml(ind.label)}</option>`).join('')}
                <option value="mining">Mining &amp; Extraction</option>
                <option value="manufacturing">Discrete Manufacturing</option>
                <option value="energy">Power &amp; Utilities</option>
              </select>
              <select id="site-fw-in" class="select" aria-label="Compliance Standard Framework">
                ${standards.map((fw) => `<option value="${escHtml(fw.id)}">${escHtml(fw.label)}</option>`).join('')}
              </select>
            </div>
            <div class="form-grid">
              <input id="site-type-in" class="input" required aria-label="Facility type" placeholder="Facility type (e.g., Offshore Platform)" />
              <input id="site-loc-in" class="input" required aria-label="Facility location" placeholder="Location (e.g., Lagos, Houston, Rotterdam)" />
            </div>
            <button class="btn btn-secondary btn-sm" type="submit" style="align-self:flex-start;">+ Add Site</button>
          </form>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="cams-table-title">Registered Cameras</h2>
              <div class="card-sub">${cameras.length} active or configured streams</div>
            </div>
          </div>
          <div class="table-wrap" tabindex="0" role="region" aria-labelledby="cams-table-title">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Camera</th>
                  <th scope="col">Status</th>
                  <th scope="col" style="text-align:end;">Action</th>
                </tr>
              </thead>
              <tbody>
                ${cameras.map((c) => `
                  <tr>
                    <td>
                      <div class="cell-title">${escHtml(c.name)}</div>
                      <div class="cell-sub">${escHtml(c.zone_name)} · ${escHtml(this.app.industryShort(c.industry))} · ${escHtml(this.app.standardShort(c.standard_framework || 'osha_ansi'))}</div>
                    </td>
                    <td><span class="badge ${badgeClassFor(c.status)}">${escHtml(c.status)}</span></td>
                    <td class="cell-actions">
                      <button class="btn btn-danger btn-xs del-cam-btn" data-cam-id="${escHtml(c.id)}" type="button">Remove</button>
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
            <div>
              <h2 class="card-title" id="apikeys-table-title">SCaaS External API Keys</h2>
              <div class="card-sub">Provision credentials for edge NVRs, VMS bridges, and CI audits</div>
            </div>
          </div>
          <div class="card-body" style="display:flex;flex-direction:column;gap:12px;">
            <form id="create-key-form" style="display:flex;gap:8px;">
              <label for="key-name-in" class="sr-only">Gateway or partner name</label>
              <input id="key-name-in" class="input" style="flex:1;" required placeholder="Gateway / Partner name (e.g., Offshore Edge NVR)" />
              <button class="btn btn-primary btn-sm" type="submit">Issue API Key</button>
            </form>

            ${this.revealedApiKey ? `
              <div class="reveal-key-box">
                <div>
                  <strong>New API Key Created (copy now):</strong><br />
                  <code>${escHtml(this.revealedApiKey)}</code>
                </div>
                <button id="btn-copy-apikey" class="btn btn-secondary btn-xs" type="button">Copy Key</button>
              </div>
            ` : ''}

            <div class="table-wrap" tabindex="0" role="region" aria-labelledby="apikeys-table-title">
              <table class="data-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Prefix</th>
                    <th scope="col">Status</th>
                    <th scope="col" style="text-align:end;">Action</th>
                  </tr>
                </thead>
                <tbody>
                  ${keys.map((k) => `
                    <tr>
                      <td>
                        <div class="cell-title">${escHtml(k.name)}</div>
                        <div class="cell-sub">Used: ${formatRelativeTime(k.last_used_at)}</div>
                      </td>
                      <td><span class="mono-tag mono-tag-sm">${escHtml(k.key_prefix)}...</span></td>
                      <td><span class="badge ${badgeClassFor(k.status === 'ACTIVE' ? 'SAFE' : 'CRITICAL')}">${escHtml(k.status)}</span></td>
                      <td class="cell-actions">
                        ${k.status === 'ACTIVE' ? `<button class="btn btn-secondary btn-xs revoke-key-btn" data-key-id="${escHtml(k.id)}" type="button">Revoke</button>` : ''}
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
            <div>
              <h2 class="card-title">SCaaS REST Integration</h2>
              <div class="card-sub">Submit photos or videos programmatically from any edge gateway</div>
            </div>
            <span class="mono-tag mono-tag-sm">POST /api/v1/inspect</span>
          </div>
          <div class="card-body">
            <div class="code-panel">
              <div class="code-panel-head">
                <span>shell · cURL</span>
                <button id="btn-copy-curl" class="code-copy-btn" type="button">Copy</button>
              </div>
              <pre id="curl-snippet-pre">${escHtml(curlSnippet)}</pre>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  renderAppearanceHtml() {
    const stored = getStoredTheme();
    const sys = getSystemTheme();
    const activePref = stored || 'system';
    const sysText = `Currently ${sys}`;

    return `
      <div style="display:flex;flex-direction:column;gap:18px;max-width:860px;">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Theme Preference</h2>
              <div class="card-sub">Match your operating system automatically or pin a light or dark workspace</div>
            </div>
            <span id="appearance-current-badge" class="mono-tag mono-tag-sm">${escHtml(activePref)}</span>
          </div>
          <div class="card-body">
            <div class="theme-option-grid" role="group" aria-label="Color theme preference">
              <button class="theme-card" data-theme-choice="system" aria-pressed="${activePref === 'system' ? 'true' : 'false'}" type="button">
                <div class="theme-preview theme-preview-system" aria-hidden="true">
                  <div class="tp-rail"></div>
                  <div class="tp-body"><div class="tp-bar"></div><div class="tp-cards"><div class="tp-card"></div><div class="tp-card"></div></div></div>
                </div>
                <div>
                  <div class="theme-card-head">
                    <span class="theme-card-title">System</span>
                    <span class="mono-tag mono-tag-sm" id="theme-sys-tag">${escHtml(sysText)}</span>
                  </div>
                  <div class="theme-card-desc">Follow your OS light/dark setting automatically</div>
                </div>
              </button>

              <button class="theme-card" data-theme-choice="light" aria-pressed="${activePref === 'light' ? 'true' : 'false'}" type="button">
                <div class="theme-preview theme-preview-light" aria-hidden="true">
                  <div class="tp-rail"></div>
                  <div class="tp-body"><div class="tp-bar"></div><div class="tp-cards"><div class="tp-card"></div><div class="tp-card"></div></div></div>
                </div>
                <div>
                  <div class="theme-card-head">
                    <span class="theme-card-title">Light</span>
                  </div>
                  <div class="theme-card-desc">Crisp daylight workspace for bright control rooms</div>
                </div>
              </button>

              <button class="theme-card" data-theme-choice="dark" aria-pressed="${activePref === 'dark' ? 'true' : 'false'}" type="button">
                <div class="theme-preview theme-preview-dark" aria-hidden="true">
                  <div class="tp-rail"></div>
                  <div class="tp-body"><div class="tp-bar"></div><div class="tp-cards"><div class="tp-card"></div><div class="tp-card"></div></div></div>
                </div>
                <div>
                  <div class="theme-card-head">
                    <span class="theme-card-title">Dark</span>
                  </div>
                  <div class="theme-card-desc">Low-glare charcoal surface for 24/7 monitoring</div>
                </div>
              </button>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Keyboard Shortcuts</h2>
              <div class="card-sub">Navigate views and dispatch actions without leaving the keyboard</div>
            </div>
          </div>
          <div class="card-body">
            <div class="shortcut-grid">
              <div class="shortcut-row"><span>Open Command Palette</span><span class="shortcut-keys"><kbd class="kbd">⌘</kbd><kbd class="kbd">K</kbd></span></div>
              <div class="shortcut-row"><span>Go to Live Monitor</span><span class="shortcut-keys"><kbd class="kbd">G</kbd><kbd class="kbd">L</kbd></span></div>
              <div class="shortcut-row"><span>Go to Inspect Media</span><span class="shortcut-keys"><kbd class="kbd">G</kbd><kbd class="kbd">I</kbd></span></div>
              <div class="shortcut-row"><span>Go to Alerts Console</span><span class="shortcut-keys"><kbd class="kbd">G</kbd><kbd class="kbd">A</kbd></span></div>
              <div class="shortcut-row"><span>Go to Compliance Reports</span><span class="shortcut-keys"><kbd class="kbd">G</kbd><kbd class="kbd">R</kbd></span></div>
              <div class="shortcut-row"><span>Go to Settings</span><span class="shortcut-keys"><kbd class="kbd">G</kbd><kbd class="kbd">S</kbd></span></div>
              <div class="shortcut-row"><span>Dismiss Modal / Drawer</span><span class="shortcut-keys"><kbd class="kbd">Esc</kbd></span></div>
              <div class="shortcut-row"><span>Focus Camera Viewport</span><span class="shortcut-keys"><kbd class="kbd">Enter</kbd></span></div>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  syncAppearanceUI() {
    const activePref = getStoredTheme() || 'system';
    const sys = getSystemTheme();
    this.container?.querySelectorAll('.theme-card').forEach((card) => {
      card.setAttribute('aria-pressed', card.getAttribute('data-theme-choice') === activePref ? 'true' : 'false');
    });
    const badge = document.getElementById('appearance-current-badge');
    if (badge) badge.textContent = activePref;
    const sysTag = document.getElementById('theme-sys-tag');
    if (sysTag) sysTag.textContent = `Currently ${sys}`;
  }

  openAddPolicyModal() {
    const html = `
      <div class="card-header">
        <div>
          <h1 id="modal-title" class="card-title">Add Custom Industry Safety Policy</h1>
          <div class="card-sub">Define a custom regulatory rule and pre-emption threshold</div>
        </div>
        <button id="modal-close-btn" class="btn-icon" type="button" aria-label="Close modal">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <form id="new-policy-form" class="card-body" style="display:flex;flex-direction:column;gap:12px;">
        <div class="form-grid">
          <div class="field">
            <label for="pol-code">Rule Code</label>
            <input id="pol-code" class="input" required autofocus placeholder="e.g., MIN_RESPIRATOR" />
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
        <div class="modal-footer">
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
    document.getElementById('tab-set-appearance')?.addEventListener('click', () => { this.tab = 'appearance'; this.draw(); });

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
        this.app.refreshCameraCount();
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

    document.getElementById('btn-copy-apikey')?.addEventListener('click', async () => {
      if (!this.revealedApiKey) return;
      try {
        await navigator.clipboard.writeText(this.revealedApiKey);
        this.app.toast('API key copied to clipboard.');
      } catch {
        this.app.toast('Select and copy the key manually.');
      }
    });

    document.getElementById('btn-copy-curl')?.addEventListener('click', async () => {
      const txt = document.getElementById('curl-snippet-pre')?.textContent || '';
      try {
        await navigator.clipboard.writeText(txt);
        this.app.toast('cURL snippet copied to clipboard.');
      } catch {
        this.app.toast('Select and copy the snippet manually.');
      }
    });

    this.container.querySelectorAll('.revoke-key-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await apiRequest(`/api/api-keys/${encodeURIComponent(btn.getAttribute('data-key-id'))}`, { method: 'DELETE' });
        this.app.toast('API key revoked.');
        await this.draw();
      });
    });

    this.container.querySelectorAll('.theme-card').forEach((card) => {
      card.addEventListener('click', () => {
        const choice = card.getAttribute('data-theme-choice');
        setThemePreference(choice);
        this.syncAppearanceUI();
        this.app.toast(`Appearance preference set to ${choice}.`);
      });
    });
  }
}
