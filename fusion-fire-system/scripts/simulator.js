import { loadLocalEnv } from './load-env.js';
loadLocalEnv();

import { rtdbGet, rtdbPatch } from './rtdb-rest.js';
import { FusionStateMachine } from '../server/fusion-engine.js';
import { getWibDateKey } from '../server/validation.js';

const SCENARIOS = [
  'normal',
  'temp_rising',
  'mq2_rising',
  'flame_detected',
  'checking',
  'alarm',
  'sensor_failure',
  'offline'
];

function parseCliArgs() {
  const args = process.argv.slice(2);
  let scenario = process.env.SIMULATOR_SCENARIO || 'normal';
  let deviceId = process.env.SIMULATOR_DEVICE_ID || 'esp32-sim-001';
  let durationSec = 0;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--scenario' && args[i + 1]) scenario = args[i + 1];
    if (args[i] === '--device' && args[i + 1]) deviceId = args[i + 1];
    if (args[i] === '--duration' && args[i + 1]) durationSec = Number(args[i + 1]) || 0;
  }

  if (!deviceId.includes('sim')) {
    console.warn(`[PERINGATAN] Menambahkan sufiks -sim pada "${deviceId}" agar terpisah dari perangkat fisik.`);
    deviceId = `${deviceId}-sim`;
  }
  if (!SCENARIOS.includes(scenario)) {
    console.error(`[ERROR] Skenario tidak dikenal: ${scenario}. Pilihan: ${SCENARIOS.join(', ')}`);
    process.exit(1);
  }
  return { scenario, deviceId, durationSec };
}

function generateReading(scenario, tick) {
  const jitter = (amp) => (Math.random() - 0.5) * 2 * amp;

  switch (scenario) {
    case 'temp_rising':
      return {
        temperature: Math.min(62, 31 + tick * 2.2 + jitter(0.4)),
        humidity: Math.max(32, 62 - tick * 1.1),
        mq2: Math.round(480 + jitter(30)),
        flame: false,
        mq2Valid: true,
        dht22Valid: true,
        flameValid: true
      };
    case 'mq2_rising':
      return {
        temperature: 30.2 + jitter(0.3),
        humidity: 60.5 + jitter(1.0),
        mq2: Math.min(2800, 600 + tick * 180 + Math.round(jitter(25))),
        flame: false,
        mq2Valid: true,
        dht22Valid: true,
        flameValid: true
      };
    case 'flame_detected':
      return {
        temperature: 33.4 + jitter(0.3),
        humidity: 58.0 + jitter(0.8),
        mq2: Math.round(520 + jitter(25)),
        flame: true,
        mq2Valid: true,
        dht22Valid: true,
        flameValid: true
      };
    case 'checking':
      return {
        temperature: 47.2 + jitter(0.4),
        humidity: 44.0 + jitter(0.8),
        mq2: Math.round(1780 + jitter(40)),
        flame: false,
        mq2Valid: true,
        dht22Valid: true,
        flameValid: true
      };
    case 'alarm':
      return {
        temperature: 56.8 + jitter(0.6),
        humidity: 36.2 + jitter(0.8),
        mq2: Math.round(2450 + jitter(60)),
        flame: true,
        mq2Valid: true,
        dht22Valid: true,
        flameValid: true
      };
    case 'sensor_failure':
      return {
        temperature: Number.NaN,
        humidity: Number.NaN,
        mq2: 4094,
        flame: false,
        mq2Valid: false,
        dht22Valid: false,
        flameValid: true
      };
    case 'normal':
    default:
      return {
        temperature: 29.5 + jitter(0.4),
        humidity: 64.0 + jitter(1.2),
        mq2: Math.round(430 + jitter(20)),
        flame: false,
        mq2Valid: true,
        dht22Valid: true,
        flameValid: true
      };
  }
}

async function main() {
  const { scenario, deviceId, durationSec } = parseCliArgs();
  const fsm = new FusionStateMachine();

  await rtdbPatch(`devices/${deviceId}/metadata`, {
    deviceId,
    label: `Simulator (${scenario})`,
    isSimulator: true,
    configVersion: 'calibration-v1'
  });

  if (scenario === 'offline') {
    console.log(`[SIMULATOR] Perangkat ${deviceId} diset ke skenario OFFLINE (tidak mengirim heartbeat/live).`);
    return;
  }

  let sequence = 0;
  let tick = 0;
  let lastHistoryWriteMs = 0;
  const startedAt = Date.now();

  console.log(`[SIMULATOR] Menjalankan "${deviceId}" skenario="${scenario}" (Ctrl+C untuk berhenti)`);

  const timer = setInterval(async () => {
    const now = Date.now();
    if (durationSec > 0 && now - startedAt >= durationSec * 1000) {
      clearInterval(timer);
      console.log('[SIMULATOR] Durasi selesai.');
      process.exit(0);
    }

    tick += 1;
    sequence += 1;
    const sample = generateReading(scenario, tick);
    const evaluated = fsm.evaluate(sample, now - startedAt);

    const payload = {
      deviceId,
      temperature: Number.isFinite(sample.temperature) ? Number(sample.temperature.toFixed(2)) : 0,
      humidity: Number.isFinite(sample.humidity) ? Number(sample.humidity.toFixed(2)) : 0,
      mq2: Math.max(0, Math.min(4095, Math.round(sample.mq2))),
      flameAdc: sample.flame ? Math.round(680 + Math.random() * 140) : Math.round(3300 + Math.random() * 200),
      flame: Boolean(sample.flame),
      status: evaluated.status,
      buzzer: evaluated.buzzer,
      sensorValid: evaluated.sensorValid,
      decisions: evaluated.decisions,
      timestamp: now,
      sequence,
      configVersion: 'calibration-v1'
    };

    const dateKey = getWibDateKey(now);
    const updates = {};
    updates[`devices/${deviceId}/live`] = payload;
    updates[`devices/${deviceId}/heartbeat`] = {
      deviceId,
      lastSeen: { '.sv': 'timestamp' },
      uptimeMs: now - startedAt,
      freeHeap: 214500,
      minFreeHeap: 198200,
      rssi: -52,
      ntpSynced: true,
      configVersion: 'calibration-v1',
      isSimulator: true
    };

    if (evaluated.stateChanged || evaluated.faultChanged || now - lastHistoryWriteMs >= 60000) {
      lastHistoryWriteMs = now;
      updates[`devices/${deviceId}/history/${dateKey}/${now}_${sequence}`] = payload;
    }

    const activeExpId = await rtdbGet(`devices/${deviceId}/metadata/activeExperimentId`);
    if (activeExpId) {
      updates[`experiments/${activeExpId}/samples/${deviceId}_${String(sequence).padStart(8, '0')}`] = {
        ...payload,
        experimentId: activeExpId
      };
    }

    await rtdbPatch('', updates);
    console.log(
      `[SIM #${sequence}] T=${payload.temperature}°C H=${payload.humidity}% MQ2=${payload.mq2} Flame=${payload.flame} => ${payload.status} (Buzzer=${payload.buzzer})`
    );
  }, 2000);
}

main().catch((err) => {
  console.error('[SIMULATOR ERROR]', err?.message || err);
  process.exit(1);
});
