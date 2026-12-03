import { getAdminAccessToken, getAdminDatabase, getFirebaseAdminApp } from './firebase-admin.js';
import { writeAuditLog } from './accounts.service.js';
import { getWibCutoffDateKey } from './validation.js';

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Pure helper to determine which YYYY-MM-DD partition keys should be purged.
 */
export function selectExpiredPartitions(partitionKeys, cutoffDateKey) {
  if (!Array.isArray(partitionKeys)) return [];
  return partitionKeys
    .filter((key) => DATE_KEY_PATTERN.test(key) && key < cutoffDateKey)
    .sort();
}

/**
 * Uses RTDB REST ?shallow=true so we only fetch partition keys, never full records.
 */
async function listShallowKeys(path) {
  const app = getFirebaseAdminApp();
  const cleanPath = String(path || '').replace(/^\/+/, '');
  const accessToken = await getAdminAccessToken();
  const emuHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;

  let url;
  if (emuHost) {
    const projectId = app.options.projectId || process.env.FIREBASE_PROJECT_ID || 'demo-fusion-fire';
    url = `http://${emuHost}/${cleanPath}.json?ns=${projectId}-default-rtdb&shallow=true`;
  } else {
    const baseUrl = String(app.options.databaseURL || '').replace(/\/$/, '');
    if (baseUrl.includes('?')) {
      const [originAndPath, queryPart] = baseUrl.split('?');
      const normalizedBase = originAndPath.replace(/\/$/, '');
      url = `${normalizedBase}/${cleanPath}.json?${queryPart}&shallow=true`;
    } else {
      url = `${baseUrl}/${cleanPath}.json?shallow=true`;
    }
  }

  const headers = {};
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  } else if (process.env.FIREBASE_DATABASE_EMULATOR_HOST) {
    // Firebase RTDB emulator accepts owner token for admin-level REST access
    headers.Authorization = 'Bearer owner';
  }

  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`Shallow list failed (${response.status}) for ${cleanPath}`);
  }
  const json = await response.json();
  if (!json || typeof json !== 'object') return [];
  return Object.keys(json);
}

export async function getRetentionConfig() {
  const adminDb = getAdminDatabase();
  const snap = await adminDb.ref('settings/retention').get();
  const val = snap.val() || {};
  return {
    operationalHistoryDays: Number(val.operationalHistoryDays) || 7,
    auditLogsDays: Number(val.auditLogsDays) || 30,
    maxExperimentSamples: Number(val.maxExperimentSamples) || 50000,
    maxStorageBytes: Number(val.maxStorageBytes) || 100 * 1024 * 1024,
    warningThresholdRatio: Number(val.warningThresholdRatio) || 0.8
  };
}

export async function runOperationalCleanup({ dryRun = true, retentionOverride = null } = {}, actor = null) {
  const adminDb = getAdminDatabase();
  const config = retentionOverride || (await getRetentionConfig());
  const nowMs = Date.now();
  const historyCutoff = getWibCutoffDateKey(config.operationalHistoryDays, nowMs);
  const auditCutoff = getWibCutoffDateKey(config.auditLogsDays, nowMs);

  const deviceIds = await listShallowKeys('devices');
  const historyPartitionsToDelete = [];
  const eventsPartitionsToDelete = [];

  for (const deviceId of deviceIds) {
    const historyDates = await listShallowKeys(`devices/${deviceId}/history`);
    const expiredHistory = selectExpiredPartitions(historyDates, historyCutoff);
    for (const dateKey of expiredHistory) {
      historyPartitionsToDelete.push({ deviceId, dateKey, path: `devices/${deviceId}/history/${dateKey}` });
    }

    const eventDates = await listShallowKeys(`devices/${deviceId}/events`);
    const expiredEvents = selectExpiredPartitions(eventDates, historyCutoff);
    for (const dateKey of expiredEvents) {
      eventsPartitionsToDelete.push({ deviceId, dateKey, path: `devices/${deviceId}/events/${dateKey}` });
    }
  }

  const auditDates = await listShallowKeys('auditLogs');
  const expiredAuditDates = selectExpiredPartitions(auditDates, auditCutoff);
  const auditPartitionsToDelete = expiredAuditDates.map((dateKey) => ({
    dateKey,
    path: `auditLogs/${dateKey}`
  }));

  if (!dryRun) {
    const updates = {};
    for (const item of historyPartitionsToDelete) updates[item.path] = null;
    for (const item of eventsPartitionsToDelete) updates[item.path] = null;
    for (const item of auditPartitionsToDelete) updates[item.path] = null;

    if (Object.keys(updates).length > 0) {
      await adminDb.ref().update(updates);
    }

    await writeAuditLog({
      actorUid: actor?.uid || 'system-cron',
      actorUsername: actor?.username || 'vercel-cron',
      action: 'CLEANUP_OPERATIONAL_DATA',
      details: `Deleted history=${historyPartitionsToDelete.length}, events=${eventsPartitionsToDelete.length}, audit=${auditPartitionsToDelete.length} (experiments preserved)`
    });
  }

  return {
    dryRun: Boolean(dryRun),
    executedAt: nowMs,
    cutoffs: {
      operationalHistoryBefore: historyCutoff,
      auditLogsBefore: auditCutoff
    },
    retention: config,
    experimentsPreserved: true,
    deletedCounts: {
      historyPartitions: historyPartitionsToDelete.length,
      eventPartitions: eventsPartitionsToDelete.length,
      auditPartitions: auditPartitionsToDelete.length
    },
    targets: {
      history: historyPartitionsToDelete,
      events: eventsPartitionsToDelete,
      auditLogs: auditPartitionsToDelete
    }
  };
}
