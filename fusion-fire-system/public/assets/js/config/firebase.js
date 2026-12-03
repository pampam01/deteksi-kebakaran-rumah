import {
  initializeApp,
  getApps,
  getApp,
  getAuth,
  connectAuthEmulator,
  setPersistence,
  browserLocalPersistence,
  getDatabase,
  connectDatabaseEmulator
} from '../../vendor/firebase-sdk.js';

/**
 * Default Firebase Web Config for local Firebase Emulator development.
 * For production deployment, create /assets/js/config/firebase.runtime.json
 * (see firebase.runtime.example.json) or update these public web config fields.
 */
const DEFAULT_FIREBASE_CONFIG = {
  apiKey: 'demo-emulator-api-key',
  authDomain: 'fusion-fire-dev.firebaseapp.com',
  databaseURL: 'http://127.0.0.1:9000/?ns=fusion-fire-dev-default-rtdb',
  projectId: 'fusion-fire-dev',
  appId: '1:000000000000:web:fusionfiredev',
  useEmulator: true
};

let initializedPromise = null;

async function loadFirebaseConfig() {
  try {
    const res = await fetch('/assets/js/config/firebase.runtime.json', { cache: 'no-store' });
    if (res.ok) {
      const cfg = await res.json();
      if (cfg && cfg.apiKey && cfg.databaseURL) {
        return cfg;
      }
    }
  } catch {
    // Fallback to default config when optional runtime JSON is absent
  }
  return DEFAULT_FIREBASE_CONFIG;
}

export async function getFirebaseClients() {
  if (initializedPromise) return initializedPromise;

  initializedPromise = (async () => {
    const config = await loadFirebaseConfig();
    const isLocalHost =
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === 'localhost';
    const forceEmulator =
      Boolean(config.useEmulator) ||
      new URLSearchParams(window.location.search).get('emulator') === '1' ||
      (isLocalHost && config.apiKey === 'demo-emulator-api-key');

    const app = getApps().length > 0 ? getApp() : initializeApp(config);
    const auth = getAuth(app);
    const db = getDatabase(app);

    if (forceEmulator) {
      try {
        connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      } catch {
        // Already connected
      }
      try {
        connectDatabaseEmulator(db, '127.0.0.1', 9000);
      } catch {
        // Already connected
      }
    }

    await setPersistence(auth, browserLocalPersistence);

    return {
      app,
      auth,
      db,
      isEmulator: forceEmulator,
      config
    };
  })();

  return initializedPromise;
}
