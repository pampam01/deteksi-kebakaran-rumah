#include <Arduino.h>
#include <ESP.h>
#include <WiFi.h>
#include <math.h>
#include <stdlib.h>

#include "comms.h"
#include "config.h"
#include "fusion.h"
#include "sensors.h"

static uint32_t lastSampleMs = 0;
static uint32_t lastLiveSendMs = 0;
static uint32_t lastSerialLogMs = 0;
static uint32_t lastHistorySendMs = 0;
static uint32_t lastHeartbeatMs = 0;
static uint32_t lastExperimentSampleMs = 0;
static uint32_t lastNonCriticalEventMs = 0;

static uint32_t sequenceCounter = 0;
static char activeExperimentId[64] = {0};

// Last-sent state for delta/change-driven live publishing
static bool hasSentLiveOnce = false;
static int lastSentMq2Adc = -1;
static int lastSentFlameAdc = -1;
static bool lastSentFlameDetected = false;
static bool lastSentMq2Decision = false;
static bool lastSentTempDecision = false;
static bool lastSentBuzzer = false;
static FusionState lastSentState = FUSION_NORMAL;
static bool lastSentAnyFault = false;
static float lastSentTemp = NAN;
static float lastSentHum = NAN;

// Static JSON/path buffers (never placed on loopTask stack)
static char liveJsonBuf[512];
static char eventJsonBuf[256];
static char hbJsonBuf[320];
static char pathBuf[128];

static void buildTelemetryJson(
    char* outBuf,
    size_t outSize,
    const SensorSnapshot& snap,
    const FusionOutput& fusion,
    uint64_t epochMs,
    uint32_t seq,
    const char* expId,
    bool allowServerTimestamp) {
  float safeTemp = isnan(snap.temperature) ? 0.0f : snap.temperature;
  float safeHum = isnan(snap.humidity) ? 0.0f : snap.humidity;

  char tsExpr[32];
  if (epochMs > 0) {
    snprintf(tsExpr, sizeof(tsExpr), "%llu", (unsigned long long)epochMs);
  } else if (allowServerTimestamp) {
    snprintf(tsExpr, sizeof(tsExpr), "{\".sv\":\"timestamp\"}");
  } else {
    snprintf(tsExpr, sizeof(tsExpr), "0");
  }

  if (expId && expId[0] != '\0') {
    snprintf(
        outBuf, outSize,
        "{\"deviceId\":\"%s\",\"experimentId\":\"%s\",\"temperature\":%.1f,\"humidity\":%.1f,"
        "\"mq2\":%d,\"flameAdc\":%d,\"flame\":%s,\"status\":\"%s\",\"buzzer\":%s,"
        "\"sensorValid\":{\"mq2\":%s,\"dht22\":%s,\"flame\":%s},"
        "\"decisions\":{\"mq2\":%s,\"temperature\":%s,\"flame\":%s,\"or\":%s,\"fusion\":%s},"
        "\"timestamp\":%s,\"sequence\":%lu,\"configVersion\":\"%s\"}",
        DEVICE_ID, expId, safeTemp, safeHum,
        snap.mq2Adc,
        snap.flameAdc,
        snap.flameDetected ? "true" : "false",
        fusionStateToString(fusion.state),
        fusion.buzzerActive ? "true" : "false",
        snap.mq2Valid ? "true" : "false",
        snap.dht22Valid ? "true" : "false",
        snap.flameValid ? "true" : "false",
        fusion.decisions.mq2 ? "true" : "false",
        fusion.decisions.temperature ? "true" : "false",
        fusion.decisions.flame ? "true" : "false",
        fusion.decisions.orLogic ? "true" : "false",
        fusion.decisions.fusion ? "true" : "false",
        tsExpr,
        (unsigned long)seq,
        CONFIG_VERSION);
  } else {
    snprintf(
        outBuf, outSize,
        "{\"deviceId\":\"%s\",\"temperature\":%.1f,\"humidity\":%.1f,"
        "\"mq2\":%d,\"flameAdc\":%d,\"flame\":%s,\"status\":\"%s\",\"buzzer\":%s,"
        "\"sensorValid\":{\"mq2\":%s,\"dht22\":%s,\"flame\":%s},"
        "\"decisions\":{\"mq2\":%s,\"temperature\":%s,\"flame\":%s,\"or\":%s,\"fusion\":%s},"
        "\"timestamp\":%s,\"sequence\":%lu,\"configVersion\":\"%s\"}",
        DEVICE_ID, safeTemp, safeHum,
        snap.mq2Adc,
        snap.flameAdc,
        snap.flameDetected ? "true" : "false",
        fusionStateToString(fusion.state),
        fusion.buzzerActive ? "true" : "false",
        snap.mq2Valid ? "true" : "false",
        snap.dht22Valid ? "true" : "false",
        snap.flameValid ? "true" : "false",
        fusion.decisions.mq2 ? "true" : "false",
        fusion.decisions.temperature ? "true" : "false",
        fusion.decisions.flame ? "true" : "false",
        fusion.decisions.orLogic ? "true" : "false",
        fusion.decisions.fusion ? "true" : "false",
        tsExpr,
        (unsigned long)seq,
        CONFIG_VERSION);
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);

  sensorsInit();
  fusionInit();
  networkInit();

  Serial.print(F("[FUSION] Firmware "));
  Serial.print(F(FUSION_FW_VERSION));
  Serial.print(F(" initialized (Core 1: sensors/fusion, Core 0: Keep-Alive sync) heap="));
  Serial.println(ESP.getFreeHeap());
}

