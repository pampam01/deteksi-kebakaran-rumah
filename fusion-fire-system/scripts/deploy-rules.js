import { loadLocalEnv } from './load-env.js';
loadLocalEnv();

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdminAccessToken, getFirebaseAdminApp } from '../server/firebase-admin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rulesPath = path.resolve(__dirname, '..', 'firebase', 'database.rules.json');

async function main() {
  const app = getFirebaseAdminApp();
  const baseUrl = String(app.options.databaseURL || '').replace(/\/$/, '');
  const token = await getAdminAccessToken();
  if (!token) {
    throw new Error('Tidak dapat memperoleh access token dari Service Account.');
  }

  const rulesJson = fs.readFileSync(rulesPath, 'utf8');
  const res = await fetch(`${baseUrl}/.settings/rules.json`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: rulesJson
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Gagal deploy rules (${res.status}): ${text}`);
  }

  console.log('[OK] Firebase Realtime Database Rules berhasil di-deploy ke', baseUrl);
}

main().catch((err) => {
  console.error('[FATAL]', err?.message || err);
  process.exit(1);
});
