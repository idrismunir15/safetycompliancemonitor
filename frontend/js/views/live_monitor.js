/** Live Camera Monitor & Multi-Industry Pre-emption Console View (Verkada / Samsara Ops pattern) */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime } from '../api.js';
import { renderTelemetryOverlay } from '../components/camera_canvas.js';

const DEFAULT_SCENARIOS = [
  { id: 'normal', label: 'Normal' },
  { id: 'zone_breach', label: 'Zone Breach' },
  { id: 'missing_hardhat', label: 'Missing PPE' },
  { id: 'chemical_spill', label: 'Spill / Containment' },
  { id: 'hotwork_hazard', label: 'Ignition / Spark' },
];

const ICON_FLAG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
const ICON_EXPAND = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';

function severityRailClass(sev) {
  const s = String(sev || '').toUpperCase();
  if (s === 'CRITICAL' || s === 'HIGH') return 'sev-critical';
  if (s === 'PREEMPTIVE' || s === 'WATCH') return 'sev-preemptive';
  if (s === 'SAFE' || s === 'RESOLVED') return 'sev-safe';
  return '';
}

export class LiveMonitorView {
  constructor(app) {
    this.app = app;
    this.focusCameraId = null;
    this.telemetryMap = new Map();
    this.lastCameras = [];
    this.lastAlerts = [];
    this.webcamStream = null;
    this.webcamTimer = null;
    this.webcamCameraId = null;
    this.container = null;
  }

  scenariosForIndustry(industry) {
    const prof = (this.app.industries || []).find((i) => i.id === industry);
    return (prof && Array.isArray(prof.scenarios) && prof.scenarios.length) ? prof.scenarios : DEFAULT_SCENARIOS;
  }

  async render(container) {
    this.container = container;
    await this.loadAndDraw();
  }

  computeOpsMetrics(cameras, alerts) {
    const online = cameras.filter((c) => c.status === 'ONLINE').length;
    let elevated = 0;
    let critical = 0;
    let ttiWatches = 0;

    for (const c of cameras) {
      const live = this.telemetryMap.get(c.id) || c.live;
      const state = String(live?.risk_state || c.last_risk_state || 'SAFE').toUpperCase();
      if (state === 'CRITICAL' || state === 'HIGH') critical += 1;
      else if (state === 'PREEMPTIVE' || state === 'WATCH') elevated += 1;
      if ((live?.preemptive_events || []).length) ttiWatches += live.preemptive_events.length;
    }
    const openAlerts = alerts.filter((a) => a.status === 'ACTIVE').length;
    return { total: cameras.length, online, elevated, critical, ttiWatches, openAlerts };
  }

  renderOpsStripHtml(cameras, alerts) {
    const m = this.computeOpsMetrics(cameras, alerts);
    const postureLabel = m.critical > 0
      ? `${m.critical} Critical`
      : m.elevated > 0
        ? `${m.elevated} Elevated`
        : 'All Clear';
    const postureBadge = m.critical > 0 ? 'badge-critical' : m.elevated > 0 ? 'badge-preemptive' : 'badge-safe';

    return `
      <div class="ops-stat">
        <div class="ops-stat-label">Online Cameras</div>
        <div class="ops-stat-value">${m.online} / ${m.total}</div>
        <div class="ops-stat-sub">Live 2 Hz optical telemetry</div>
      </div>
      <div class="ops-stat">
        <div class="ops-stat-label">Fleet Posture</div>
        <div class="ops-stat-value"><span class="badge ${postureBadge}">${escHtml(postureLabel)}</span></div>
        <div class="ops-stat-sub">${m.critical + m.elevated} feed(s) requiring review</div>
      </div>
      <div class="ops-stat">
        <div class="ops-stat-label">TTI Watches</div>
        <div class="ops-stat-value">${m.ttiWatches}</div>
        <div class="ops-stat-sub">Pre-emptive trajectory alerts</div>
      </div>
      <div class="ops-stat">
        <div class="ops-stat-label">Open Alerts</div>
        <div class="ops-stat-value">${m.openAlerts}</div>
        <div class="ops-stat-sub">Active in triage queue</div>
      </div>
    `;
  }

