/** Reusable Modal to Manually Flag PPE & Operational Safety Violations against Specific Standards */

import { apiRequest, escHtml } from '../api.js';

const CATEGORY_OPTIONS = [
  { id: 'ppe', label: 'PPE Violations (Head, Eye, Gloves, Respirator, Vest, Harness, FR, Clinical)' },
  { id: 'proximity', label: 'Equipment & Forklift Proximity' },
  { id: 'perimeter', label: 'Restricted / Exclusion Zone Breach' },
  { id: 'process_safety', label: 'Process Safety & Hydrocarbon Gas Release' },
  { id: 'fire_ignition', label: 'Hot-Work, Sparks & Fire Ignition' },
  { id: 'biohazard', label: 'Healthcare Biohazard & Clinical Waste' },
  { id: 'environmental', label: 'Environmental Spill & Stormwater Runoff' },
  { id: 'emissions', label: 'Fugitive Emissions, Smoke & Air Quality' },
  { id: 'housekeeping', label: 'Housekeeping, Egress & Fire Exits' },
];

export function openFlagViolationModal(app, prefill = {}, onSuccess = null) {
  const sites = app.sites || [];
  const frameworks = app.standards || [];
  const catalog = app.standardsCatalog || {};

  const initialSiteId = prefill.site_id || app.currentSiteId || (sites[0]?.id || 'site-alpha');
  const matchedSite = sites.find((s) => s.id === initialSiteId);
  const initialFramework = prefill.standard_framework || matchedSite?.standard_framework || 'osha_ansi';
  const initialCategory = prefill.violation_category || 'ppe';

  const rulesForCategory = (cat) => {
    const entries = Object.entries(catalog).filter(([, meta]) => meta.category === cat);
    return entries.length ? entries : Object.entries(catalog);
  };

  const initialRules = rulesForCategory(initialCategory);
  const initialRuleCode = (prefill.rule_code && catalog[prefill.rule_code])
    ? prefill.rule_code
    : (initialRules[0]?.[0] || 'PPE_HARDHAT');

  const resolveClause = (code, fwId) => {
    const entry = catalog[code];
    if (!entry) return 'ISO 45001:2018 Clause 8.1.2';
    return (entry.standards_by_framework && entry.standards_by_framework[fwId]) || entry.standard || 'ISO 45001:2018';
  };

  const defaultZone = prefill.zone_name || 'Monitored Work Zone';
  const contextPills = [
    prefill.camera_id ? `<span class="mono-tag mono-tag-sm">CAM: ${escHtml(prefill.camera_id.toUpperCase())}</span>` : '',
    prefill.inspection_id ? `<span class="mono-tag mono-tag-sm">AUDIT: ${escHtml(prefill.inspection_id)}</span>` : '',
  ].filter(Boolean).join('');

  const html = `
    <div class="card-header">
      <div>
        <h1 id="modal-title" class="card-title">Flag Compliance / PPE Violation</h1>
        ${contextPills ? `<div class="cell-sub">${contextPills}</div>` : '<div class="card-sub">Resolve policy &amp; regulatory citation before dispatching alert</div>'}
      </div>
      <button id="modal-close-btn" class="btn-icon" type="button" aria-label="Close modal">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    </div>
    <form id="flag-violation-form" class="card-body" style="display:flex;flex-direction:column;gap:12px;">
      <div class="form-grid">
        <div class="field">
          <label for="fv-site">Facility / Site</label>
          <select id="fv-site" class="select" autofocus>
            ${sites.map((s) => `
              <option value="${escHtml(s.id)}" ${s.id === initialSiteId ? 'selected' : ''}>${escHtml(s.name)} (${escHtml(app.industryShort(s.industry))})</option>
            `).join('')}
          </select>
        </div>
        <div class="field">
          <label for="fv-category">Violation Category</label>
          <select id="fv-category" class="select">
            ${CATEGORY_OPTIONS.map((c) => `
              <option value="${escHtml(c.id)}" ${c.id === initialCategory ? 'selected' : ''}>${escHtml(c.label)}</option>
            `).join('')}
          </select>
        </div>
      </div>

      <div class="form-grid">
        <div class="field">
          <label for="fv-rule">Specific Policy / Violation Type</label>
          <select id="fv-rule" class="select">
            ${initialRules.map(([code, meta]) => `
              <option value="${escHtml(code)}" ${code === initialRuleCode ? 'selected' : ''}>${escHtml(meta.title)} (${escHtml(code)})</option>
            `).join('')}
          </select>
        </div>
        <div class="field">
          <label for="fv-framework">Regulatory Standard Framework</label>
          <select id="fv-framework" class="select">
            ${frameworks.map((fw) => `
              <option value="${escHtml(fw.id)}" ${fw.id === initialFramework ? 'selected' : ''}>${escHtml(fw.label)}</option>
            `).join('')}
          </select>
        </div>
      </div>

      <div class="field-highlight">
        <div class="form-grid">
          <div class="field">
            <label for="fv-clause">Cited Regulatory Clause (Auto-Resolved)</label>
            <input id="fv-clause" class="input" required value="${escHtml(resolveClause(initialRuleCode, initialFramework))}" />
          </div>
          <div class="field">
            <label for="fv-severity">Severity</label>
            <select id="fv-severity" class="select">
              <option value="LOW">LOW</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH" selected>HIGH</option>
              <option value="CRITICAL">CRITICAL</option>
            </select>
          </div>
        </div>
      </div>

      <div class="form-grid">
        <div class="field">
          <label for="fv-zone">Zone / Work Area</label>
          <input id="fv-zone" class="input" required value="${escHtml(defaultZone)}" />
        </div>
        <div class="field">
          <label for="fv-flagged-by">Flagged By</label>
          <input id="fv-flagged-by" class="input" value="HSE Inspector" />
        </div>
      </div>

      <div class="field">
        <label for="fv-title">Violation Title</label>
        <input id="fv-title" class="input" required value="${escHtml((catalog[initialRuleCode]?.title || 'Safety Violation') + ' (Manual Flag)')}" />
      </div>

      <div class="field">
        <label for="fv-desc">Observation &amp; Corrective Notes</label>
        <textarea id="fv-desc" class="textarea" rows="2" required>${escHtml(catalog[initialRuleCode]?.remediation || 'Verified non-compliance requiring immediate supervisor intervention.')}</textarea>
      </div>

      <div class="modal-footer">
        <button id="modal-cancel-btn" class="btn btn-secondary" type="button">Cancel</button>
        <button id="fv-submit-btn" class="btn btn-primary" type="submit">Flag Violation</button>
      </div>
    </form>
  `;

  app.openModal(html);

  const siteEl = document.getElementById('fv-site');
  const catEl = document.getElementById('fv-category');
  const ruleEl = document.getElementById('fv-rule');
  const fwEl = document.getElementById('fv-framework');
  const clauseEl = document.getElementById('fv-clause');
  const titleEl = document.getElementById('fv-title');
  const descEl = document.getElementById('fv-desc');
  let titleEditedManually = false;
  let descEditedManually = false;
  let fwEditedManually = Boolean(prefill.standard_framework);

  titleEl?.addEventListener('input', () => { titleEditedManually = true; });
  descEl?.addEventListener('input', () => { descEditedManually = true; });

  const syncClauseAndMetadata = () => {
    const code = ruleEl.value;
    const fwId = fwEl.value;
    const entry = catalog[code];
    clauseEl.value = resolveClause(code, fwId);
    if (!titleEditedManually && entry) {
      titleEl.value = `${entry.title} (Manual Flag)`;
    }
    if (!descEditedManually && entry) {
      descEl.value = entry.remediation || 'Observed safety non-compliance under active standard.';
    }
  };

  siteEl?.addEventListener('change', () => {
    if (!fwEditedManually) {
      const s = sites.find((x) => x.id === siteEl.value);
      if (s?.standard_framework) {
        fwEl.value = s.standard_framework;
        syncClauseAndMetadata();
      }
    }
  });

  catEl?.addEventListener('change', () => {
    const entries = rulesForCategory(catEl.value);
    ruleEl.innerHTML = entries
      .map(([code, meta]) => `<option value="${escHtml(code)}">${escHtml(meta.title)} (${escHtml(code)})</option>`)
      .join('');
    titleEditedManually = false;
    descEditedManually = false;
    syncClauseAndMetadata();
  });

  ruleEl?.addEventListener('change', () => {
    titleEditedManually = false;
    descEditedManually = false;
    syncClauseAndMetadata();
  });

  fwEl?.addEventListener('change', () => {
    fwEditedManually = true;
    clauseEl.value = resolveClause(ruleEl.value, fwEl.value);
  });

  document.getElementById('modal-close-btn')?.addEventListener('click', () => app.closeModal());
  document.getElementById('modal-cancel-btn')?.addEventListener('click', () => app.closeModal());

  document.getElementById('flag-violation-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = document.getElementById('fv-submit-btn');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Flagging...';
    try {
      const payload = {
        site_id: siteEl.value,
        camera_id: prefill.camera_id || null,
        inspection_id: prefill.inspection_id || null,
        violation_category: catEl.value,
        rule_code: ruleEl.value,
        standard_framework: fwEl.value,
        custom_standard_ref: clauseEl.value.trim(),
        severity: document.getElementById('fv-severity').value,
        title: titleEl.value.trim(),
        description: descEl.value.trim(),
        zone_name: document.getElementById('fv-zone').value.trim(),
        flagged_by: document.getElementById('fv-flagged-by').value.trim() || 'HSE Inspector',
        snapshot_url: prefill.snapshot_url || '',
      };
      const res = await apiRequest('/api/alerts/flag', { method: 'POST', body: payload });
      app.closeModal();
      app.refreshAlertBadge();
      app.toast(`Flagged under ${payload.custom_standard_ref || app.standardShort(payload.standard_framework)}`);
      if (typeof onSuccess === 'function') {
        await onSuccess(res);
      }
    } catch (err) {
      app.toast(`Failed to flag violation: ${err.message}`);
      submitBtn.disabled = false;
      submitBtn.textContent = 'Flag Violation';
    }
  });
}
