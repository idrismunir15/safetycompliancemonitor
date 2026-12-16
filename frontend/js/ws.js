/** Auto-reconnecting WebSocket telemetry & alert client */

export class LiveWSClient {
  constructor() {
    this.ws = null;
    this.listeners = new Set();
    this.statusListener = null;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.closedIntentionally = false;
  }

  onMessage(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStatus(fn) {
    this.statusListener = fn;
  }

  setStatus(state) {
    if (this.statusListener) this.statusListener(state);
  }

  connect() {
    this.closedIntentionally = false;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/live`;
    this.setStatus('connecting');

    const sock = new WebSocket(url);
    this.ws = sock;

    sock.onopen = () => {
      this.setStatus('online');
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) {
          sock.send('ping');
        }
      }, 20000);
    };

    sock.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        for (const fn of this.listeners) fn(msg);
      } catch {
        // Ignore malformed frames
      }
    };

    sock.onclose = () => {
      clearInterval(this.pingTimer);
      this.setStatus('offline');
      if (!this.closedIntentionally) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => this.connect(), 2000);
      }
    };

    sock.onerror = () => {
      sock.close();
    };
  }

  close() {
    this.closedIntentionally = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    if (this.ws) this.ws.close();
  }
}

export const liveWS = new LiveWSClient();