void loop() {
  uint32_t nowMs = millis();

  if ((uint32_t)(nowMs - lastSampleMs) < SAMPLE_INTERVAL_MS) {
    delay(10);
    return;
  }
  lastSampleMs = nowMs;
  sequenceCounter++;

  SensorSnapshot snap = sensorsRead(nowMs);
  FusionOutput fusion = fusionEvaluate(snap, nowMs);

  networkGetActiveExperimentCopy(activeExperimentId, sizeof(activeExperimentId));
  uint64_t epochMs = networkGetEpochMs();
  bool ntpOk = networkIsNtpSynced() && epochMs > 0;

  // Detect discrete state transitions & sharp value jumps vs minor settling deltas
  int mq2Diff = abs(snap.mq2Adc - lastSentMq2Adc);
  int flameDiff = abs(snap.flameAdc - lastSentFlameAdc);

  bool criticalChange = fusion.stateChanged || fusion.faultChanged;
  bool urgentChange = !hasSentLiveOnce ||
                      criticalChange ||
                      (fusion.state != lastSentState) ||
                      (fusion.anySensorFault != lastSentAnyFault) ||
                      (snap.flameDetected != lastSentFlameDetected) ||
                      (fusion.buzzerActive != lastSentBuzzer) ||
                      (fusion.decisions.mq2 != lastSentMq2Decision) ||
                      (fusion.decisions.temperature != lastSentTempDecision) ||
                      (mq2Diff >= MQ2_URGENT_DELTA) ||
                      (flameDiff >= FLAME_URGENT_DELTA);

  bool analogChanged =
      (mq2Diff >= MQ2_SEND_DELTA) ||
      (flameDiff >= FLAME_SEND_DELTA) ||
      (snap.dht22Valid && (isnan(lastSentTemp) || fabsf(snap.temperature - lastSentTemp) >= TEMP_SEND_DELTA)) ||
      (snap.dht22Valid && (isnan(lastSentHum) || fabsf(snap.humidity - lastSentHum) >= HUM_SEND_DELTA));

  bool minDeltaElapsed = (uint32_t)(nowMs - lastLiveSendMs) >= LIVE_MIN_CHANGE_INTERVAL_MS;
  bool idleRefresh = (uint32_t)(nowMs - lastLiveSendMs) >= LIVE_IDLE_HEARTBEAT_INTERVAL_MS;

  bool shouldPublishLive = urgentChange || (analogChanged && minDeltaElapsed) || idleRefresh;

  // Print serial diagnostic on state change or every 2s so operator can compare HW vs Web immediately
  if (urgentChange || (uint32_t)(nowMs - lastSerialLogMs) >= 2000UL) {
    lastSerialLogMs = nowMs;
    Serial.printf("[SENSOR] MQ2=%d(%s) FlameADC=%d(%s) Temp=%.1fC | State=%s Buzzer=%s | TX=%s WiFi=%s Heap=%lu\n",
                  snap.mq2Adc, snap.mq2Valid ? (fusion.decisions.mq2 ? "GAS" : "OK") : "FAULT",
                  snap.flameAdc, snap.flameValid ? (snap.flameDetected ? "API!" : "OK") : "FAULT",
                  isnan(snap.temperature) ? 0.0f : snap.temperature,
                  fusionStateToString(fusion.state),
                  fusion.buzzerActive ? "ON" : "OFF",
                  shouldPublishLive ? (urgentChange ? "URGENT" : "DELTA") : "SKIP",
                  networkIsWifiConnected() ? "OK" : "WAIT",
                  (unsigned long)ESP.getFreeHeap());
  }

  // 1. Layer A: Live overwrite node (/devices/{id}/live) — ONLY sent on change or idle keep-alive
  if (shouldPublishLive) {
    lastLiveSendMs = nowMs;
    hasSentLiveOnce = true;
    lastSentMq2Adc = snap.mq2Adc;
    lastSentFlameAdc = snap.flameAdc;
    lastSentFlameDetected = snap.flameDetected;
    lastSentMq2Decision = fusion.decisions.mq2;
    lastSentTempDecision = fusion.decisions.temperature;
    lastSentBuzzer = fusion.buzzerActive;
    lastSentState = fusion.state;
    lastSentAnyFault = fusion.anySensorFault;
    if (snap.dht22Valid) {
      lastSentTemp = snap.temperature;
      lastSentHum = snap.humidity;
    }

    buildTelemetryJson(liveJsonBuf, sizeof(liveJsonBuf), snap, fusion, epochMs, sequenceCounter, activeExperimentId, true);
    networkSubmitLive(liveJsonBuf, urgentChange);
  }

  // Only build strict numeric-timestamp JSON for History/Experiment when NTP is synced
  bool needRecordedPayload =
      ntpOk &&
      ((criticalChange || (uint32_t)(nowMs - lastHistorySendMs) >= HISTORY_INTERVAL_MS) ||
       (activeExperimentId[0] != '\0' &&
        (criticalChange || (uint32_t)(nowMs - lastExperimentSampleMs) >= EXPERIMENT_SAMPLE_INTERVAL_MS)));

  if (needRecordedPayload) {
    buildTelemetryJson(liveJsonBuf, sizeof(liveJsonBuf), snap, fusion, epochMs, sequenceCounter, activeExperimentId, false);
  }

  // 2. Layer B: Operational History (/devices/{id}/history/{dateKey}/{recordId})
  if (ntpOk && (criticalChange || (uint32_t)(nowMs - lastHistorySendMs) >= HISTORY_INTERVAL_MS)) {
    lastHistorySendMs = nowMs;
    char dateKey[16];
    networkGetWibDateKey(epochMs, dateKey, sizeof(dateKey));
    snprintf(pathBuf, sizeof(pathBuf), "devices/%s/history/%s/%llu_%lu",
             DEVICE_ID, dateKey, (unsigned long long)epochMs, (unsigned long)sequenceCounter);
    networkQueueWrite(pathBuf, liveJsonBuf);
  }

  // 3. Critical & Rate-Limited Events (/devices/{id}/events/{dateKey}/{eventId})
  if (ntpOk && criticalChange) {
    bool isCritical = (fusion.state == FUSION_ALARM || fusion.previousState == FUSION_ALARM || fusion.faultChanged);
    if (isCritical || (uint32_t)(nowMs - lastNonCriticalEventMs) >= NON_CRITICAL_EVENT_LIMIT_MS) {
      if (!isCritical) lastNonCriticalEventMs = nowMs;
      char dateKey[16];
      networkGetWibDateKey(epochMs, dateKey, sizeof(dateKey));
      snprintf(pathBuf, sizeof(pathBuf), "devices/%s/events/%s/%llu_%lu",
               DEVICE_ID, dateKey, (unsigned long long)epochMs, (unsigned long)sequenceCounter);

      const char* eventType = fusion.faultChanged
          ? (fusion.anySensorFault ? "SENSOR_FAULT" : "SENSOR_RECOVERED")
          : (fusion.state == FUSION_ALARM ? "ALARM_TRIGGERED" : "STATUS_TRANSITION");

      snprintf(eventJsonBuf, sizeof(eventJsonBuf),
               "{\"deviceId\":\"%s\",\"type\":\"%s\",\"status\":\"%s\",\"previousStatus\":\"%s\",\"timestamp\":%llu,\"sequence\":%lu}",
               DEVICE_ID, eventType, fusionStateToString(fusion.state),
               fusionStateToString(fusion.previousState),
               (unsigned long long)epochMs, (unsigned long)sequenceCounter);
      networkQueueWrite(pathBuf, eventJsonBuf);
    }
  }

  // 4. Layer C: Research Dataset deterministic samples when an experiment is running
  if (ntpOk && activeExperimentId[0] != '\0' &&
      (criticalChange || (uint32_t)(nowMs - lastExperimentSampleMs) >= EXPERIMENT_SAMPLE_INTERVAL_MS)) {
    lastExperimentSampleMs = nowMs;
    snprintf(pathBuf, sizeof(pathBuf), "experiments/%s/samples/%s_%08lu",
             activeExperimentId, DEVICE_ID, (unsigned long)sequenceCounter);
    networkQueueWrite(pathBuf, liveJsonBuf);
  }

  // 5. Heartbeat & Heap Telemetry (proves ONLINE even when sensors are unchanged)
  if ((uint32_t)(nowMs - lastHeartbeatMs) >= HEARTBEAT_INTERVAL_MS) {
    lastHeartbeatMs = nowMs;
    snprintf(hbJsonBuf, sizeof(hbJsonBuf),
             "{\"deviceId\":\"%s\",\"lastSeen\":{\".sv\":\"timestamp\"},\"uptimeMs\":%lu,"
             "\"freeHeap\":%lu,\"minFreeHeap\":%lu,\"rssi\":%d,\"ntpSynced\":%s,"
             "\"lostSamples\":%lu,\"queueDepth\":%u,\"configVersion\":\"%s\"}",
             DEVICE_ID,
             (unsigned long)nowMs,
             (unsigned long)ESP.getFreeHeap(),
             (unsigned long)ESP.getMinFreeHeap(),
             networkIsWifiConnected() ? WiFi.RSSI() : -127,
             ntpOk ? "true" : "false",
             (unsigned long)networkGetLostSamples(),
             (unsigned int)networkGetQueueDepth(),
             CONFIG_VERSION);
    networkSubmitHeartbeat(hbJsonBuf);
  }
}
