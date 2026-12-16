/** Slide-over HSE Agent Copilot drawer component */

import { apiRequest, escHtml, renderMarkdown } from '../api.js';

export class AgentDrawer {
  constructor(getContextFn) {
    this.getContext = getContextFn;
    this.drawer = document.getElementById('agent-drawer');
    this.messagesEl = document.getElementById('agent-messages');
    this.form = document.getElementById('agent-form');
    this.input = document.getElementById('agent-input');
    this.sendBtn = document.getElementById('agent-send-btn');
    this.loaded = false;

    document.getElementById('open-agent-btn')?.addEventListener('click', () => this.open());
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
  }

  async open(prefillPrompt = null) {
    this.drawer.classList.remove('hidden');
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
    this.drawer.classList.add('hidden');
  }

  async loadHistory() {
    try {
      const msgs = await apiRequest('/api/agent/history');
      this.loaded = true;
      this.messagesEl.innerHTML = '';
      for (const m of msgs) {
        this.appendBubble(m.role, m.content);
      }
      this.scrollBottom();
    } catch {
      // Ignore transient error
    }
  }

  appendBubble(role, content) {
    const div = document.createElement('div');
    div.className = `chat-bubble ${role}`;
    if (role === 'assistant') {
      div.innerHTML = `<div class="markdown-body">${renderMarkdown(content)}</div>`;
    } else {
      div.textContent = content;
    }
    this.messagesEl.appendChild(div);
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
