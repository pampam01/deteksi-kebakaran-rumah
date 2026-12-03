#ifndef CONFIG_H
#define CONFIG_H

#include <Arduino.h>

// ============================================================================
// FUSION - ESP32 Fire Detection & Multi-Sensor Fusion Configuration
// ============================================================================

// Frozen identifier for research traceability
#define DEVICE_ID "esp32-001"
#define CONFIG_VERSION "calibration-v1"
#define FUSION_FW_VERSION "v2.3-fast-keepalive"

// Hardware Pinout (ESP32 DevKit V1 - ADC1 only for Wi-Fi compatibility)
#define PIN_MQ2_ADC        32    // ADC1_CH4 (safe during Wi-Fi TX; use divider if 5V AO > 3.3V)
#define PIN_DHT22          33    // Digital GPIO with 4.7k-10k pull-up to 3.3V
#define PIN_FLAME_ADC      35    // ADC1_CH7 (input-only analog pin for Flame AO; use divider if 5V AO > 3.3V)
#define PIN_BUZZER         23    // Output GPIO driving buzzer via NPN/MOSFET transistor

// Analog Flame sensor configuration (standard IR photodiode AO drops voltage when flame detected)
// Measured on hardware: idle ~4095, flame ~250-1500
#define FLAME_ANALOG_ACTIVE_LOW true
#define FLAME_THRESHOLD_ON      2200  // Active when ADC <= 2200 (if active-low) or >= 2200 (if active-high)
#define FLAME_THRESHOLD_OFF     2800  // Hysteresis release threshold
#define FLAME_DEBOUNCE_MS       80UL

// Preliminary Candidate Thresholds (MUST be verified via preliminary calibration trials)
#define MQ2_THRESHOLD_ON   1600  // Raw 12-bit ADC (0-4095), NOT ppm
#define MQ2_THRESHOLD_OFF  1200  // Hysteresis release threshold
#define TEMP_THRESHOLD_ON  45.0f // Degrees Celsius
#define TEMP_THRESHOLD_OFF 38.0f // Hysteresis release threshold

// Sensor Warm-up & Validity Guards
// Note: 4095 is valid full-scale gas saturation on ESP32 ADC, NOT a sensor fault.
#define MQ2_WARMUP_MS            15000UL
#define MQ2_ADC_MIN_VALID        5
#define MQ2_ADC_MAX_VALID        4095
#define SENSOR_FAULT_CONSECUTIVE 5

// Multi-Sensor Fusion Finite State Machine Timing
// DHT22 temperature has slow thermal response, so it is logged as context & baseline
// but excluded from the fast fusion trigger (MQ-2 + Flame).
#define FUSION_INCLUDE_TEMPERATURE   0
#define FUSION_MIN_ACTIVE_INDICATORS 2      // Candidate rule: >= 2 active fusion indicators (MQ-2 + Flame)
#define CHECK_DURATION_MS            1500UL // Continuous confirmation before ALARM (responsive 1.5s)
#define ALARM_RELEASE_DURATION_MS    3000UL // Continuous safe state before releasing ALARM

// Non-blocking Loop & Change-Driven Telemetry Intervals
#define SAMPLE_INTERVAL_MS              100UL
#define DHT_MIN_READ_INTERVAL_MS        2000UL
#define LIVE_MIN_CHANGE_INTERVAL_MS     150UL   // Stream fast changes cleanly without flooding
#define LIVE_IDLE_HEARTBEAT_INTERVAL_MS 30000UL // Idle refresh if no sensor changed for 30s
#define HISTORY_INTERVAL_MS             60000UL
#define HEARTBEAT_INTERVAL_MS           20000UL
#define EXPERIMENT_POLL_INTERVAL_MS     30000UL
#define EXPERIMENT_SAMPLE_INTERVAL_MS   1000UL
#define NON_CRITICAL_EVENT_LIMIT_MS     10000UL

// Delta thresholds for change-driven live telemetry
#define MQ2_SEND_DELTA                  30
#define FLAME_SEND_DELTA                50
#define MQ2_URGENT_DELTA                100   // Bypass cooldown on sharp gas rise/drop
#define FLAME_URGENT_DELTA              150   // Bypass cooldown on sharp flame rise/drop
#define TEMP_SEND_DELTA                 0.4f
#define HUM_SEND_DELTA                  2.0f

// Wi-Fi & Retry Backoff
#define WIFI_BACKOFF_INITIAL_MS 1000UL
#define WIFI_BACKOFF_MAX_MS     60000UL
#define HTTP_TIMEOUT_MS         10000

// Watchdog & Memory Safety
#define WDT_TIMEOUT_SECONDS     30
#define OFFLINE_QUEUE_CAPACITY  16

// NTP Configuration (UTC+7 / Asia/Jakarta)
#define NTP_SERVER_1 "pool.ntp.org"
#define NTP_SERVER_2 "time.google.com"
#define WIB_GMT_OFFSET_SEC 25200L
#define WIB_DST_OFFSET_SEC 0L

#endif
