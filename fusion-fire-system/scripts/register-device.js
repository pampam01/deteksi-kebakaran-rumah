import { loadLocalEnv } from './load-env.js';
loadLocalEnv();

import crypto from 'node:crypto';
import { getAdminAuth } from '../server/firebase-admin.js';
import { rtdbPatch } from './rtdb-rest.js';
import { DEVICE_EMAIL_DOMAIN, DEVICE_ID_REGEX } from '../server/validation.js';

async function main() {
  const deviceId = (process.argv[2] || process.env.DEVICE_ID || 'esp32-001').trim();
  const isSimulator = process.argv.includes('--simulator') || deviceId.includes('sim');
  const label = process.argv[3] || (isSimulator ? 'Simulator ESP32 Development' : 'Node Ruang Dapur / Utama');

  if (!DEVICE_ID_REGEX.test(deviceId)) {
    console.error('[ERROR] Format deviceId tidak valid (3-48 karakter alfanumerik, _, -)');
    process.exit(1);
  }

  const email = process.env.DEVICE_EMAIL || `${deviceId}@${DEVICE_EMAIL_DOMAIN}`;
  const password = process.env.DEVICE_PASSWORD || crypto.randomBytes(18).toString('base64url');

  const adminAuth = getAdminAuth();

  let userRecord;
  let created = false;
  try {
    userRecord = await adminAuth.getUserByEmail(email);
    console.log(`[INFO] Akun perangkat "${deviceId}" sudah ada (uid=${userRecord.uid}).`);
  } catch (err) {
    if (err?.code !== 'auth/user-not-found') throw err;
    userRecord = await adminAuth.createUser({
      email,
      password,
      displayName: `Device ${deviceId}`,
      disabled: false
    });
    created = true;
  }

  await adminAuth.setCustomUserClaims(userRecord.uid, {
    device: true,
    deviceId,
    active: true
  });

  await rtdbPatch(`devices/${deviceId}/metadata`, {
    deviceId,
    label,
    isSimulator,
    configVersion: 'calibration-v1',
    registeredAt: Date.now()
  });

  console.log(`[OK] Perangkat "${deviceId}" terdaftar (uid=${userRecord.uid}, email=${email}, simulator=${isSimulator}).`);
  if (created) {
    console.log(`[INFO] Password perangkat (simpan di firmware secrets.h / .env simulator, JANGAN commit ke Git): ${password}`);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('[FATAL]', err?.message || err);
  process.exit(1);
});
