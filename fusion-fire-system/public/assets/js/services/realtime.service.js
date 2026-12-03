import { onValue, ref } from '../../vendor/firebase-sdk.js';
import { getFirebaseClients } from '../config/firebase.js';
import { store } from '../core/store.js';

const STALE_THRESHOLD_MS = 22000;
const OFFLINE_THRESHOLD_MS = 45000;

class RealtimeService {
  constructor() {
    this.globalUnsubs = [];
    this.deviceUnsubs = [];
    this.liveEventSource = null;
    this.sseReconnectTimer = null;
    this.heartbeatTimer = null;
    this.activeDeviceId = null;
    this.started = false;

    this.sdkConnected = false;
    this.sseConnected = false;
    this.lastLiveSignature = '';
    this.lastLiveTs = 0;
    this.lastLiveSeq = -1;
    this.lastLiveReceivedMs = 0;
  }

  syncFirebaseConnectedState() {
    store.setState({ firebaseConnected: Boolean(this.sdkConnected || this.sseConnected) });
  }

  handleIncomingLive(live) {
    if (!live || typeof live !== 'object') {
      store.setState({ live: null });
      this.evaluateDeviceConnection();
      return;
    }

    const ts = Number(live.timestamp || 0);
    const seq = Number(live.sequence ?? -1);
    const sig = `${ts}:${seq}:${live.status}:${live.buzzer}:${live.mq2}:${live.flameAdc}`;

    if (sig === this.lastLiveSignature) {
      return;
    }

    // Ignore out-of-order stale frame from secondary transport unless device rebooted (sequence reset)
    const likelyReboot = seq >= 0 && seq <= 5 && this.lastLiveSeq > 10;
    if (!likelyReboot && this.lastLiveTs > 0 && ts > 0 && ts + 1500 < this.lastLiveTs) {
      return;
    }

    this.lastLiveSignature = sig;
    if (ts > 0) this.lastLiveTs = ts;
    if (seq >= 0) this.lastLiveSeq = seq;
    this.lastLiveReceivedMs = Date.now();

    store.getState().realtimeBuffer.push(live);
    store.emit('realtimeBuffer');
    store.setState({ live });
    this.evaluateDeviceConnection();
  }

  async openLiveSseStream(deviceId) {
    this.closeLiveSseStream();

    let clients;
    try {
      clients = await getFirebaseClients();
    } catch {
      return;
    }

    const { auth, config, isEmulator } = clients;
    if (isEmulator || !config?.databaseURL || typeof window.EventSource !== 'function') {
      return;
    }

    let idToken = '';
    try {
      if (auth?.currentUser) {
        idToken = await auth.currentUser.getIdToken();
      }
    } catch {
      return;
    }
    if (!idToken || this.activeDeviceId !== deviceId) return;

    const baseUrl = String(config.databaseURL).replace(/\/+$/, '');
    const streamUrl = `${baseUrl}/devices/${encodeURIComponent(deviceId)}/live.json?auth=${encodeURIComponent(idToken)}`;

    try {
      const es = new window.EventSource(streamUrl);
      this.liveEventSource = es;

      const onData = (event) => {
        this.sseConnected = true;
        this.syncFirebaseConnectedState();
        if (!event?.data || event.data === 'null') return;
        try {
          const parsed = JSON.parse(event.data);
          if (parsed && parsed.path === '/' && parsed.data && typeof parsed.data === 'object') {
            this.handleIncomingLive(parsed.data);
          } else if (parsed && parsed.path === '/' && parsed.data === null) {
            store.setState({ live: null });
          } else if (parsed && parsed.path && parsed.data !== undefined) {
            // Merge partial path updates (rare for PUT overwrites)
            const current = store.getState().live ? { ...store.getState().live } : {};
            const seg = String(parsed.path).replace(/^\/+/, '');
            if (seg && !seg.includes('/')) {
              current[seg] = parsed.data;
              this.handleIncomingLive(current);
            }
          }
        } catch {
          // Ignore malformed SSE keep-alive frames
        }
      };

      es.addEventListener('open', () => {
        this.sseConnected = true;
        this.syncFirebaseConnectedState();
      });

      es.addEventListener('put', onData);
      es.addEventListener('patch', onData);

      es.addEventListener('auth_revoked', () => {
        this.sseConnected = false;
        this.syncFirebaseConnectedState();
        this.scheduleSseReconnect(deviceId, 500);
      });

      es.addEventListener('error', () => {
        this.sseConnected = false;
        this.syncFirebaseConnectedState();
        if (es.readyState === window.EventSource.CLOSED) {
          this.scheduleSseReconnect(deviceId, 2000);
        }
      });
    } catch {
      this.sseConnected = false;
      this.scheduleSseReconnect(deviceId, 3000);
    }
  }

