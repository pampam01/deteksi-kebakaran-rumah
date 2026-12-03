export const DEFAULT_FUSION_CONFIG = Object.freeze({
  mq2ThresholdOn: 1600,
  mq2ThresholdOff: 1200,
  tempThresholdOn: 45.0,
  tempThresholdOff: 38.0,
  includeTemperature: false,
  checkDurationMs: 3000,
  alarmReleaseDurationMs: 5000,
  minActiveIndicators: 2,
  warmupMs: 30000,
  configVersion: 'calibration-v1'
});

/**
 * Overflow-safe 32-bit unsigned elapsed millisecond helper (mirrors C++ uint32_t subtraction).
 */
export function elapsedUint32(nowMs, startMs) {
  return (nowMs - startMs) >>> 0;
}

export class FusionStateMachine {
  constructor(config = {}) {
    this.config = { ...DEFAULT_FUSION_CONFIG, ...config };
    this.state = 'NORMAL';
    this.stateEnteredMs = 0;
    this.fusionMetStartMs = null;
    this.alarmActivatedMs = null;
    this.safeClearStartMs = null;
    this.mq2Active = false;
    this.tempActive = false;
    this.prevAnyFault = false;
  }

  reset(nowMs = 0) {
    this.state = 'NORMAL';
    this.stateEnteredMs = nowMs >>> 0;
    this.fusionMetStartMs = null;
    this.alarmActivatedMs = null;
    this.safeClearStartMs = null;
    this.mq2Active = false;
    this.tempActive = false;
    this.prevAnyFault = false;
  }

  evaluate(sample, nowMsInput) {
    const nowMs = nowMsInput >>> 0;
    const prevState = this.state;

    const mq2Valid = Boolean(sample.mq2Valid);
    const dht22Valid =
      Boolean(sample.dht22Valid) &&
      typeof sample.temperature === 'number' &&
      Number.isFinite(sample.temperature) &&
      typeof sample.humidity === 'number' &&
      Number.isFinite(sample.humidity);
    const flameValid = Boolean(sample.flameValid);
    const mq2WarmedUp = sample.mq2WarmedUp !== false;

    if (mq2Valid && mq2WarmedUp && typeof sample.mq2 === 'number' && Number.isFinite(sample.mq2)) {
      if (!this.mq2Active && sample.mq2 >= this.config.mq2ThresholdOn) {
        this.mq2Active = true;
      } else if (this.mq2Active && sample.mq2 <= this.config.mq2ThresholdOff) {
        this.mq2Active = false;
      }
    } else {
      this.mq2Active = false;
    }

    if (dht22Valid) {
      if (!this.tempActive && sample.temperature >= this.config.tempThresholdOn) {
        this.tempActive = true;
      } else if (this.tempActive && sample.temperature <= this.config.tempThresholdOff) {
        this.tempActive = false;
      }
    } else {
      this.tempActive = false;
    }

    const flameActive = flameValid && Boolean(sample.flame);
    const orActive = this.mq2Active || this.tempActive || flameActive;
    const includeTemp = Boolean(this.config.includeTemperature);
    const fusionCandidateActive = this.mq2Active || flameActive || (includeTemp && this.tempActive);
    const activeCount =
      (this.mq2Active ? 1 : 0) +
      (flameActive ? 1 : 0) +
      (includeTemp && this.tempActive ? 1 : 0);
    const fusionMet = activeCount >= this.config.minActiveIndicators;

    if (this.state === 'NORMAL') {
      if (fusionCandidateActive) {
        this.state = 'CHECKING';
        this.stateEnteredMs = nowMs;
        this.fusionMetStartMs = fusionMet ? nowMs : null;
      }
    } else if (this.state === 'CHECKING') {
      if (!fusionCandidateActive) {
        this.state = 'NORMAL';
        this.stateEnteredMs = nowMs;
        this.fusionMetStartMs = null;
      } else if (fusionMet) {
        if (this.fusionMetStartMs === null) {
          this.fusionMetStartMs = nowMs;
        } else if (elapsedUint32(nowMs, this.fusionMetStartMs) >= this.config.checkDurationMs) {
          this.state = 'ALARM';
          this.stateEnteredMs = nowMs;
          this.alarmActivatedMs = nowMs;
          this.fusionMetStartMs = null;
          this.safeClearStartMs = null;
        }
      } else {
        this.fusionMetStartMs = null;
      }
    } else if (this.state === 'ALARM') {
      if (!fusionMet) {
        if (this.safeClearStartMs === null) {
          this.safeClearStartMs = nowMs;
        } else if (elapsedUint32(nowMs, this.safeClearStartMs) >= this.config.alarmReleaseDurationMs) {
          this.state = fusionCandidateActive ? 'CHECKING' : 'NORMAL';
          this.stateEnteredMs = nowMs;
          this.safeClearStartMs = null;
        }
      } else {
        this.safeClearStartMs = null;
      }
    }

    const anySensorFault = !mq2Valid || !dht22Valid || !flameValid;
    const faultChanged = anySensorFault !== this.prevAnyFault;
    this.prevAnyFault = anySensorFault;

    const buzzer = this.state === 'ALARM';

    return {
      status: this.state,
      previousStatus: prevState,
      stateChanged: this.state !== prevState,
      faultChanged,
      anySensorFault,
      buzzer,
      alarmActivatedMs: this.alarmActivatedMs,
      sensorValid: {
        mq2: mq2Valid,
        dht22: dht22Valid,
        flame: flameValid
      },
      decisions: {
        mq2: this.mq2Active,
        temperature: this.tempActive,
        flame: flameActive,
        or: orActive,
        fusion: buzzer
      }
    };
  }
}