  async loadAndDraw() {
    if (!this.container) return;
    const camParams = [];
    if (this.app.currentSiteId) camParams.push(`site_id=${encodeURIComponent(this.app.currentSiteId)}`);
    if (!this.app.currentSiteId && this.app.currentIndustry && this.app.currentIndustry !== 'all') {
      camParams.push(`industry=${encodeURIComponent(this.app.currentIndustry)}`);
    }
    const camQuery = camParams.length ? `?${camParams.join('&')}` : '';
    const siteParam = this.app.currentSiteId ? `?site_id=${encodeURIComponent(this.app.currentSiteId)}` : '';

    const [cameras, alerts] = await Promise.all([
      apiRequest(`/api/cameras${camQuery}`),
      apiRequest(`/api/alerts${siteParam ? siteParam + '&' : '?'}limit=12`),
    ]);

    this.lastCameras = cameras;
    this.lastAlerts = alerts;
    for (const c of cameras) {
      if (c.live) this.telemetryMap.set(c.id, c.live);
    }

    const visibleCams = this.focusCameraId
      ? cameras.filter((c) => c.id === this.focusCameraId)
      : cameras;
    if (this.focusCameraId && !visibleCams.length) {
      this.focusCameraId = null;
    }

    const activeAlerts = alerts.filter((a) => a.status === 'ACTIVE');
    const industryFilters = [
      { id: 'all', label: 'All Sectors' },
      ...(this.app.industries || []).filter((i) => i.id !== 'general').map((i) => ({ id: i.id, label: this.app.industryShort(i.id) })),
    ];

    this.container.innerHTML = `
      <section id="ops-summary-strip" class="ops-strip" aria-label="Live operations summary">
        ${this.renderOpsStripHtml(cameras, alerts)}
      </section>

      <div class="view-toolbar">
        <div class="toolbar-group">
          <div class="segmented" role="group" aria-label="Grid layout toggle">
            <button id="btn-grid-mode" class="${!this.focusCameraId ? 'active' : ''}" type="button">Grid View</button>
            <button id="btn-focus-mode" class="${this.focusCameraId ? 'active' : ''}" type="button">Focus View</button>
          </div>
          ${this.focusCameraId ? `
            <select id="focus-camera-select" class="select-compact" aria-label="Select camera to focus">
              ${cameras.map((c) => `<option value="${escHtml(c.id)}" ${c.id === this.focusCameraId ? 'selected' : ''}>${escHtml(c.name)}</option>`).join('')}
            </select>
            <button id="btn-back-grid" class="btn btn-ghost btn-sm" type="button">← All Feeds</button>
          ` : `
            <div class="chip-group" role="group" aria-label="Filter cameras by industry">
              ${industryFilters.map((f) => `
                <button class="chip-btn live-ind-btn ${this.app.currentIndustry === f.id && !this.app.currentSiteId ? 'active' : ''}"
                        data-industry="${escHtml(f.id)}" type="button">${escHtml(f.label)}</button>
              `).join('')}
            </div>
          `}
        </div>
        <div class="toolbar-group">
          <button id="btn-webcam-toggle" class="btn btn-secondary btn-sm" type="button">
            ${this.webcamStream ? 'Stop Webcam Feed' : 'Use Live Webcam'}
          </button>
          <button id="btn-add-camera" class="btn btn-primary btn-sm" type="button">+ Add Camera</button>
        </div>
      </div>

      <div class="split-live">
        <div>
          <div id="camera-grid" class="camera-grid ${this.focusCameraId ? 'focus-mode' : ''}">
            ${(this.focusCameraId ? visibleCams : cameras).map((c) => this.renderCameraCardHtml(c, Boolean(this.focusCameraId))).join('')}
          </div>

          ${this.focusCameraId && cameras.length > 1 ? `
            <div class="cam-filmstrip" aria-label="Switch focused camera">
              ${cameras.map((c) => {
                const live = this.telemetryMap.get(c.id) || c.live;
                const state = live?.risk_state || c.last_risk_state || 'SAFE';
                return `
                  <button class="filmstrip-item ${c.id === this.focusCameraId ? 'active' : ''}" data-film-cam="${escHtml(c.id)}" type="button">
                    <img src="${escHtml(c.source_uri)}" alt="${escHtml(c.name)}" />
                    <div class="filmstrip-meta">
                      <span class="filmstrip-name">${escHtml(c.id.toUpperCase())}</span>
                      <span class="badge ${badgeClassFor(state)}" style="font-size:9px;padding:1px 4px;">${escHtml(state)}</span>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          ` : ''}

          ${cameras.length === 0 ? `
            <div class="card card-body rail-empty">
              No cameras configured for this filter yet. Click <strong>+ Add Camera</strong> to register a feed.
            </div>
          ` : ''}
        </div>

        <section class="card" aria-label="Live Pre-emption & Alert Stream">
          <div class="card-header">
            <h2 class="card-title">Live Alert Stream</h2>
            <span class="badge ${activeAlerts.length ? 'badge-preemptive' : 'badge-safe'}" id="live-active-count">${activeAlerts.length} Active</span>
          </div>
          <div id="live-alert-rail">
            ${this.renderAlertRailHtml(alerts.slice(0, 8))}
          </div>
          <div class="card-footer">
            <span class="card-sub">Auto-synced via WebSocket</span>
            <button id="btn-view-all-alerts" class="btn btn-ghost btn-xs" type="button">Open Console →</button>
          </div>
        </section>
      </div>
    `;

    this.bindEvents(cameras);
    this.redrawAllCanvases();
  }

  renderCameraCardHtml(cam, isFocus = false) {
    const live = this.telemetryMap.get(cam.id) || cam.live;
    const riskState = live?.risk_state || cam.last_risk_state || 'SAFE';
    const riskScore = live?.risk_score ?? cam.last_risk_score ?? 12;
    const scenario = live?.active_scenario || cam.active_scenario || 'normal';
    const industry = live?.industry || cam.industry || 'general';
    const stdFw = live?.standard_framework || cam.standard_framework || 'osha_ansi';
    const isWebcamActive = this.webcamStream && this.webcamCameraId === cam.id;
    const preEvents = live?.preemptive_events || [];
    const hasTti = preEvents.length && preEvents[0].tti_seconds != null;
    const ttiText = hasTti ? `TTI ${preEvents[0].tti_seconds}s` : '';
    const scenarios = this.scenariosForIndustry(industry);
    const detCount = (live?.detections || []).length;
    const violCount = (live?.violations || []).length;

    return `
      <article class="cam-card" data-cam-id="${escHtml(cam.id)}">
        <div class="cam-viewport" data-focus-cam="${escHtml(cam.id)}" role="button" tabindex="0" aria-label="Focus ${escHtml(cam.name)}">
          ${isWebcamActive
            ? `<video id="webcam-video-${escHtml(cam.id)}" autoplay playsinline muted></video>`
            : `<img src="${escHtml(cam.source_uri)}" alt="${escHtml(cam.name)}" />`
          }
          <canvas id="canvas-${escHtml(cam.id)}"></canvas>
          <div class="cam-hud-top">
            <span class="cam-hud-pill">
              <span class="live-dot ${cam.status === 'ONLINE' ? '' : 'is-offline'}" aria-hidden="true"></span>
              <span>${escHtml(cam.id.toUpperCase())} · ${escHtml(this.app.industryShort(industry))}</span>
            </span>
            <span class="cam-hud-pill ${hasTti ? 'is-preemptive' : ''}" id="hud-time-${escHtml(cam.id)}">${ttiText || 'LIVE 2Hz'}</span>
          </div>
          ${!isFocus ? `
            <div class="cam-hud-bottom">
              <span>${escHtml(cam.zone_name)}</span>
              <span class="cam-expand-hint">${ICON_EXPAND} Focus</span>
            </div>
          ` : ''}
        </div>
        <div class="cam-footer">
          <div class="cam-meta-row">
            <div>
              <div class="cam-name">${escHtml(cam.name)}</div>
              <div class="cam-zone">
                <span>${escHtml(cam.zone_name)}</span>
                <span class="mono-tag mono-tag-sm">${escHtml(this.app.standardShort(stdFw))}</span>
              </div>
            </div>
            <div class="cam-actions">
              <button class="btn btn-secondary btn-xs flag-cam-btn"
                      data-cam-id="${escHtml(cam.id)}"
                      data-site-id="${escHtml(cam.site_id)}"
                      data-zone="${escHtml(cam.zone_name)}"
                      data-framework="${escHtml(stdFw)}"
                      type="button"
                      title="Flag PPE or safety violation under ${escHtml(this.app.standardShort(stdFw))}">
                ${ICON_FLAG}<span>Flag</span>
              </button>
              <span id="badge-${escHtml(cam.id)}" class="badge ${badgeClassFor(riskState)}">${escHtml(riskState)} · ${Math.round(riskScore)}</span>
            </div>
          </div>
          <div class="scenario-bar" aria-label="Live Scenario Simulator">
            <span class="scenario-label">Simulate:</span>
            ${scenarios.map((sc) => `
              <button class="scenario-pill ${scenario === sc.id ? 'active' : ''}"
                      data-cam="${escHtml(cam.id)}"
                      data-scenario="${escHtml(sc.id)}"
                      type="button">${escHtml(sc.label)}</button>
            `).join('')}
          </div>
        </div>
        ${isFocus ? `
          <div class="focus-telemetry-bar" id="focus-bar-${escHtml(cam.id)}">
            <div>
              <div class="focus-metric-label">Detections</div>
              <div class="focus-metric-value" id="focus-det-${escHtml(cam.id)}">${detCount}</div>
            </div>
            <div>
              <div class="focus-metric-label">Violations</div>
              <div class="focus-metric-value" id="focus-viol-${escHtml(cam.id)}">${violCount}</div>
            </div>
            <div>
              <div class="focus-metric-label">TTI Countdown</div>
              <div class="focus-metric-value" id="focus-tti-${escHtml(cam.id)}">${hasTti ? `${preEvents[0].tti_seconds}s` : 'Clear'}</div>
            </div>
            <div>
              <div class="focus-metric-label">Framework</div>
              <div class="focus-metric-value">${escHtml(this.app.standardShort(stdFw))}</div>
            </div>
          </div>
        ` : ''}
      </article>
    `;
  }

  renderAlertRailHtml(alerts) {
    if (!alerts.length) {
      return '<div class="rail-empty">No alerts recorded. All monitored feeds clear.</div>';
    }
    return alerts.map((a) => `
      <div class="alert-stream-item ${severityRailClass(a.severity)}">
        <div class="alert-stream-head">
          <div class="toolbar-group" style="gap:4px;">
            <span class="badge ${badgeClassFor(a.severity)}">${escHtml(a.severity)}${a.tti_seconds != null ? ` · TTI ${a.tti_seconds}s` : ''}</span>
            ${a.alert_kind === 'MANUAL_FLAG' ? '<span class="mono-tag mono-tag-sm">MANUAL</span>' : ''}
          </div>
          <span class="alert-stream-time">${formatRelativeTime(a.created_at)}</span>
        </div>
        <div class="alert-stream-title">${escHtml(a.title)}</div>
        <div class="alert-stream-meta">
          <span>${escHtml(a.zone_name)} · <span class="mono-tag mono-tag-sm">${escHtml(a.regulatory_ref)}</span></span>
          ${a.status === 'ACTIVE'
            ? `<button class="btn btn-secondary btn-xs ack-inline-btn" data-ack-id="${escHtml(a.id)}" type="button">Ack</button>`
            : `<span class="badge ${badgeClassFor(a.status)}">${escHtml(a.status)}</span>`
          }
        </div>
      </div>
    `).join('');
  }

  bindEvents(cameras) {
    document.getElementById('btn-grid-mode')?.addEventListener('click', () => {
      this.focusCameraId = null;
      this.loadAndDraw();
    });
    document.getElementById('btn-back-grid')?.addEventListener('click', () => {
      this.focusCameraId = null;
      this.loadAndDraw();
    });
    document.getElementById('btn-focus-mode')?.addEventListener('click', () => {
      if (!this.focusCameraId && cameras.length) {
        this.focusCameraId = cameras[0].id;
      }
      this.loadAndDraw();
    });
    document.getElementById('focus-camera-select')?.addEventListener('change', (e) => {
      this.focusCameraId = e.target.value;
      this.loadAndDraw();
    });
    this.container.querySelectorAll('.filmstrip-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.focusCameraId = btn.getAttribute('data-film-cam');
        this.loadAndDraw();
      });
    });
    this.container.querySelectorAll('.live-ind-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.app.currentSiteId = '';
        const sel = document.getElementById('site-select');
        if (sel) sel.value = '';
        this.app.updateScopeBreadcrumb();
        this.app.currentIndustry = btn.getAttribute('data-industry') || 'all';
        this.loadAndDraw();
      });
    });

    document.getElementById('btn-view-all-alerts')?.addEventListener('click', () => {
      this.app.navigate('alerts');
    });
    document.getElementById('btn-add-camera')?.addEventListener('click', () => {
      this.openAddCameraModal();
    });
    document.getElementById('btn-webcam-toggle')?.addEventListener('click', () => {
      this.toggleWebcam(cameras);
    });

    this.container.querySelectorAll('.flag-cam-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cid = btn.getAttribute('data-cam-id');
        this.app.openFlagModal({
          site_id: btn.getAttribute('data-site-id') || this.app.currentSiteId || 'site-alpha',
          camera_id: cid,
          zone_name: btn.getAttribute('data-zone') || 'Monitored Zone',
          standard_framework: btn.getAttribute('data-framework') || 'osha_ansi',
          snapshot_url: `/api/cameras/${cid}/snapshot`,
        }, async () => {
          await this.refreshAlertRail();
        });
      });
    });

    const enterFocus = (cid) => {
      if (cid && this.focusCameraId !== cid) {
        this.focusCameraId = cid;
        this.loadAndDraw();
      }
    };

    this.container.querySelectorAll('.cam-viewport').forEach((el) => {
      el.addEventListener('click', () => enterFocus(el.getAttribute('data-focus-cam')));
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') enterFocus(el.getAttribute('data-focus-cam'));
        if (e.key === ' ') e.preventDefault();
      });
      el.addEventListener('keyup', (e) => {
        if (e.key === ' ') enterFocus(el.getAttribute('data-focus-cam'));
      });
    });

    this.container.querySelectorAll('.scenario-pill').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const cid = btn.getAttribute('data-cam');
        const scenario = btn.getAttribute('data-scenario');
        btn.disabled = true;
        try {
          const pkt = await apiRequest(`/api/cameras/${encodeURIComponent(cid)}/scenario`, {
            method: 'POST',
            body: { scenario },
          });
          this.telemetryMap.set(cid, pkt);
          const card = btn.closest('.cam-card');
          card?.querySelectorAll('.scenario-pill').forEach((b) => {
            b.classList.toggle('active', b.getAttribute('data-scenario') === scenario);
          });
          this.updateCameraTelemetryDOM(pkt);
          this.updateOpsStrip();
          this.app.toast(`Scenario "${scenario.replaceAll('_', ' ')}" active on ${cid.toUpperCase()}`);
        } catch (err) {
          this.app.toast(`Failed to set scenario: ${err.message}`);
        } finally {
          btn.disabled = false;
        }
      });
    });

    this.bindAlertRailActions();

    if (this.webcamStream && this.webcamCameraId) {
      const videoEl = document.getElementById(`webcam-video-${this.webcamCameraId}`);
      if (videoEl) {
        videoEl.srcObject = this.webcamStream;
      }
    }
  }

  bindAlertRailActions() {
    this.container?.querySelectorAll('.ack-inline-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-ack-id');
        try {
          await apiRequest(`/api/alerts/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: { status: 'ACKNOWLEDGED', acknowledged_by: 'Shift Operator' },
          });
          await this.refreshAlertRail();
          this.app.refreshAlertBadge();
        } catch (err) {
          this.app.toast(`Acknowledge failed: ${err.message}`);
        }
      });
    });
  }

  updateOpsStrip() {
    const strip = document.getElementById('ops-summary-strip');
    if (strip && this.lastCameras.length) {
      strip.innerHTML = this.renderOpsStripHtml(this.lastCameras, this.lastAlerts);
    }
  }

  async refreshAlertRail() {
    const rail = document.getElementById('live-alert-rail');
    if (!rail) return;
    const siteParam = this.app.currentSiteId ? `?site_id=${encodeURIComponent(this.app.currentSiteId)}&limit=12` : '?limit=12';
    const alerts = await apiRequest(`/api/alerts${siteParam}`);
    this.lastAlerts = alerts;
    const activeCnt = alerts.filter((a) => a.status === 'ACTIVE').length;
    const badge = document.getElementById('live-active-count');
    if (badge) {
      badge.textContent = `${activeCnt} Active`;
      badge.className = `badge ${activeCnt ? 'badge-preemptive' : 'badge-safe'}`;
    }
    rail.innerHTML = this.renderAlertRailHtml(alerts.slice(0, 8));
    this.bindAlertRailActions();
    this.updateOpsStrip();
  }

  onWSMessage(msg) {
    if (msg.type === 'telemetry' && Array.isArray(msg.cameras)) {
      for (const pkt of msg.cameras) {
        this.telemetryMap.set(pkt.camera_id, pkt);
        this.updateCameraTelemetryDOM(pkt);
      }
      this.updateOpsStrip();
    } else if (msg.type === 'alert_created' || msg.type === 'alert_updated') {
      this.refreshAlertRail();
    }
  }

  updateCameraTelemetryDOM(pkt) {
    if (!this.container) return;
    const canvas = document.getElementById(`canvas-${pkt.camera_id}`);
    if (canvas) renderTelemetryOverlay(canvas, pkt);

    const badge = document.getElementById(`badge-${pkt.camera_id}`);
    if (badge) {
      badge.className = `badge ${badgeClassFor(pkt.risk_state)}`;
      badge.textContent = `${pkt.risk_state} · ${Math.round(pkt.risk_score)}`;
    }
    const hud = document.getElementById(`hud-time-${pkt.camera_id}`);
    const pre = pkt.preemptive_events || [];
    const hasTti = pre.length && pre[0].tti_seconds != null;
    if (hud) {
      hud.textContent = hasTti ? `TTI ${pre[0].tti_seconds}s` : 'LIVE 2Hz';
      hud.classList.toggle('is-preemptive', Boolean(hasTti));
    }
    const fDet = document.getElementById(`focus-det-${pkt.camera_id}`);
    if (fDet) fDet.textContent = String((pkt.detections || []).length);
    const fViol = document.getElementById(`focus-viol-${pkt.camera_id}`);
    if (fViol) fViol.textContent = String((pkt.violations || []).length);
    const fTti = document.getElementById(`focus-tti-${pkt.camera_id}`);
    if (fTti) fTti.textContent = hasTti ? `${pre[0].tti_seconds}s` : 'Clear';
  }

  redrawAllCanvases() {
    for (const pkt of this.telemetryMap.values()) {
      this.updateCameraTelemetryDOM(pkt);
    }
  }

  async toggleWebcam(cameras) {
    if (this.webcamStream) {
      this.stopWebcam();
      await this.loadAndDraw();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.app.toast('Browser webcam API is unavailable in this context.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: false });
      let targetCam = cameras.find((c) => c.source_type === 'webcam');
      if (!targetCam) {
        targetCam = await apiRequest('/api/cameras', {
          method: 'POST',
          body: {
            site_id: this.app.currentSiteId || (this.app.sites[0]?.id || 'site-alpha'),
            name: 'Live Operator Webcam',
            zone_name: 'Local Inspection Desk',
            source_type: 'webcam',
            source_uri: 'browser-webcam',
          },
        });
      }
      this.webcamStream = stream;
      this.webcamCameraId = targetCam.id;
      this.focusCameraId = targetCam.id;
      await this.loadAndDraw();

      const captureCanvas = document.createElement('canvas');
      captureCanvas.width = 640;
      captureCanvas.height = 360;
      const cctx = captureCanvas.getContext('2d');

      this.webcamTimer = setInterval(async () => {
        const videoEl = document.getElementById(`webcam-video-${this.webcamCameraId}`);
        if (!videoEl || videoEl.readyState < 2) return;
        cctx.drawImage(videoEl, 0, 0, 640, 360);
        captureCanvas.toBlob(async (blob) => {
          if (!blob) return;
          const fd = new FormData();
          fd.append('file', blob, 'webcam_frame.jpg');
          try {
            const pkt = await apiRequest(`/api/cameras/${encodeURIComponent(this.webcamCameraId)}/frame`, {
              method: 'POST',
              body: fd,
            });
            this.telemetryMap.set(pkt.camera_id, pkt);
            this.updateCameraTelemetryDOM(pkt);
          } catch {
            // Ignore transient frame failure
          }
        }, 'image/jpeg', 0.8);
      }, 1200);

      this.app.toast('Live webcam inspection active — frames analyzed every 1.2s.');
    } catch (err) {
      this.app.toast(`Webcam unavailable: ${err.message}`);
    }
  }

  stopWebcam() {
    clearInterval(this.webcamTimer);
    this.webcamTimer = null;
    if (this.webcamStream) {
      this.webcamStream.getTracks().forEach((t) => t.stop());
      this.webcamStream = null;
    }
    this.webcamCameraId = null;
  }

  openAddCameraModal() {
    const sites = this.app.sites || [];
    const html = `
      <div class="card-header">
        <div>
          <h1 id="modal-title" class="card-title">Add Live Camera Feed</h1>
          <div class="card-sub">Register a simulated sector scene, RTSP stream, or HTTP/MJPEG source</div>
        </div>
        <button id="modal-close-btn" class="btn-icon" type="button" aria-label="Close modal">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
        </button>
      </div>
      <form id="add-camera-form" class="card-body" style="display:flex;flex-direction:column;gap:14px;">
        <div class="form-grid">
          <div class="field">
            <label for="new-cam-site">Facility / Site</label>
            <select id="new-cam-site" class="select" autofocus>
              ${sites.map((s) => `<option value="${escHtml(s.id)}" ${s.id === this.app.currentSiteId ? 'selected' : ''}>${escHtml(s.name)} (${escHtml(this.app.industryShort(s.industry))})</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label for="new-cam-type">Source Type</label>
            <select id="new-cam-type" class="select">
              <option value="simulated">Simulated Sector Scene</option>
              <option value="rtsp">RTSP Stream URL</option>
              <option value="http">HTTP/MJPEG Stream URL</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label for="new-cam-name">Camera Name</label>
          <input id="new-cam-name" class="input" required placeholder="e.g., CAM-08 · Offshore Flare Deck" />
        </div>
        <div class="field">
          <label for="new-cam-zone">Zone / Bay Name</label>
          <input id="new-cam-zone" class="input" required placeholder="e.g., Manifold Containment Deck" />
        </div>
        <div class="field">
          <label for="new-cam-preset">Scene Preset or Custom URI</label>
          <select id="new-cam-preset" class="select" style="margin-bottom:6px;">
            <option value="/media/samples/crane_yard.jpg">Construction · Crane Yard</option>
            <option value="/media/samples/oil_gas_refinery.jpg">Oil &amp; Gas · Process Manifold</option>
            <option value="/media/samples/healthcare_clinical.jpg">Healthcare · Clinical Anteroom</option>
            <option value="/media/samples/environmental_facility.jpg">Environment · Spill Containment Yard</option>
            <option value="/media/samples/warehouse_aisle.jpg">Logistics · Forklift Aisle</option>
            <option value="/media/samples/welding_bay.jpg">Fabrication · Hot-Work Bay</option>
            <option value="/media/samples/loading_dock.jpg">Loading Dock &amp; Gate</option>
          </select>
          <input id="new-cam-scene" class="input" value="/media/samples/crane_yard.jpg" />
        </div>
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn btn-secondary" type="button">Cancel</button>
          <button class="btn btn-primary" type="submit">Register Camera</button>
        </div>
      </form>
    `;
    this.app.openModal(html);
    document.getElementById('new-cam-preset')?.addEventListener('change', (e) => {
      document.getElementById('new-cam-scene').value = e.target.value;
    });
    document.getElementById('modal-close-btn')?.addEventListener('click', () => this.app.closeModal());
    document.getElementById('modal-cancel-btn')?.addEventListener('click', () => this.app.closeModal());
    document.getElementById('add-camera-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await apiRequest('/api/cameras', {
          method: 'POST',
          body: {
            site_id: document.getElementById('new-cam-site').value,
            name: document.getElementById('new-cam-name').value.trim(),
            zone_name: document.getElementById('new-cam-zone').value.trim(),
            source_type: document.getElementById('new-cam-type').value,
            source_uri: document.getElementById('new-cam-scene').value.trim(),
          },
        });
        this.app.closeModal();
        this.app.refreshCameraCount();
        this.app.toast('Camera registered successfully.');
        await this.loadAndDraw();
      } catch (err) {
        this.app.toast(`Failed to add camera: ${err.message}`);
      }
    });
  }

  destroy() {
    this.stopWebcam();
  }
}