  scheduleSseReconnect(deviceId, delayMs = 2000) {
    if (this.sseReconnectTimer) {
      window.clearTimeout(this.sseReconnectTimer);
    }
    this.sseReconnectTimer = window.setTimeout(() => {
      this.sseReconnectTimer = null;
      if (this.started && this.activeDeviceId === deviceId) {
        this.openLiveSseStream(deviceId);
      }
    }, delayMs);
  }

  closeLiveSseStream() {
    if (this.sseReconnectTimer) {
      window.clearTimeout(this.sseReconnectTimer);
      this.sseReconnectTimer = null;
    }
    if (this.liveEventSource) {
      try {
        this.liveEventSource.close();
      } catch {
        // Ignore close errors
      }
      this.liveEventSource = null;
    }
    this.sseConnected = false;
  }

  async start(deviceId = 'esp32-001') {
    if (this.started && this.activeDeviceId === deviceId) {
      return;
    }

    const { db } = await getFirebaseClients();

    if (!this.started) {
      this.started = true;

      const connUnsub = onValue(ref(db, '.info/connected'), (snap) => {
        this.sdkConnected = Boolean(snap.val());
        this.syncFirebaseConnectedState();
      });

      const expUnsub = onValue(ref(db, 'experiments'), (snap) => {
        store.setState({ experiments: snap.val() || {} });
      });

      const retUnsub = onValue(ref(db, 'settings/retention'), (snap) => {
        store.setState({ retentionConfig: snap.val() || null });
      });

      this.globalUnsubs.push(connUnsub, expUnsub, retUnsub);

      this.heartbeatTimer = window.setInterval(() => {
        this.evaluateDeviceConnection();
      }, 2000);
    }

    this.switchDevice(deviceId);
  }

  async switchDevice(deviceId) {
    if (this.activeDeviceId === deviceId && this.deviceUnsubs.length > 0) {
      return;
    }

    this.stopDeviceListeners();
    this.activeDeviceId = deviceId;
    this.lastLiveSignature = '';
    this.lastLiveTs = 0;
    this.lastLiveSeq = -1;
    this.lastLiveReceivedMs = 0;
    store.setState({ selectedDeviceId: deviceId });
    store.resetTelemetry();

    const { db } = await getFirebaseClients();

    // Fast HTTP/2 REST SSE push stream (~50-150ms latency even when WebSocket lags)
    this.openLiveSseStream(deviceId);

    const liveUnsub = onValue(ref(db, `devices/${deviceId}/live`), (snap) => {
      const live = snap.val();
      this.handleIncomingLive(live);
    });

    const hbUnsub = onValue(ref(db, `devices/${deviceId}/heartbeat`), (snap) => {
      store.setState({ heartbeat: snap.val() || null });
      this.evaluateDeviceConnection();
    });

    const metaUnsub = onValue(ref(db, `devices/${deviceId}/metadata`), (snap) => {
      store.setState({ metadata: snap.val() || null });
    });

    this.deviceUnsubs.push(liveUnsub, hbUnsub, metaUnsub);
  }

  evaluateDeviceConnection() {
    const { heartbeat, live, firebaseConnected } = store.getState();
    if (!firebaseConnected && !live && !heartbeat) {
      store.setState({ deviceConnection: 'OFFLINE' });
      return;
    }

    const lastSeen = Math.max(
      Number(heartbeat?.lastSeen || 0),
      Number(live?.timestamp || 0),
      Number(this.lastLiveReceivedMs || 0)
    );
    if (!lastSeen) {
      store.setState({ deviceConnection: 'OFFLINE' });
      return;
    }

    const age = Date.now() - lastSeen;
    if (age <= STALE_THRESHOLD_MS) {
      store.setState({ deviceConnection: 'ONLINE' });
    } else if (age <= OFFLINE_THRESHOLD_MS) {
      store.setState({ deviceConnection: 'STALE' });
    } else {
      store.setState({ deviceConnection: 'OFFLINE' });
    }
  }

  stopDeviceListeners() {
    this.closeLiveSseStream();
    while (this.deviceUnsubs.length > 0) {
      const unsub = this.deviceUnsubs.pop();
      try {
        unsub();
      } catch {
        // Ignore cleanup errors
      }
    }
  }

  stop() {
    this.stopDeviceListeners();
    while (this.globalUnsubs.length > 0) {
      const unsub = this.globalUnsubs.pop();
      try {
        unsub();
      } catch {
        // Ignore cleanup errors
      }
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.activeDeviceId = null;
    this.started = false;
    this.sdkConnected = false;
    this.sseConnected = false;
    store.resetAll();
  }
}

export const realtimeService = new RealtimeService();
