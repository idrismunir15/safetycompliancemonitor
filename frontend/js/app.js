/** Main AegisHSE Frontend Application Router & Multi-Industry Coordinator */

import { apiRequest, escHtml } from './api.js';
import { AgentDrawer } from './components/agent_drawer.js';
import { openFlagViolationModal } from './components/flag_modal.js';
import { AlertsView } from './views/alerts.js';
import { InspectMediaView } from './views/inspect_media.js';
import { LiveMonitorView } from './views/live_monitor.js';
import { ReportsView } from './views/reports.js';
import { SettingsView } from './views/settings.js';
import { liveWS } from './ws.js';

const VIEW_TITLES = {
  live: 'Live Monitor',
  inspect: 'Inspect Media',
  alerts: 'Alerts Console',
  reports: 'Compliance Reports',
  settings: 'Platform Settings',
};

const INDUSTRY_SHORT = {
  construction: 'Construction',
  oil_gas: 'Oil & Gas',
  healthcare: 'Healthcare',
  environment: 'Environment',
  logistics: 'Logistics',
  general: 'Universal',
};

const STANDARD_SHORT = {
  osha_ansi: 'OSHA / ANSI',
  iso_global: 'ISO 45001 / 14001',
  iogp_api: 'IOGP / API / NFPA',
  nuprc_nesrea: 'NUPRC / NESREA',
  uk_hse: 'UK HSE',
  who_cdc_ipc: 'WHO / CDC IPC',
};

class AegisApp {
  constructor() {
    this.currentView = 'live';
    this.currentSiteId = '';
    this.currentIndustry = 'all';
    this.industries = [];
    this.standards = [];
    this.standardsCatalog = {};
    this.sites = [];
    this.audioEnabled = false;
    this.audioCtx = null;

    this.views = {
      live: new LiveMonitorView(this),
      inspect: new InspectMediaView(this),
      alerts: new AlertsView(this),
      reports: new ReportsView(this),
      settings: new SettingsView(this),
    };

    this.agentDrawer = new AgentDrawer(() => ({
      view: this.currentView,
      site_id: this.currentSiteId || null,
      industry: this.currentIndustry !== 'all' ? this.currentIndustry : null,
      inspection_id: this.views.inspect.currentInspection?.id || null,
    }));
  }

  industryLabel(id) {
    if (!id || id === 'all') return 'All Industries';
    const found = this.industries.find((i) => i.id === id);
    return found ? found.label : (INDUSTRY_SHORT[id] || id.replaceAll('_', ' '));
  }

  industryShort(id) {
    return INDUSTRY_SHORT[id] || (id ? id.replaceAll('_', ' ') : 'Universal');
  }

  standardLabel(id) {
    const found = this.standards.find((f) => f.id === id);
    return found ? found.label : (STANDARD_SHORT[id] || id || 'OSHA / ANSI');
  }

  standardShort(id) {
    const found = this.standards.find((f) => f.id === id);
    return found?.short || STANDARD_SHORT[id] || found?.label || id || 'OSHA / ANSI';
  }

  openFlagModal(prefill = {}, onSuccess = null) {
    openFlagViolationModal(this, prefill, onSuccess);
  }

  async init() {
    this.bindShellEvents();
    await Promise.all([
      this.loadIndustries(),
      this.loadStandards(),
      this.refreshSites(),
      this.refreshProviderPill(),
      this.refreshAlertBadge(),
    ]);

    liveWS.onStatus((state) => {
      const pill = document.getElementById('ws-status-pill');
      const txt = document.getElementById('ws-status-text');
      if (pill) pill.classList.toggle('online', state === 'online');
      if (txt) txt.textContent = state === 'online' ? 'Connected' : state === 'connecting' ? 'Connecting' : 'Reconnecting';
    });

    liveWS.onMessage((msg) => {
      if (msg.type === 'alert_created' && msg.alert) {
        this.refreshAlertBadge();
        this.handleIncomingAlert(msg.alert);
      } else if (msg.type === 'alert_updated') {
        this.refreshAlertBadge();
      }
      const activeObj = this.views[this.currentView];
      if (activeObj && typeof activeObj.onWSMessage === 'function') {
        activeObj.onWSMessage(msg);
      }
    });

    liveWS.connect();
    await this.navigate('live');
  }

  async loadIndustries() {
    try {
      this.industries = await apiRequest('/api/industries');
    } catch {
      this.industries = [];
    }
  }

  async loadStandards() {
    try {
      const res = await apiRequest('/api/standards');
      this.standards = res.frameworks || [];
      this.standardsCatalog = res.catalog || {};
    } catch {
      this.standards = [];
      this.standardsCatalog = {};
    }
  }

