/** Linear-style ⌘K Command Palette & G-chord Navigation */

import { escHtml } from '../api.js';
import { getRenderedTheme, toggleTwoStateTheme } from '../theme.js';

const VIEW_SHORTCUTS = {
  l: 'live',
  i: 'inspect',
  a: 'alerts',
  r: 'reports',
  s: 'settings',
};

const ICON_NAV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>';
const ICON_ACT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
const ICON_SITE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/></svg>';

export class CommandPalette {
  constructor(app) {
    this.app = app;
    this.dialog = document.getElementById('cmd-palette');
    this.input = document.getElementById('cmd-input');
    this.listEl = document.getElementById('cmd-list');
    this.items = [];
    this.filtered = [];
    this.activeIdx = 0;
    this.gChordAt = 0;

    if (!this.dialog) return;

    this.input?.addEventListener('input', () => {
      this.activeIdx = 0;
      this.renderList(this.input.value);
    });

    this.input?.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.filtered.length) {
          this.activeIdx = (this.activeIdx + 1) % this.filtered.length;
          this.syncSelection();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.filtered.length) {
          this.activeIdx = (this.activeIdx - 1 + this.filtered.length) % this.filtered.length;
          this.syncSelection();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = this.filtered[this.activeIdx];
        if (chosen) this.execute(chosen);
      }
    });

    this.dialog.addEventListener('cancel', (e) => {
      if (typeof this.app.closeTopLayer === 'function') {
        e.preventDefault();
        this.app.closeTopLayer(this.dialog);
      }
    });

    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const outside = (ev) => {
        const r = this.dialog.getBoundingClientRect();
        return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
      };
      this.dialog.addEventListener('pointerdown', (ev) => { pressedOutside = outside(ev); });
      this.dialog.addEventListener('pointerup', (ev) => {
        if (pressedOutside && outside(ev)) this.close();
      });
    }

    document.addEventListener('keydown', (e) => this.handleGlobalKeydown(e));
  }

  buildItems() {
    const items = [
      { id: 'nav-live', group: 'Navigate', label: 'Live Monitor', sub: 'G L', icon: ICON_NAV, action: () => this.app.navigate('live') },
      { id: 'nav-inspect', group: 'Navigate', label: 'Inspect Media', sub: 'G I', icon: ICON_NAV, action: () => this.app.navigate('inspect') },
      { id: 'nav-alerts', group: 'Navigate', label: 'Alerts Console', sub: 'G A', icon: ICON_NAV, action: () => this.app.navigate('alerts') },
      { id: 'nav-reports', group: 'Navigate', label: 'Compliance Reports', sub: 'G R', icon: ICON_NAV, action: () => this.app.navigate('reports') },
      { id: 'nav-settings', group: 'Navigate', label: 'Platform Settings', sub: 'G S', icon: ICON_NAV, action: () => this.app.navigate('settings') },
      {
        id: 'act-flag',
        group: 'Quick Actions',
        label: 'Flag Compliance / PPE Violation',
        sub: 'Manual audit',
        icon: ICON_ACT,
        action: () => this.app.openFlagModal({
          site_id: this.app.currentSiteId || (this.app.sites[0]?.id || 'site-alpha'),
          zone_name: 'Monitored Work Zone',
        }),
      },
      {
        id: 'act-agent',
        group: 'Quick Actions',
        label: 'Ask HSE Compliance Agent',
        sub: 'Copilot',
        icon: ICON_ACT,
        action: () => this.app.agentDrawer.open(),
      },
      {
        id: 'act-theme',
        group: 'Quick Actions',
        label: `Switch to ${getRenderedTheme() === 'dark' ? 'Light' : 'Dark'} Theme`,
        sub: 'Appearance',
        icon: ICON_ACT,
        action: () => {
          const next = toggleTwoStateTheme();
          this.app.toast(`Switched to ${next} theme.`);
        },
      },
      {
        id: 'act-audio',
        group: 'Quick Actions',
        label: this.app.audioEnabled ? 'Mute PA Alert Audio' : 'Enable PA Alert Audio',
        sub: 'Sound',
        icon: ICON_ACT,
        action: () => document.getElementById('audio-toggle-btn')?.click(),
      },
      {
        id: 'act-appearance',
        group: 'Quick Actions',
        label: 'Settings → Appearance & Shortcuts',
        sub: 'Theme prefs',
        icon: ICON_ACT,
        action: () => {
          this.app.views.settings.tab = 'appearance';
          this.app.navigate('settings');
        },
      },
      {
        id: 'site-all',
        group: 'Facilities',
        label: 'All Sites',
        sub: `${(this.app.sites || []).length} facilities`,
        icon: ICON_SITE,
        action: () => this.app.selectSite(''),
      },
    ];

    for (const s of (this.app.sites || [])) {
      items.push({
        id: `site-${s.id}`,
        group: 'Facilities',
        label: s.name,
        sub: this.app.industryShort(s.industry),
        icon: ICON_SITE,
        action: () => this.app.selectSite(s.id),
      });
    }
    return items;
  }

  open() {
    if (!this.dialog) return;
    if (this.dialog.open) {
      this.close();
      return;
    }
    this.items = this.buildItems();
    this.activeIdx = 0;
    if (this.input) this.input.value = '';
    this.renderList('');
    this.dialog.showModal();
    requestAnimationFrame(() => this.input?.focus());
  }

  close() {
    if (!this.dialog?.open) return;
    if (typeof this.app.closeTopLayer === 'function') {
      this.app.closeTopLayer(this.dialog);
    } else {
      this.dialog.close();
    }
  }

  renderList(query) {
    if (!this.listEl) return;
    const q = String(query || '').trim().toLowerCase();
    this.filtered = q
      ? this.items.filter((it) => `${it.label} ${it.sub} ${it.group}`.toLowerCase().includes(q))
      : this.items;

    if (!this.filtered.length) {
      this.listEl.innerHTML = `<div class="cmd-empty">No matching commands for "${escHtml(query)}".</div>`;
      return;
    }

    let html = '';
    let lastGroup = '';
    this.filtered.forEach((it, idx) => {
      if (it.group !== lastGroup) {
        lastGroup = it.group;
        html += `<div class="cmd-group-label">${escHtml(it.group)}</div>`;
      }
      html += `
        <button class="cmd-item" type="button" role="option" data-cmd-idx="${idx}" aria-selected="${idx === this.activeIdx ? 'true' : 'false'}">
          <span class="cmd-item-left">${it.icon}<span>${escHtml(it.label)}</span></span>
          <span class="cmd-item-sub">${escHtml(it.sub)}</span>
        </button>
      `;
    });
    this.listEl.innerHTML = html;

    this.listEl.querySelectorAll('.cmd-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-cmd-idx'));
        const item = this.filtered[idx];
        if (item) this.execute(item);
      });
    });
  }

  syncSelection() {
    const nodes = this.listEl?.querySelectorAll('.cmd-item') || [];
    nodes.forEach((el, idx) => {
      const selected = idx === this.activeIdx;
      el.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (selected) el.scrollIntoView({ block: 'nearest' });
    });
  }

  execute(item) {
    this.close();
    setTimeout(() => item.action(), 40);
  }

  handleGlobalKeydown(e) {
    // ⌘K / Ctrl+K toggles command palette anywhere
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.open();
      return;
    }

    // Ignore G-chord navigation inside form inputs or when a modal is open
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return;
    if (this.dialog?.open || document.getElementById('app-modal')?.open) return;

    const key = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const now = Date.now();
    if (key === 'g') {
      this.gChordAt = now;
      return;
    }
    if (this.gChordAt && now - this.gChordAt < 900 && VIEW_SHORTCUTS[key]) {
      this.gChordAt = 0;
      e.preventDefault();
      this.app.navigate(VIEW_SHORTCUTS[key]);
    }
  }
}
