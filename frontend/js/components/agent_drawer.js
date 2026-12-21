/** Non-modal top-layer HSE Agent Copilot drawer component */

import { apiRequest, renderMarkdown } from '../api.js';

export class AgentDrawer {
  constructor(getContextFn, closeTopLayerFn = null) {
    this.getContext = getContextFn;
    this.closeTopLayer = closeTopLayerFn;
    this.drawer = document.getElementById('agent-drawer');
    this.triggerBtn = document.getElementById('open-agent-btn');
    this.messagesEl = document.getElementById('agent-messages');
    this.form = document.getElementById('agent-form');
    this.input = document.getElementById('agent-input');
    this.sendBtn = document.getElementById('agent-send-btn');
    this.loaded = false;
    this.isOpen = false;

    this.triggerBtn?.addEventListener('click', () => {
      if (this.isOpen) this.close();
      else this.open();
    });
    document.getElementById('close-agent-btn')?.addEventListener('click', () => this.close());
    document.querySelectorAll('.agent-quick-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prompt = btn.getAttribute('data-prompt') || '';
        if (prompt) this.sendPrompt(prompt);
      });
    });
    this.form?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = this.input.value.trim();
      if (val) {
        this.input.value = '';
        this.sendPrompt(val);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen && !document.getElementById('app-modal')?.open && !document.getElementById('cmd-palette')?.open) {
        this.close();
      }
    });
  }

  async open(prefillPrompt = null) {
    if (!this.drawer) return;
    this.drawer.removeAttribute('data-closing');
    if (typeof this.drawer.showPopover === 'function') {
      try {
        if (!this.drawer.matches(':popover-open')) this.drawer.showPopover();
      } catch {
        this.drawer.setAttribute('open', '');
      }
    } else {
      this.drawer.setAttribute('open', '');
    }
    this.isOpen = true;
    this.triggerBtn?.setAttribute('aria-expanded', 'true');

    if (!this.loaded) {
      await this.loadHistory();
    }
    if (prefillPrompt) {
      await this.sendPrompt(prefillPrompt);
    } else {
      this.input?.focus();
    }
  }

  close() {
    if (!this.drawer || !this.isOpen) return;
    this.isOpen = false;
    this.triggerBtn?.setAttribute('aria-expanded', 'false');
    if (typeof this.closeTopLayer === 'function') {
      this.closeTopLayer(this.drawer, true);
    } else if (typeof this.drawer.hidePopover === 'function') {
      try { this.drawer.hidePopover(); } catch { this.drawer.removeAttribute('open'); }
    } else {
      this.drawer.removeAttribute('open');
    }
  }

  async loadHistory() {
    try {
      const msgs = await apiRequest('/api/agent/history');
      this.loaded = true;
      this.messagesEl.innerHTML = '';
      if (!msgs.length) {
        this.messagesEl.innerHTML = '<div class="drawer-empty">Ask about active risks, TTI forecasts, corrective actions, or regulatory clauses across OSHA, ISO, API, NUPRC, UK HSE, and WHO/CDC.</div>';
        return;
      }
      for (const m of msgs) {
        this.appendBubble(m.role, m.content);
      }
      this.scrollBottom();
    } catch {
      // Ignore transient error
    }
  }

  appendBubble(role, content) {
    this.messagesEl.querySelector('.drawer-empty')?.remove();
    const wrap = document.createElement('div');
    wrap.className = `chat-msg ${role}`;

    const sender = document.createElement('div');
    sender.className = 'chat-sender';
    sender.textContent = role === 'assistant' ? 'HSE Agent' : 'You';

    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${role}`;
    if (role === 'assistant') {
      bubble.innerHTML = `<div class="markdown-body">${renderMarkdown(content)}</div>`;
    } else {
      bubble.textContent = content;
    }

    wrap.appendChild(sender);
    wrap.appendChild(bubble);
    this.messagesEl.appendChild(wrap);
  }

  scrollBottom() {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  async sendPrompt(text) {
    if (!this.loaded) await this.loadHistory();
    this.appendBubble('user', text);
    this.scrollBottom();
    this.sendBtn.disabled = true;
    this.sendBtn.textContent = '...';
    try {
      const reply = await apiRequest('/api/agent/chat', {
        method: 'POST',
        body: { message: text, context: this.getContext() },
      });
      this.appendBubble('assistant', reply.content);
      this.scrollBottom();
    } catch (err) {
      this.appendBubble('assistant', `Error reaching HSE Agent: ${err.message}`);
    } finally {
      this.sendBtn.disabled = false;
      this.sendBtn.textContent = 'Send';
    }
  }
}
