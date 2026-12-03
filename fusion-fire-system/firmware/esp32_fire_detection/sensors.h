#ifndef SENSORS_H
#define SENSORS_H

#include <Arduino.h>

struct SensorSnapshot {
  float temperature;
  float humidity;
  int mq2Adc;
  int flameAdc;
  bool flameDetected;
  bool mq2Valid;
  bool dht22Valid;
  bool flameValid;
  bool mq2WarmedUp;
  uint32_t capturedAtMs;
};

void sensorsInit();
SensorSnapshot sensorsRead(uint32_t nowMs);

#endif
