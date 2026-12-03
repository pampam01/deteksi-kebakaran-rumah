#include "fusion.h"
#include "config.h"

static FusionState currentState = FUSION_NORMAL;
static uint32_t stateEnteredMs = 0;
static uint32_t fusionMetStartMs = 0;
static uint32_t alarmActivatedMs = 0;
static uint32_t safeClearStartMs = 0;

static bool mq2Active = false;
static bool tempActive = false;
static bool prevAnyFault = false;

void fusionInit() {
  currentState = FUSION_NORMAL;
  stateEnteredMs = millis();
  fusionMetStartMs = 0;
  alarmActivatedMs = 0;
  safeClearStartMs = 0;
  mq2Active = false;
  tempActive = false;
  prevAnyFault = false;
}

const char* fusionStateToString(FusionState state) {
  switch (state) {
    case FUSION_ALARM:
      return "ALARM";
    case FUSION_CHECKING:
      return "CHECKING";
    case FUSION_NORMAL:
    default:
      return "NORMAL";
  }
}

FusionOutput fusionEvaluate(const SensorSnapshot& snap, uint32_t nowMs) {
  FusionState prevState = currentState;

  // Hysteresis for MQ-2 (only active if valid and warmed up)
  if (snap.mq2Valid && snap.mq2WarmedUp) {
    if (!mq2Active && snap.mq2Adc >= MQ2_THRESHOLD_ON) {
      mq2Active = true;
    } else if (mq2Active && snap.mq2Adc <= MQ2_THRESHOLD_OFF) {
      mq2Active = false;
    }
  } else {
    mq2Active = false;
  }

  // Hysteresis for Temperature (only active if DHT22 valid)
  if (snap.dht22Valid) {
    if (!tempActive && snap.temperature >= TEMP_THRESHOLD_ON) {
      tempActive = true;
    } else if (tempActive && snap.temperature <= TEMP_THRESHOLD_OFF) {
      tempActive = false;
    }
  } else {
    tempActive = false;
  }

  bool flameActive = snap.flameValid && snap.flameDetected;
  bool orActive = mq2Active || tempActive || flameActive;

  bool fusionCandidateActive = mq2Active || flameActive || (FUSION_INCLUDE_TEMPERATURE && tempActive);
  uint8_t activeIndicators = (mq2Active ? 1 : 0) + (flameActive ? 1 : 0) +
                             ((FUSION_INCLUDE_TEMPERATURE && tempActive) ? 1 : 0);
  bool fusionConditionMet = (activeIndicators >= FUSION_MIN_ACTIVE_INDICATORS);

  // Finite State Machine with overflow-safe millis() elapsed time
  switch (currentState) {
    case FUSION_NORMAL:
      if (fusionCandidateActive) {
        currentState = FUSION_CHECKING;
        stateEnteredMs = nowMs;
        fusionMetStartMs = fusionConditionMet ? nowMs : 0;
      }
      break;

    case FUSION_CHECKING:
      if (!fusionCandidateActive) {
        currentState = FUSION_NORMAL;
        stateEnteredMs = nowMs;
        fusionMetStartMs = 0;
      } else if (fusionConditionMet) {
        if (fusionMetStartMs == 0) {
          fusionMetStartMs = nowMs;
        } else if ((uint32_t)(nowMs - fusionMetStartMs) >= CHECK_DURATION_MS) {
          currentState = FUSION_ALARM;
          stateEnteredMs = nowMs;
          alarmActivatedMs = nowMs;
          fusionMetStartMs = 0;
          safeClearStartMs = 0;
        }
      } else {
        fusionMetStartMs = 0;
      }
      break;

    case FUSION_ALARM:
      if (!fusionConditionMet) {
        if (safeClearStartMs == 0) {
          safeClearStartMs = nowMs;
        } else if ((uint32_t)(nowMs - safeClearStartMs) >= ALARM_RELEASE_DURATION_MS) {
          currentState = fusionCandidateActive ? FUSION_CHECKING : FUSION_NORMAL;
          stateEnteredMs = nowMs;
          safeClearStartMs = 0;
        }
      } else {
        safeClearStartMs = 0;
      }
      break;
  }

  bool anyFault = !snap.mq2Valid || !snap.dht22Valid || !snap.flameValid;
  bool faultChanged = (anyFault != prevAnyFault);
  prevAnyFault = anyFault;

  // Local physical alarm depends strictly on local Fusion FSM, never on Wi-Fi/cloud
  bool buzzerOn = (currentState == FUSION_ALARM);
  digitalWrite(PIN_BUZZER, buzzerOn ? HIGH : LOW);

  FusionOutput out;
  out.state = currentState;
  out.previousState = prevState;
  out.stateChanged = (currentState != prevState);
  out.faultChanged = faultChanged;
  out.anySensorFault = anyFault;
  out.buzzerActive = buzzerOn;
  out.stateEnteredAtMs = stateEnteredMs;
  out.alarmActivatedAtMs = alarmActivatedMs;
  out.decisions.mq2 = mq2Active;
  out.decisions.temperature = tempActive;
  out.decisions.flame = flameActive;
  out.decisions.orLogic = orActive;
  out.decisions.fusion = buzzerOn;
  return out;
}
