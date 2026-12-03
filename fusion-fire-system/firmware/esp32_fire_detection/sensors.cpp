#include "sensors.h"
#include "config.h"
#include <DHT.h>

static DHT dht(PIN_DHT22, DHT22);

static uint32_t bootTimeMs = 0;
static uint32_t lastDhtReadMs = 0;
static float cachedTemp = NAN;
static float cachedHum = NAN;
static uint8_t dhtConsecutiveErrors = 0;
static uint8_t mq2ConsecutiveErrors = 0;

static bool flameCandidateState = false;
static bool debouncedFlame = false;
static uint32_t lastFlameChangeMs = 0;

void sensorsInit() {
  bootTimeMs = millis();
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_MQ2_ADC, ADC_11db);
  analogSetPinAttenuation(PIN_FLAME_ADC, ADC_11db);

  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);

  dht.begin();
}

static int readMedianAdc(uint8_t pin) {
  int samples[5];
  for (int i = 0; i < 5; i++) {
    samples[i] = analogRead(pin);
  }
  for (int i = 1; i < 5; i++) {
    int key = samples[i];
    int j = i - 1;
    while (j >= 0 && samples[j] > key) {
      samples[j + 1] = samples[j];
      j--;
    }
    samples[j + 1] = key;
  }
  return samples[2];
}

static bool evaluateFlameAnalogHysteresis(int adc, bool currentlyActive) {
  if (FLAME_ANALOG_ACTIVE_LOW) {
    if (!currentlyActive && adc <= FLAME_THRESHOLD_ON) return true;
    if (currentlyActive && adc >= FLAME_THRESHOLD_OFF) return false;
    return currentlyActive;
  }
  if (!currentlyActive && adc >= FLAME_THRESHOLD_ON) return true;
  if (currentlyActive && adc <= FLAME_THRESHOLD_OFF) return false;
  return currentlyActive;
}

SensorSnapshot sensorsRead(uint32_t nowMs) {
  SensorSnapshot snap;
  snap.capturedAtMs = nowMs;

  // 1. MQ-2 ADC1 reading + warm-up + electrical fault guard
  snap.mq2WarmedUp = (uint32_t)(nowMs - bootTimeMs) >= MQ2_WARMUP_MS;
  int mq2Adc = readMedianAdc(PIN_MQ2_ADC);
  snap.mq2Adc = mq2Adc;
  if (mq2Adc < MQ2_ADC_MIN_VALID || mq2Adc > MQ2_ADC_MAX_VALID) {
    if (mq2ConsecutiveErrors < 255) mq2ConsecutiveErrors++;
  } else {
    mq2ConsecutiveErrors = 0;
  }
  snap.mq2Valid = (mq2ConsecutiveErrors < SENSOR_FAULT_CONSECUTIVE);

  // 2. DHT22 reading (respecting 2s minimum hardware sampling interval)
  if ((uint32_t)(nowMs - lastDhtReadMs) >= DHT_MIN_READ_INTERVAL_MS || lastDhtReadMs == 0) {
    lastDhtReadMs = nowMs;
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (isnan(t) || isnan(h) || t < -40.0f || t > 85.0f || h < 0.0f || h > 100.0f) {
      if (dhtConsecutiveErrors < 255) dhtConsecutiveErrors++;
    } else {
      dhtConsecutiveErrors = 0;
      cachedTemp = t;
      cachedHum = h;
    }
  }
  snap.temperature = cachedTemp;
  snap.humidity = cachedHum;
  snap.dht22Valid = (dhtConsecutiveErrors < SENSOR_FAULT_CONSECUTIVE) && !isnan(cachedTemp) && !isnan(cachedHum);

  // 3. IR Flame analog ADC1 reading with hysteresis + non-blocking debounce
  int flameAdc = readMedianAdc(PIN_FLAME_ADC);
  snap.flameAdc = flameAdc;
  bool nextCandidate = evaluateFlameAnalogHysteresis(flameAdc, flameCandidateState);
  if (nextCandidate != flameCandidateState) {
    flameCandidateState = nextCandidate;
    lastFlameChangeMs = nowMs;
  }
  // If state stays stable past debounce (or first transition after long idle), latch cleanly
  if ((uint32_t)(nowMs - lastFlameChangeMs) >= FLAME_DEBOUNCE_MS) {
    debouncedFlame = flameCandidateState;
  }
  snap.flameDetected = debouncedFlame;
  snap.flameValid = (flameAdc >= 0 && flameAdc <= 4095);

  return snap;
}
