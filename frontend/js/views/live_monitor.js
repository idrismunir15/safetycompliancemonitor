/** Live Camera Monitor & Multi-Industry Pre-emption Console View */

import { apiRequest, badgeClassFor, escHtml, formatRelativeTime } from '../api.js';
import { renderTelemetryOverlay } from '../components/camera_canvas.js';

const DEFAULT_SCENARIOS = [
  { id: 'normal', label: 'Normal' },
  { id: 'zone_breach', label: 'Zone Breach' },
  { id: 'missing_hardhat', label: 'Missing PPE' },
  { id: 'chemical_spill', label: 'Spill / Containment' },
  { id: 'hotwork_hazard', label: 'Ignition / Spark' },
];

export class LiveMonitorView {
  constructor(app) {
    this.app = app;
    this.focusCameraId = null;
    this.telemetryMap = new Map();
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
      <div class="view-toolbar">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <div class="segmented" role="group" aria-label="Grid layout toggle">
            <button id="btn-grid-mode" class="${!this.focusCameraId ? 'active' : ''}" type="button">Grid View</button>
            <button id="btn-focus-mode" class="${this.focusCameraId ? 'active' : ''}" type="button">Focus View</button>
          </div>
          ${this.focusCameraId ? `
            <select id="focus-camera-select" class="select-compact" aria-label="Select camera to focus">
              ${cameras.map((c) => `<option value="${escHtml(c.id)}" ${c.id === this.focusCameraId ? 'selected' : ''}>${escHtml(c.name)}</option>`).join('')}
            </select>
          ` : `
            <div style="display:flex;gap:5px;flex-wrap:wrap;" role="group" aria-label="Filter cameras by industry">
              ${industryFilters.map((f) => `
                <button class="chip-btn live-ind-btn ${this.app.currentIndustry === f.id && !this.app.currentSiteId ? 'active' : ''}"
                        style="${this.app.currentIndustry === f.id && !this.app.currentSiteId ? 'border-color:var(--ink-primary);background:var(--ink-primary);color:#fff;' : ''}"
                        data-industry="${escHtml(f.id)}" type="button">${escHtml(f.label)}</button>
              `).join('')}
            </div>
          `}
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <button id="btn-webcam-toggle" class="btn btn-secondary btn-sm" type="button">
            ${this.webcamStream ? 'Stop Webcam Feed' : 'Use Live Webcam'}
          </button>
          <button id="btn-add-camera" class="btn btn-primary btn-sm" type="button">+ Add Camera</button>
        </div>
      </div>

      <div class="split-live">
        <div>
          <div id="camera-grid" class="camera-grid ${this.focusCameraId ? 'focus-mode' : ''}">
            ${(this.focusCameraId ? visibleCams : cameras).map((c) => this.renderCameraCardHtml(c)).join('')}
          </div>
          ${cameras.length === 0 ? `
            <div class="card card-body" style="text-align:center;color:var(--ink-muted);">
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
          <div style="padding:10px 14px;border-top:1px solid var(--border-subtle);text-align:right;">
            <button id="btn-view-all-alerts" class="btn btn-ghost btn-sm" type="button">Open Alerts Console →</button>
          </div>
        </section>
      </div>
    `;

    this.bindEvents(cameras);
    this.redrawAllCanvases();
  }

  renderCameraCardHtml(cam) {
    const live = this.telemetryMap.get(cam.id) || cam.live;
    const riskState = live?.risk_state || cam.last_risk_state || 'SAFE';
    const riskScore = live?.risk_score ?? cam.last_risk_score ?? 12;
    const scenario = live?.active_scenario || cam.active_scenario || 'normal';
    const industry = live?.industry || cam.industry || 'general';
    const stdFw = live?.standard_framework || cam.standard_framework || 'osha_ansi';
    const isWebcamActive = this.webcamStream && this.webcamCameraId === cam.id;
    const preEvents = live?.preemptive_events || [];
    const ttiText = preEvents.length && preEvents[0].tti_seconds != null
      ? `TTI ${preEvents[0].tti_seconds}s`
      : '';
    const scenarios = this.scenariosForIndustry(industry);

    return `
      <article class="cam-card" data-cam-id="${escHtml(cam.id)}">
        <div class="cam-viewport" data-focus-cam="${escHtml(cam.id)}">
          ${isWebcamActive
            ? `<video id="webcam-video-${escHtml(cam.id)}" autoplay playsinline muted></video>`
            : `<img src="${escHtml(cam.source_uri)}" alt="${escHtml(cam.name)}" />`
          }
          <canvas id="canvas-${escHtml(cam.id)}"></canvas>
          <div class="cam-hud-top">
            <span class="cam-hud-pill">
              <span class="live-dot" style="background:${cam.status === 'ONLINE' ? '#22c55e' : '#ef4444'}"></span>
              <span>${escHtml(cam.id.toUpperCase())} · ${escHtml(this.app.industryShort(industry))}</span>
            </span>
            <span class="cam-hud-pill" id="hud-time-${escHtml(cam.id)}">${ttiText || 'LIVE 2Hz'}</span>
          </div>
        </div>
        <div class="cam-footer">
          <div class="cam-meta-row">
            <div>
              <div class="cam-name">${escHtml(cam.name)}</div>
              <div class="cam-zone">${escHtml(cam.zone_name)} · <span class="mono-tag" style="font-size:10px;padding:1px 5px;">${escHtml(this.app.standardShort(stdFw))}</span></div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <button class="btn btn-secondary btn-sm flag-cam-btn"
                      data-cam-id="${escHtml(cam.id)}"
                      data-site-id="${escHtml(cam.site_id)}"
                      data-zone="${escHtml(cam.zone_name)}"
                      data-framework="${escHtml(stdFw)}"
                      style="padding:3px 8px;font-size:11px;"
                      type="button"
                      title="Flag PPE or safety violation under ${escHtml(this.app.standardShort(stdFw))}">Flag</button>
              <span id="badge-${escHtml(cam.id)}" class="badge ${badgeClassFor(riskState)}">${escHtml(riskState)} · ${Math.round(riskScore)}</span>
            </div>
          </div>
          <div class="scenario-bar" aria-label="Live Scenario Simulator">
            <span style="font-size:11px;color:var(--ink-muted);margin-right:2px;">Simulate:</span>
            ${scenarios.map((sc) => `
              <button class="scenario-pill ${scenario === sc.id ? 'active' : ''}"
                      data-cam="${escHtml(cam.id)}"
                      data-scenario="${escHtml(sc.id)}"
                      type="button">${escHtml(sc.label)}</button>
            `).join('')}
          </div>
        </div>
      </article>
    `;
  }

  renderAlertRailHtml(alerts) {
    if (!alerts.length) {
      return '<div style="padding:20px;text-align:center;color:var(--ink-muted);font-size:13px;">No alerts recorded.</div>';
    }
    return alerts.map((a) => `
      <div class="alert-stream-item">
        <div class="alert-stream-head">
          <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
            <span class="badge ${badgeClassFor(a.severity)}">${escHtml(a.severity)}${a.tti_seconds != null ? ` · TTI ${a.tti_seconds}s` : ''}</span>
            ${a.alert_kind === 'MANUAL_FLAG' ? '<span class="mono-tag" style="font-size:10px;padding:1px 5px;">MANUAL</span>' : ''}
          </div>
          <span style="font-size:11px;color:var(--ink-muted);">${formatRelativeTime(a.created_at)}</span>
        </div>
        <div class="alert-stream-title">${escHtml(a.title)}</div>
        <div class="alert-stream-meta">
          <span>${escHtml(a.zone_name)} · <span class="mono-tag" style="font-size:10px;padding:1px 5px;">${escHtml(a.regulatory_ref)}</span></span>
          ${a.status === 'ACTIVE'
            ? `<button class="btn btn-secondary btn-sm ack-inline-btn" style="padding:2px 8px;font-size:11px;" data-ack-id="${escHtml(a.id)}" type="button">Acknowledge</button>`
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
    this.container.querySelectorAll('.live-ind-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.app.currentSiteId = '';
        const sel = document.getElementById('site-select');
        if (sel) sel.value = '';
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

    this.container.querySelectorAll('.cam-viewport').forEach((el) => {
      el.addEventListener('click', () => {
        const cid = el.getAttribute('data-focus-cam');
        if (cid && this.focusCameraId !== cid) {
          this.focusCameraId = cid;
          this.loadAndDraw();
        }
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

  async refreshAlertRail() {
    const rail = document.getElementById('live-alert-rail');
    if (!rail) return;
    const siteParam = this.app.currentSiteId ? `?site_id=${encodeURIComponent(this.app.currentSiteId)}&limit=12` : '?limit=12';
    const alerts = await apiRequest(`/api/alerts${siteParam}`);
    const activeCnt = alerts.filter((a) => a.status === 'ACTIVE').length;
    const badge = document.getElementById('live-active-count');
    if (badge) {
      badge.textContent = `${activeCnt} Active`;
      badge.className = `badge ${activeCnt ? 'badge-preemptive' : 'badge-safe'}`;
    }
    rail.innerHTML = this.renderAlertRailHtml(alerts.slice(0, 8));
    this.bindAlertRailActions();
  }

  onWSMessage(msg) {
    if (msg.type === 'telemetry' && Array.isArray(msg.cameras)) {
      for (const pkt of msg.cameras) {
        this.telemetryMap.set(pkt.camera_id, pkt);
        this.updateCameraTelemetryDOM(pkt);
      }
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
    if (hud) {
      const pre = pkt.preemptive_events || [];
      hud.textContent = pre.length && pre[0].tti_seconds != null
        ? `TTI ${pre[0].tti_seconds}s`
        : 'LIVE 2Hz';
    }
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
        <h3 class="card-title">Add Live Camera Feed</h3>
        <button id="modal-close-btn" class="btn-icon" type="button">✕</button>
      </div>
      <form id="add-camera-form" class="card-body" style="display:flex;flex-direction:column;gap:14px;">
        <div class="form-grid">
          <div class="field">
            <label for="new-cam-site">Facility / Site</label>
            <select id="new-cam-site" class="select">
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
            <option value="/media/samples/oil_gas_refinery.jpg">Oil & Gas · Process Manifold</option>
            <option value="/media/samples/healthcare_clinical.jpg">Healthcare · Clinical Anteroom</option>
            <option value="/media/samples/environmental_facility.jpg">Environment · Spill Containment Yard</option>
            <option value="/media/samples/warehouse_aisle.jpg">Logistics · Forklift Aisle</option>
            <option value="/media/samples/welding_bay.jpg">Fabrication · Hot-Work Bay</option>
            <option value="/media/samples/loading_dock.jpg">Loading Dock & Gate</option>
          </select>
          <input id="new-cam-scene" class="input" value="/media/samples/crane_yard.jpg" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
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
