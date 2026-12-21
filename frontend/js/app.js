/** Main AegisHSE Frontend Application Router & Multi-Industry Coordinator */

import { apiRequest, escHtml } from './api.js';
import { AgentDrawer } from './components/agent_drawer.js';
import { CommandPalette } from './components/command_palette.js';
import { openFlagViolationModal } from './components/flag_modal.js';
import { initThemeSync, toggleTwoStateTheme } from './theme.js';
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

let supportsDisplayTransition;
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false;
  }
  const probe = document.createElement('div');
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
  document.body.appendChild(probe);
  getComputedStyle(probe).display;
  probe.style.display = 'none';
  supportsDisplayTransition = getComputedStyle(probe).display === 'block';
  probe.remove();
  return supportsDisplayTransition;
}

function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay());
}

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
    this.modalEl = document.getElementById('app-modal');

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
    }), (el, isPopover) => this.closeTopLayer(el, isPopover));

    this.commandPalette = new CommandPalette(this);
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
    initThemeSync();
    this.bindShellEvents();
    await Promise.all([
      this.loadIndustries(),
      this.loadStandards(),
      this.refreshSites(),
      this.refreshProviderPill(),
      this.refreshAlertBadge(),
      this.refreshCameraCount(),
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
    await this.navigate('live', { skipTransition: true });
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

  setMobileSidebar(open) {
    const sidebar = document.getElementById('sidebar');
    const scrim = document.getElementById('sidebar-scrim');
    const btn = document.getElementById('mobile-menu-btn');
    sidebar?.classList.toggle('open', open);
    scrim?.classList.toggle('hidden', !open);
    btn?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  bindShellEvents() {
    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        this.setMobileSidebar(false);
        this.navigate(view);
      });
    });

    document.getElementById('mobile-menu-btn')?.addEventListener('click', () => {
      const isOpen = document.getElementById('sidebar')?.classList.contains('open');
      this.setMobileSidebar(!isOpen);
    });

    document.getElementById('sidebar-scrim')?.addEventListener('click', () => {
      this.setMobileSidebar(false);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.getElementById('sidebar')?.classList.contains('open')) {
        this.setMobileSidebar(false);
      }
    });

    document.getElementById('site-select')?.addEventListener('change', (e) => {
      this.selectSite(e.target.value);
    });

    document.getElementById('open-cmd-btn')?.addEventListener('click', () => this.commandPalette.open());
    document.getElementById('sidebar-cmd-btn')?.addEventListener('click', () => this.commandPalette.open());

    document.getElementById('theme-toggle-btn')?.addEventListener('click', () => {
      const next = toggleTwoStateTheme();
      this.toast(`Theme set to ${next} mode.`);
    });

    document.getElementById('audio-toggle-btn')?.addEventListener('click', () => {
      this.audioEnabled = !this.audioEnabled;
      if (this.audioEnabled && !this.audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) this.audioCtx = new Ctx();
      }
      if (this.audioEnabled) this.playAlertChime('PREEMPTIVE');
      const btn = document.getElementById('audio-toggle-btn');
      const lbl = document.getElementById('audio-toggle-label');
      if (btn) btn.setAttribute('aria-pressed', this.audioEnabled ? 'true' : 'false');
      if (lbl) lbl.textContent = this.audioEnabled ? 'Audio On' : 'Audio Off';
      this.toast(this.audioEnabled ? 'PA Pre-emptive Alert Chime enabled.' : 'Alert audio muted.');
    });

    if (this.modalEl) {
      this.modalEl.addEventListener('cancel', (e) => {
        e.preventDefault();
        this.closeTopLayer(this.modalEl);
      });
      this.modalEl.addEventListener('close', () => {
        this.modalEl.returnValue = '';
      });
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        let pressedOutside = false;
        const outside = (ev) => {
          const r = this.modalEl.getBoundingClientRect();
          return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
        };
        this.modalEl.addEventListener('pointerdown', (ev) => { pressedOutside = outside(ev); });
        this.modalEl.addEventListener('pointerup', (ev) => {
          if (pressedOutside && outside(ev)) this.closeModal();
        });
      }
    }
  }

  selectSite(siteId) {
    this.currentSiteId = siteId || '';
    const sel = document.getElementById('site-select');
    if (sel) sel.value = this.currentSiteId;
    if (this.currentSiteId) {
      this.currentIndustry = 'all';
    }
    this.views.live.focusCameraId = null;
    this.updateScopeBreadcrumb();
    this.refreshAlertBadge();
    this.refreshCameraCount();
    this.navigate(this.currentView);
  }

  updateScopeBreadcrumb() {
    const crumb = document.getElementById('topbar-scope-crumb');
    if (!crumb) return;
    if (!this.currentSiteId) {
      crumb.textContent = 'All Sites';
      return;
    }
    const found = this.sites.find((s) => s.id === this.currentSiteId);
    crumb.textContent = found ? found.name : this.currentSiteId;
  }

  async refreshSites() {
    try {
      const sites = await apiRequest('/api/sites');
      this.sites = sites;
      const sel = document.getElementById('site-select');
      if (!sel) return;
      const prev = this.currentSiteId;
      sel.innerHTML = `<option value="">All Sites (${sites.length})</option>` +
        sites.map((s) => `<option value="${escHtml(s.id)}">${escHtml(s.name)} · ${escHtml(this.industryShort(s.industry))}</option>`).join('');
      if (prev && sites.some((s) => s.id === prev)) {
        sel.value = prev;
      } else {
        sel.value = '';
        this.currentSiteId = '';
      }
      this.updateScopeBreadcrumb();
    } catch {
      // Ignore transient error
    }
  }

  async refreshCameraCount() {
    try {
      const siteParam = this.currentSiteId ? `?site_id=${encodeURIComponent(this.currentSiteId)}` : '';
      const cams = await apiRequest(`/api/cameras${siteParam}`);
      const el = document.getElementById('nav-cams-count');
      if (el) el.textContent = String(cams.length);
    } catch {
      // Ignore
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

  async navigate(viewName, opts = {}) {
    if (!this.views[viewName]) return;
    if (this.currentView !== viewName && typeof this.views[this.currentView]?.destroy === 'function') {
      this.views[this.currentView].destroy();
    }
    this.currentView = viewName;

    const title = VIEW_TITLES[viewName] || 'AegisHSE';
    document.title = `${title} | AegisHSE`;

    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
      const isActive = btn.getAttribute('data-view') === viewName;
      btn.classList.toggle('active', isActive);
      if (isActive) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });

    const titleEl = document.getElementById('page-title');
    if (titleEl) titleEl.textContent = title;
    this.updateScopeBreadcrumb();

    const mainEl = document.getElementById('main-content');
    if (!mainEl) return;

    const runRender = async () => {
      await this.views[viewName].render(mainEl);
    };

    if (!opts.skipTransition && document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const transition = document.startViewTransition(runRender);
      transition.finished.finally(() => {
        if (titleEl && !document.activeElement?.closest('.sidebar, .topbar')) return;
      });
      await transition.updateCallbackDone;
    } else {
      await runRender();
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

  async closeTopLayer(element, isPopover = false) {
    if (!element) return;
    if (!supportsTopLayerExit()) {
      element.setAttribute('data-closing', '');
      const animations = element.getAnimations({ subtree: true });
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 320)),
        ]);
      }
      if (!element.hasAttribute('data-closing')) return;
      element.removeAttribute('data-closing');
    }
    if (isPopover) {
      if (typeof element.hidePopover === 'function') {
        try { element.hidePopover(); } catch { element.removeAttribute('open'); }
      } else {
        element.removeAttribute('open');
      }
    } else if (element.open) {
      element.close();
    }
  }

  openModal(html) {
    const card = document.getElementById('modal-card');
    if (card) card.innerHTML = html;
    if (this.modalEl && !this.modalEl.open) {
      this.modalEl.removeAttribute('data-closing');
      this.modalEl.showModal();
    }
  }

  closeModal() {
    if (this.modalEl?.open) {
      this.closeTopLayer(this.modalEl);
    }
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
