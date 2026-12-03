import {
  endAt,
  get,
  limitToLast,
  orderByChild,
  query,
  ref,
  set,
  startAt,
  update
} from '../../vendor/firebase-sdk.js';
import { getFirebaseClients } from '../config/firebase.js';
import { getWibDateKey } from '../utils/date.js';
import { evaluateExperimentSamples } from './analytics.service.js';

export const EXPERIMENT_SCENARIOS = Object.freeze([
  'Normal',
  'Gangguan asap nonkebakaran',
  'Uap',
  'Panas',
  'Gangguan cahaya',
  'Kebakaran nyala terbuka terkendali',
  'Pembakaran membara'
]);

export async function fetchRecentChartHistory(deviceId, rangeMinutes) {
  const { db } = await getFirebaseClients();
  const now = Date.now();
  const fromMs = now - rangeMinutes * 60 * 1000;
  const dateKey = getWibDateKey(now);

  const histQuery = query(
    ref(db, `devices/${deviceId}/history/${dateKey}`),
    orderByChild('timestamp'),
    startAt(fromMs),
    endAt(now),
    limitToLast(150)
  );

  const snap = await get(histQuery);
  const val = snap.val();
  if (!val) return [];
  return Object.values(val).sort((a, b) => a.timestamp - b.timestamp);
}

export function estimateExperimentsStorage(experimentsMap, retentionConfig) {
  const maxSamples = Number(retentionConfig?.maxExperimentSamples || 50000);
  const maxBytes = Number(retentionConfig?.maxStorageBytes || 100 * 1024 * 1024);
  const warningRatio = Number(retentionConfig?.warningThresholdRatio || 0.8);

  let totalSamples = 0;
  let estimatedBytes = 0;

  if (experimentsMap && typeof experimentsMap === 'object') {
    for (const exp of Object.values(experimentsMap)) {
      if (!exp) continue;
      const samples = exp.samples ? Object.keys(exp.samples).length : 0;
      totalSamples += samples;
      // Approximate JSON serialized footprint per sample (~380 B) + metadata
      estimatedBytes += 512 + samples * 380;
    }
  }

  const sampleRatio = maxSamples > 0 ? totalSamples / maxSamples : 0;
  const byteRatio = maxBytes > 0 ? estimatedBytes / maxBytes : 0;
  const highestRatio = Math.max(sampleRatio, byteRatio);

  return {
    totalSamples,
    maxSamples,
    estimatedBytes,
    maxBytes,
    usageRatio: highestRatio,
    nearLimit: highestRatio >= warningRatio,
    exceeded: totalSamples >= maxSamples || estimatedBytes >= maxBytes
  };
}

export async function startExperiment({
  deviceId,
  scenario,
  groundTruthFire,
  sourceDistance,
  sensorPosition,
  ventilation,
  targetDurationSec,
  configVersion,
  createdBy,
  experimentsMap,
  retentionConfig
}) {
  const storage = estimateExperimentsStorage(experimentsMap, retentionConfig);
  if (storage.exceeded) {
    throw new Error('Batas penyimpanan dataset eksperimen tercapai. Arsipkan atau ekspor eksperimen terlebih dahulu.');
  }

  const { db } = await getFirebaseClients();
  const now = Date.now();
  const experimentId = `exp-${now}`;

  const metadata = {
    experimentId,
    deviceId,
    scenario,
    groundTruthFire: Boolean(groundTruthFire),
    sourceDistance: String(sourceDistance || '-').slice(0, 64),
    sensorPosition: String(sensorPosition || '-').slice(0, 64),
    ventilation: String(ventilation || '-').slice(0, 64),
    targetDurationSec: Number(targetDurationSec) || 120,
    configVersion: String(configVersion || 'calibration-v1').slice(0, 64),
    status: 'RUNNING',
    startedAt: now,
    referenceStartTime: null,
    endedAt: null,
    lostSamples: 0,
    createdBy: String(createdBy || 'admin').slice(0, 40)
  };

  await set(ref(db, `experiments/${experimentId}/metadata`), metadata);
  await update(ref(db, `devices/${deviceId}/metadata`), {
    deviceId,
    activeExperimentId: experimentId
  });

  return metadata;
}

export async function markReferenceStart(experimentId) {
  const { db } = await getFirebaseClients();
  const now = Date.now();
  await update(ref(db, `experiments/${experimentId}/metadata`), {
    referenceStartTime: now
  });
  return now;
}

export async function endExperiment(experimentId, deviceId, { markIncomplete = false } = {}) {
  const { db } = await getFirebaseClients();
  const expSnap = await get(ref(db, `experiments/${experimentId}`));
  const exp = expSnap.val();
  if (!exp || !exp.metadata) {
    throw new Error('Data eksperimen tidak ditemukan.');
  }

  const now = Date.now();
  const evaluated = evaluateExperimentSamples(exp.metadata, exp.samples);
  const nextStatus =
    markIncomplete || !evaluated.completeness.complete ? 'INCOMPLETE' : 'COMPLETED';

  await update(ref(db, `experiments/${experimentId}/metadata`), {
    status: nextStatus,
    endedAt: now
  });

  await set(ref(db, `experiments/${experimentId}/results`), evaluated);

  if (deviceId) {
    await update(ref(db, `devices/${deviceId}/metadata`), {
      deviceId,
      activeExperimentId: null
    });
  }

  return { status: nextStatus, evaluated };
}

export async function archiveExperiment(experimentId) {
  const { db } = await getFirebaseClients();
  await update(ref(db, `experiments/${experimentId}/metadata`), {
    status: 'ARCHIVED',
    archivedAt: Date.now()
  });
}
