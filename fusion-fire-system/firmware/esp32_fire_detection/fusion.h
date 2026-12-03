#ifndef FUSION_H
#define FUSION_H

#include "sensors.h"
#include <Arduino.h>

enum FusionState : uint8_t {
  FUSION_NORMAL = 0,
  FUSION_CHECKING = 1,
  FUSION_ALARM = 2
};

struct BaselineDecisions {
  bool mq2;
  bool temperature;
  bool flame;
  bool orLogic;
  bool fusion;
};

struct FusionOutput {
  FusionState state;
  FusionState previousState;
  bool stateChanged;
  bool faultChanged;
  bool anySensorFault;
  bool buzzerActive;
  uint32_t stateEnteredAtMs;
  uint32_t alarmActivatedAtMs;
  BaselineDecisions decisions;
};

void fusionInit();
FusionOutput fusionEvaluate(const SensorSnapshot& snap, uint32_t nowMs);
const char* fusionStateToString(FusionState state);

#endif
