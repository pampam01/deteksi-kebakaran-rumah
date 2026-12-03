export class RingBuffer {
  constructor(capacity = 150) {
    this.capacity = Math.max(10, capacity);
    this.items = [];
  }

  push(item) {
    if (this.items.length >= this.capacity) {
      this.items.shift();
    }
    this.items.push(item);
  }

  setAll(items) {
    this.items = Array.isArray(items) ? items.slice(-this.capacity) : [];
  }

  clear() {
    this.items.length = 0;
  }

  toArray() {
    return this.items.slice();
  }

  get length() {
    return this.items.length;
  }
}

function createInitialState() {
  return {
    user: null,
    route: 'dashboard',
    selectedDeviceId: 'esp32-001',
    firebaseConnected: false,
    deviceConnection: 'OFFLINE', // ONLINE | STALE | OFFLINE
    live: null,
    heartbeat: null,
    metadata: null,
    realtimeBuffer: new RingBuffer(150),
    experiments: {},
    retentionConfig: null
  };
}

class AppStore {
  constructor() {
    this.state = createInitialState();
    this.listeners = new Map();
  }

  getState() {
    return this.state;
  }

  subscribe(key, callback) {
    if (!this.listeners.has(key)) {
      this.listeners.set(key, new Set());
    }
    this.listeners.get(key).add(callback);
    return () => {
      const set = this.listeners.get(key);
      if (set) {
        set.delete(callback);
        if (set.size === 0) this.listeners.delete(key);
      }
    };
  }

  setState(patch) {
    const changedKeys = [];
    for (const [key, val] of Object.entries(patch)) {
      if (this.state[key] !== val) {
        this.state[key] = val;
        changedKeys.push(key);
      }
    }
    for (const key of changedKeys) {
      this.emit(key);
    }
    if (changedKeys.length > 0) {
      this.emit('*');
    }
  }

  emit(key) {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const fn of set) {
      fn(this.state);
    }
  }

  resetTelemetry() {
    this.state.live = null;
    this.state.heartbeat = null;
    this.state.metadata = null;
    this.state.deviceConnection = 'OFFLINE';
    this.state.realtimeBuffer.clear();
    this.emit('live');
    this.emit('heartbeat');
    this.emit('metadata');
    this.emit('deviceConnection');
    this.emit('realtimeBuffer');
  }

  resetAll() {
    const prevBuffer = this.state.realtimeBuffer;
    prevBuffer.clear();
    this.state = createInitialState();
    this.emit('*');
  }
}

export const store = new AppStore();
