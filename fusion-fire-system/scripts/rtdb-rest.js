import { getAdminAccessToken, getFirebaseAdminApp } from '../server/firebase-admin.js';

function buildRtdbUrl(path) {
  const app = getFirebaseAdminApp();
  const cleanPath = String(path || '').replace(/^\/+/, '');
  const emuHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;

  if (emuHost) {
    const projectId = app.options.projectId || process.env.FIREBASE_PROJECT_ID || 'demo-fusion-fire';
    return `http://${emuHost}/${cleanPath}.json?ns=${projectId}-default-rtdb`;
  }

  const baseUrl = String(app.options.databaseURL || '').replace(/\/$/, '');
  return cleanPath ? `${baseUrl}/${cleanPath}.json` : `${baseUrl}/.json`;
}

async function getAuthHeader() {
  const token = await getAdminAccessToken();
  if (token) return `Bearer ${token}`;
  if (process.env.FIREBASE_DATABASE_EMULATOR_HOST) return 'Bearer owner';
  throw new Error('Tidak dapat memperoleh access token Firebase Admin');
}

export async function rtdbGet(path) {
  const res = await fetch(buildRtdbUrl(path), {
    headers: { Authorization: await getAuthHeader() }
  });
  if (!res.ok) {
    throw new Error(`RTDB GET ${path} gagal (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

export async function rtdbPut(path, data) {
  const res = await fetch(buildRtdbUrl(path), {
    method: 'PUT',
    headers: {
      Authorization: await getAuthHeader(),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(data)
  });
  if (!res.ok) {
    throw new Error(`RTDB PUT ${path} gagal (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

export async function rtdbPatch(path, data) {
  const res = await fetch(buildRtdbUrl(path), {
    method: 'PATCH',
    headers: {
      Authorization: await getAuthHeader(),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(data)
  });
  if (!res.ok) {
    throw new Error(`RTDB PATCH ${path} gagal (${res.status}): ${await res.text()}`);
  }
  return res.json();
}
