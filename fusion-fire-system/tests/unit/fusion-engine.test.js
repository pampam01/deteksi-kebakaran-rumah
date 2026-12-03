import test from 'node:test';
import assert from 'node:assert/strict';
import { elapsedUint32, FusionStateMachine } from '../../server/fusion-engine.js';

function normalSample(overrides = {}) {
  return {
    temperature: 29.5,
    humidity: 62.0,
    mq2: 450,
    flame: false,
    mq2Valid: true,
    dht22Valid: true,
    flameValid: true,
    mq2WarmedUp: true,
    ...overrides
  };
}

test('FusionStateMachine transitions NORMAL -> CHECKING -> ALARM with multi-sensor duration', () => {
  const fsm = new FusionStateMachine();

  const r1 = fsm.evaluate(normalSample(), 1000);
  assert.equal(r1.status, 'NORMAL');
  assert.equal(r1.buzzer, false);

  // Only 1 sensor active (MQ-2) -> enters CHECKING, OR=true, Fusion=false
  const r2 = fsm.evaluate(normalSample({ mq2: 1800 }), 1500);
  assert.equal(r2.status, 'CHECKING');
  assert.equal(r2.decisions.mq2, true);
  assert.equal(r2.decisions.or, true);
  assert.equal(r2.decisions.fusion, false);
  assert.equal(r2.buzzer, false);

  // 2 sensors active (MQ-2 + Flame) for < 3000ms -> remains CHECKING
  const r3 = fsm.evaluate(normalSample({ mq2: 1850, flame: true }), 2000);
  assert.equal(r3.status, 'CHECKING');
  assert.equal(r3.buzzer, false);

  const r4 = fsm.evaluate(normalSample({ mq2: 1850, flame: true }), 4999);
  assert.equal(r4.status, 'CHECKING');

  // Sustained >= 3000ms -> triggers ALARM and buzzer
  const r5 = fsm.evaluate(normalSample({ mq2: 1850, flame: true }), 5000);
  assert.equal(r5.status, 'ALARM');
  assert.equal(r5.stateChanged, true);
  assert.equal(r5.buzzer, true);
  assert.equal(r5.decisions.fusion, true);
});

test('Temperature alone or MQ-2 + Temperature without Flame does not trigger Fusion ALARM when FUSION_INCLUDE_TEMPERATURE is false', () => {
  const fsm = new FusionStateMachine();

  const r1 = fsm.evaluate(normalSample({ temperature: 52.0 }), 1000);
  assert.equal(r1.decisions.temperature, true);
  assert.equal(r1.decisions.or, true);
  assert.equal(r1.status, 'NORMAL');
  assert.equal(r1.buzzer, false);

  const r2 = fsm.evaluate(normalSample({ mq2: 1900, temperature: 52.0, flame: false }), 2000);
  assert.equal(r2.status, 'CHECKING');
  const r3 = fsm.evaluate(normalSample({ mq2: 1900, temperature: 52.0, flame: false }), 7000);
  assert.equal(r3.status, 'CHECKING');
  assert.equal(r3.buzzer, false);
});

test('Hysteresis keeps sensors active between OFF and ON thresholds and releases after ALARM_RELEASE_DURATION_MS', () => {
  const fsm = new FusionStateMachine();

  fsm.evaluate(normalSample({ mq2: 1700, flame: true }), 1000);
  fsm.evaluate(normalSample({ mq2: 1700, flame: true }), 4500);
  assert.equal(fsm.state, 'ALARM');

  // Drop MQ-2 slightly below ON threshold (1350 > 1200) while flame still active -> hysteresis keeps ALARM
  const rHyst = fsm.evaluate(normalSample({ mq2: 1350, flame: true }), 11000);
  assert.equal(rHyst.decisions.mq2, true);
  assert.equal(rHyst.decisions.flame, true);
  assert.equal(rHyst.status, 'ALARM');

  // Drop below OFF thresholds: starts release countdown (5000ms)
  const rClear1 = fsm.evaluate(normalSample({ mq2: 1000, flame: false }), 12000);
  assert.equal(rClear1.status, 'ALARM');

  const rClear2 = fsm.evaluate(normalSample({ mq2: 1000, flame: false }), 16999);
  assert.equal(rClear2.status, 'ALARM');

  const rClear3 = fsm.evaluate(normalSample({ mq2: 1000, flame: false }), 17000);
  assert.equal(rClear3.status, 'NORMAL');
  assert.equal(rClear3.buzzer, false);
});

test('32-bit millis() wraparound works accurately across 0xFFFFFFFF boundary', () => {
  const start = 0xffffff00;
  const after = 0x00001000;
  assert.equal(elapsedUint32(after, start), 4352);

  const fsm = new FusionStateMachine();
  fsm.evaluate(normalSample({ mq2: 1900, flame: true }), 0xfffff800);
  assert.equal(fsm.state, 'CHECKING');

  // 3500ms later, wrapped past 32-bit unsigned max
  const wrappedNow = (0xfffff800 + 3500) >>> 0;
  const r = fsm.evaluate(normalSample({ mq2: 1900, flame: true }), wrappedNow);
  assert.equal(r.status, 'ALARM');
  assert.equal(r.buzzer, true);
});

test('Sensor fault and NaN DHT22 are never treated as valid normal readings', () => {
  const fsm = new FusionStateMachine();

  const r = fsm.evaluate(
    normalSample({
      temperature: Number.NaN,
      humidity: Number.NaN,
      dht22Valid: false,
      mq2: 4095,
      mq2Valid: false
    }),
    1000
  );

  assert.equal(r.anySensorFault, true);
  assert.equal(r.faultChanged, true);
  assert.equal(r.sensorValid.dht22, false);
  assert.equal(r.sensorValid.mq2, false);
  assert.equal(r.decisions.mq2, false);
  assert.equal(r.decisions.temperature, false);
});

test('MQ-2 warm-up guard suppresses false MQ-2 activation before warm-up completes', () => {
  const fsm = new FusionStateMachine();
  const r = fsm.evaluate(normalSample({ mq2: 2600, mq2WarmedUp: false }), 1000);
  assert.equal(r.decisions.mq2, false);
  assert.equal(r.status, 'NORMAL');
});
