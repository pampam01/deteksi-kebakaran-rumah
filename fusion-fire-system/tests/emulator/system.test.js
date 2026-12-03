import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { initializeApp, deleteApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getAuth,
  signInWithEmailAndPassword,
  signOut
} from 'firebase/auth';
import {
  connectDatabaseEmulator,
  get,
  getDatabase,
  goOffline,
  ref,
  set
} from 'firebase/database';

import accountsHandler from '../../api/accounts.js';
import passwordHandler from '../../api/password.js';
import cleanupHandler from '../../api/cleanup.js';
import { getAdminAuth, getAdminDatabase } from '../../server/firebase-admin.js';
import { getWibDateKey } from '../../server/validation.js';

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-fusion-fire';
process.env.FIREBASE_PROJECT_ID = PROJECT_ID;
process.env.FIREBASE_DATABASE_URL = `https://${PROJECT_ID}-default-rtdb.firebaseio.com`;
process.env.CRON_SECRET = 'test-cron-secret-at-least-16-chars';

function startTestApiServer() {
  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1');
    req.query = Object.fromEntries(parsed.searchParams.entries());
    if (parsed.pathname === '/api/accounts') return accountsHandler(req, res);
    if (parsed.pathname === '/api/password') return passwordHandler(req, res);
    if (parsed.pathname === '/api/cleanup') return cleanupHandler(req, res);
    res.statusCode = 404;
    res.end('Not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function callApi(baseUrl, path, { method = 'GET', token = '', body = null } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  return { status: res.status, json };
}

test(
  'End-to-end Auth, RBAC, RTDB Rules, Last-Admin Protection, and Cleanup on Firebase Emulator',
  { timeout: 20000 },
  async (t) => {
  const adminAuth = getAdminAuth();
  const adminDb = getAdminDatabase();
  const { server, baseUrl } = await startTestApiServer();

  const clientApp = initializeApp(
    {
      apiKey: 'demo-emulator-api-key',
      authDomain: `${PROJECT_ID}.firebaseapp.com`,
      databaseURL: `http://127.0.0.1:9000/?ns=${PROJECT_ID}-default-rtdb`,
      projectId: PROJECT_ID
    },
    `test-client-${Date.now()}`
  );
  const clientAuth = getAuth(clientApp);
  const clientDb = getDatabase(clientApp);
  connectAuthEmulator(clientAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectDatabaseEmulator(clientDb, '127.0.0.1', 9000);

  t.after(async () => {
    goOffline(clientDb);
    adminDb.goOffline();
    await signOut(clientAuth).catch(() => {});
    await deleteApp(clientApp).catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  });

  // 1. Seed initial ADMIN and retention settings
  console.log('[step] 1. create admin + set RTDB');
  const adminUser = await adminAuth.createUser({
    email: 'admin@users.fusion.local',
    password: 'Admin#Fusion2026',
    displayName: 'Admin Utama'
  });
  await adminAuth.setCustomUserClaims(adminUser.uid, { role: 'ADMIN', active: true });
  await adminDb.ref(`users/${adminUser.uid}`).set({
    uid: adminUser.uid,
    username: 'admin',
    displayName: 'Admin Utama',
    role: 'ADMIN',
    active: true,
    createdAt: Date.now()
  });
  console.log('[step] 1b. adminDb users write done');
  await adminDb.ref('settings/retention').set({
    operationalHistoryDays: 7,
    auditLogsDays: 30,
    maxExperimentSamples: 50000,
    maxStorageBytes: 104857600
  });

  // Seed dedicated ESP32 device account
  const deviceUser = await adminAuth.createUser({
    email: 'esp32-001@device.fusion.local',
    password: 'Device#Password1'
  });
  await adminAuth.setCustomUserClaims(deviceUser.uid, {
    device: true,
    deviceId: 'esp32-001',
    active: true
  });

  // 2. Unauthenticated RTDB read/write & API access must fail
  console.log('[test] 2. unauth checks');
  await assert.rejects(() => get(ref(clientDb, 'devices/esp32-001/live')), /PERMISSION_DENIED/i);
  const unauthApi = await callApi(baseUrl, '/api/accounts');
  assert.equal(unauthApi.status, 401);

  // 3. Invalid login rejected
  console.log('[test] 3. invalid login');
  await assert.rejects(
    () => signInWithEmailAndPassword(clientAuth, 'admin@users.fusion.local', 'WrongPass123')
  );

  // 4. Valid ADMIN login
  console.log('[test] 4. admin login');
  const adminCred = await signInWithEmailAndPassword(clientAuth, 'admin@users.fusion.local', 'Admin#Fusion2026');
  const adminToken = await adminCred.user.getIdToken(true);

  // ADMIN cannot forge sensor data in RTDB
  await assert.rejects(
    () => set(ref(clientDb, 'devices/esp32-001/live'), { temperature: 99 }),
    /PERMISSION_DENIED/i
  );

  // 5. Last active ADMIN protection (cannot deactivate/demote/delete last admin)
  console.log('[test] 5. last admin protection');
  const demoteLast = await callApi(baseUrl, '/api/accounts', {
    method: 'PATCH',
    token: adminToken,
    body: { uid: adminUser.uid, role: 'USER' }
  });
  assert.equal(demoteLast.status, 409);
  assert.equal(demoteLast.json.error.code, 'LAST_ACTIVE_ADMIN_PROTECTED');

  const selfDelete = await callApi(baseUrl, `/api/accounts?uid=${adminUser.uid}`, {
    method: 'DELETE',
    token: adminToken
  });
  assert.equal(selfDelete.status, 409);

  // 6. ADMIN creates USER account
  console.log('[test] 6. create user');
  const createUserRes = await callApi(baseUrl, '/api/accounts', {
    method: 'POST',
    token: adminToken,
    body: {
      username: 'operator1',
      displayName: 'Operator Satu',
      role: 'USER',
      password: 'UserPass123',
      confirmPassword: 'UserPass123'
    }
  });
  assert.equal(createUserRes.status, 201);
  const operatorUid = createUserRes.json.data.uid;

  // 7. Device account writes valid telemetry and history
  console.log('[test] 7. device writes');
  await signInWithEmailAndPassword(clientAuth, 'esp32-001@device.fusion.local', 'Device#Password1');
  const todayKey = getWibDateKey();
  const samplePayload = {
    deviceId: 'esp32-001',
    temperature: 31.2,
    humidity: 60.4,
    mq2: 510,
    flame: false,
    status: 'NORMAL',
    buzzer: false,
    sensorValid: { mq2: true, dht22: true, flame: true },
    decisions: { mq2: false, temperature: false, flame: false, or: false, fusion: false },
    timestamp: Date.now(),
    sequence: 1,
    configVersion: 'calibration-v1'
  };
  await set(ref(clientDb, 'devices/esp32-001/live'), samplePayload);
  await set(ref(clientDb, `devices/esp32-001/history/${todayKey}/rec_1`), samplePayload);

  // Device cannot write to another device's node or users node
  await assert.rejects(
    () => set(ref(clientDb, 'devices/esp32-002/live'), { ...samplePayload, deviceId: 'esp32-002' }),
    /PERMISSION_DENIED/i
  );
  await assert.rejects(
    () => set(ref(clientDb, `users/${operatorUid}/role`), 'ADMIN'),
    /PERMISSION_DENIED/i
  );

  // 8. USER signs in: can read live telemetry, blocked from /api/accounts
  console.log('[test] 8. user read & RBAC');
  const opCred = await signInWithEmailAndPassword(clientAuth, 'operator1@users.fusion.local', 'UserPass123');
  const opToken = await opCred.user.getIdToken(true);
  const liveSnap = await get(ref(clientDb, 'devices/esp32-001/live'));
  assert.equal(liveSnap.val().temperature, 31.2);

  const userAccountsApi = await callApi(baseUrl, '/api/accounts', { token: opToken });
  assert.equal(userAccountsApi.status, 403);

  // 9. ADMIN disables operator1 -> operator1 blocked immediately
  console.log('[test] 9. disable operator');
  await signInWithEmailAndPassword(clientAuth, 'admin@users.fusion.local', 'Admin#Fusion2026');
  const disableRes = await callApi(baseUrl, '/api/accounts', {
    method: 'PATCH',
    token: adminToken,
    body: { uid: operatorUid, active: false }
  });
  assert.equal(disableRes.status, 200);

  const disabledApiAttempt = await callApi(baseUrl, '/api/password', {
    method: 'POST',
    token: opToken,
    body: { newPassword: 'UserPass456' }
  });
  assert.ok(disabledApiAttempt.status === 401 || disabledApiAttempt.status === 403);

  // 10. Operational cleanup preserves experiments & current partition, removes expired partition
  console.log('[test] 10. cleanup');
  await adminDb.ref('devices/esp32-001/history/2026-11-01/old_1').set({
    ...samplePayload,
    timestamp: Date.parse('2026-11-01T10:00:00+07:00')
  });
  await adminDb.ref('experiments/exp-keep-1/metadata').set({
    experimentId: 'exp-keep-1',
    scenario: 'Kebakaran nyala terbuka terkendali',
    groundTruthFire: true,
    status: 'COMPLETED',
    configVersion: 'calibration-v1'
  });

  const dryRunRes = await callApi(baseUrl, '/api/cleanup?dryRun=true', { token: adminToken });
  assert.equal(dryRunRes.status, 200);
  assert.equal(dryRunRes.json.data.deletedCounts.historyPartitions, 1);

  const execRes = await callApi(baseUrl, '/api/cleanup', {
    method: 'POST',
    token: process.env.CRON_SECRET,
    body: { dryRun: false }
  });
  assert.equal(execRes.status, 200);
  assert.equal(execRes.json.data.deletedCounts.historyPartitions, 1);

  assert.equal((await adminDb.ref('devices/esp32-001/history/2026-11-01').get()).exists(), false);
  assert.equal((await adminDb.ref(`devices/esp32-001/history/${todayKey}/rec_1`).get()).exists(), true);
  assert.equal((await adminDb.ref('experiments/exp-keep-1/metadata').get()).exists(), true);
});