  bindShellEvents() {
    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        document.querySelector('.sidebar')?.classList.remove('open');
        this.navigate(view);
      });
    });

    document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
      document.querySelector('.sidebar')?.classList.toggle('open');
    });

    document.getElementById('site-select')?.addEventListener('change', (e) => {
      this.currentSiteId = e.target.value;
      if (this.currentSiteId) {
        this.currentIndustry = 'all';
      }
      this.views.live.focusCameraId = null;
      this.refreshAlertBadge();
      this.navigate(this.currentView);
    });

    document.getElementById('audio-toggle-btn')?.addEventListener('click', () => {
      this.audioEnabled = !this.audioEnabled;
      if (this.audioEnabled && !this.audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) this.audioCtx = new Ctx();
      }
      if (this.audioEnabled) this.playAlertChime('PREEMPTIVE');
      document.getElementById('audio-toggle-label').textContent = this.audioEnabled ? 'Audio On' : 'Audio Off';
      this.toast(this.audioEnabled ? 'PA Pre-emptive Alert Chime enabled.' : 'Alert audio muted.');
    });

    document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-backdrop') this.closeModal();
    });
  }

  async refreshSites() {
    try {
      const sites = await apiRequest('/api/sites');
      this.sites = sites;
      const sel = document.getElementById('site-select');
      if (!sel) return;
      const prev = this.currentSiteId;
      sel.innerHTML = `<option value="">All Sites (${sites.length} Facilities)</option>` +
        sites.map((s) => `<option value="${escHtml(s.id)}">${escHtml(s.name)} · ${escHtml(this.industryShort(s.industry))}</option>`).join('');
      if (prev && sites.some((s) => s.id === prev)) {
        sel.value = prev;
      } else {
        sel.value = '';
      }
    } catch {
      // Ignore transient error
    }
  }

  async refreshProviderPill() {
    try {
      const p = await apiRequest('/api/settings/provider');
      const el = document.getElementById('provider-pill');
      if (el) el.textContent = p.active_provider || 'local';
    } catch {
      // Ignore
    }
  }

  async refreshAlertBadge() {
    try {
      const siteParam = this.currentSiteId ? `&site_id=${encodeURIComponent(this.currentSiteId)}` : '';
      const active = await apiRequest(`/api/alerts?status=ACTIVE${siteParam}`);
      const badge = document.getElementById('nav-alerts-badge');
      if (badge) {
        badge.textContent = String(active.length);
        badge.classList.toggle('hidden', active.length === 0);
      }
    } catch {
      // Ignore
    }
  }

  async navigate(viewName) {
    if (!this.views[viewName]) return;
    if (this.currentView !== viewName && typeof this.views[this.currentView]?.destroy === 'function') {
      this.views[this.currentView].destroy();
    }
    this.currentView = viewName;

    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === viewName);
    });
    const titleEl = document.getElementById('page-title');
    if (titleEl) titleEl.textContent = VIEW_TITLES[viewName] || 'AegisHSE';

    const mainEl = document.getElementById('main-content');
    if (mainEl) {
      await this.views[viewName].render(mainEl);
    }
  }

  handleIncomingAlert(alert) {
    if (this.audioEnabled && (alert.severity === 'PREEMPTIVE' || alert.severity === 'CRITICAL')) {
      this.playAlertChime(alert.severity);
    }
    const kindCls = alert.severity === 'CRITICAL' ? 'critical' : (alert.severity === 'PREEMPTIVE' ? 'preemptive' : '');
    const hasTti = String(alert.title || '').includes('TTI');
    const ttiTxt = (!hasTti && alert.tti_seconds != null) ? ` (TTI ${alert.tti_seconds}s)` : '';
    this.toast(`${alert.severity}: ${alert.title}${ttiTxt}`, kindCls);
  }

  playAlertChime(severity) {
    try {
      if (!this.audioCtx) return;
      const now = this.audioCtx.currentTime;
      const osc = this.audioCtx.createOscillator();
      const gain = this.audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(severity === 'CRITICAL' ? 880 : 660, now);
      osc.frequency.exponentialRampToValueAtTime(severity === 'CRITICAL' ? 1046 : 784, now + 0.16);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(gain);
      gain.connect(this.audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.26);
    } catch {
      // Ignore
    }
  }

  openModal(html) {
    const backdrop = document.getElementById('modal-backdrop');
    const card = document.getElementById('modal-card');
    if (card) card.innerHTML = html;
    backdrop?.classList.remove('hidden');
  }

  closeModal() {
    document.getElementById('modal-backdrop')?.classList.add('hidden');
  }

  toast(message, variant = '') {
    const host = document.getElementById('toast-container');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `toast ${variant}`;
    el.innerHTML = `<span>${escHtml(message)}</span>`;
    host.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4200);
  }
}

const app = new AegisApp();
window.addEventListener('DOMContentLoaded', () => app.init());
