import { loadLocalEnv } from './load-env.js';
loadLocalEnv();

import {
  getAdminAuth,
  isEmulatorEnvironment,
  isProductionEnvironment
} from '../server/firebase-admin.js';
import { rtdbGet, rtdbPut } from './rtdb-rest.js';
import { normalizeUsername, usernameToInternalEmail, validateDisplayName } from '../server/validation.js';

const FALLBACK_DEV_PASSWORD = process.env.BOOTSTRAP_FALLBACK_PASSWORD || 'Admin#Fusion2026';

async function main() {
  const username = normalizeUsername(process.env.BOOTSTRAP_ADMIN_USERNAME || 'admin');
  const requestedPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD || 'admin';
  const displayName = validateDisplayName(process.env.BOOTSTRAP_ADMIN_NAME || 'Administrator Utama');

  if (isProductionEnvironment() && requestedPassword.toLowerCase() === 'admin') {
    console.error('[ERROR] Kredensial demo admin/admin tidak diizinkan pada environment production.');
    process.exit(1);
  }

  const adminAuth = getAdminAuth();
  const email = usernameToInternalEmail(username);

  let effectivePassword = requestedPassword;
  let usedFallback = false;
  let userRecord;

  try {
    userRecord = await adminAuth.getUserByEmail(email);
    console.log(`[INFO] Akun admin "${username}" sudah ada (uid=${userRecord.uid}). Memperbarui claims & profil...`);
  } catch (err) {
    if (err?.code !== 'auth/user-not-found') throw err;

    try {
      userRecord = await adminAuth.createUser({
        email,
        password: effectivePassword,
        displayName,
        disabled: false
      });
    } catch (createErr) {
      if (
        createErr?.code === 'auth/weak-password' ||
        createErr?.code === 'auth/invalid-password'
      ) {
        if (isEmulatorEnvironment() && requestedPassword === 'admin') {
          // Firebase Auth enforces minimum 6 characters even in emulator; fall back safely without weakening policy
          effectivePassword = FALLBACK_DEV_PASSWORD;
          usedFallback = true;
          userRecord = await adminAuth.createUser({
            email,
            password: effectivePassword,
            displayName,
            disabled: false
          });
        } else {
          effectivePassword = FALLBACK_DEV_PASSWORD;
          usedFallback = true;
          userRecord = await adminAuth.createUser({
            email,
            password: effectivePassword,
            displayName,
            disabled: false
          });
        }
      } else {
        throw createErr;
      }
    }
  }

  await adminAuth.setCustomUserClaims(userRecord.uid, {
    role: 'ADMIN',
    active: true
  });

  const existingProfile = await rtdbGet(`users/${userRecord.uid}`);
  await rtdbPut(`users/${userRecord.uid}`, {
    uid: userRecord.uid,
    username,
    displayName,
    role: 'ADMIN',
    active: true,
    createdAt: existingProfile?.createdAt || { '.sv': 'timestamp' },
    updatedAt: { '.sv': 'timestamp' },
    createdBy: existingProfile?.createdBy || 'bootstrap-script'
  });

  const retention = await rtdbGet('settings/retention');
  if (!retention) {
    await rtdbPut('settings/retention', {
      operationalHistoryDays: 7,
      auditLogsDays: 30,
      maxExperimentSamples: 50000,
      maxStorageBytes: 104857600,
      warningThresholdRatio: 0.8
    });
  }

  console.log(`[OK] Admin siap. Username: ${username} | Email internal: ${email}`);
  if (usedFallback) {
    console.warn(
      `[PERHATIAN] Firebase menolak password "${requestedPassword}" karena kebijakan panjang minimum 6 karakter.`
    );
    console.warn(
      `[PERHATIAN] Password sementara development yang digunakan: ${effectivePassword} (segera ubah setelah login pertama).`
    );
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('[FATAL]', err?.message || err);
  process.exit(1);
});
