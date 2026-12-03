#include "comms.h"
#include "config.h"
#include "secrets.h"
#include "storage.h"

#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <time.h>

static SemaphoreHandle_t netMutex = nullptr;
static TaskHandle_t fbSyncTaskHandle = nullptr;
static BoundedOfflineQueue offlineQueue;

static char pendingLiveJson[512] = {0};
static bool hasPendingLive = false;
static bool pendingLiveUrgent = false;

static char pendingHbJson[320] = {0};
static bool hasPendingHb = false;

static char cachedActiveExpId[64] = {0};

static char idToken[1600] = {0};
static char refreshToken[512] = {0};
static char urlBuf[2048] = {0};
static char authBodyBuf[640] = {0};
static char txJsonBuf[512] = {0};
static char txPathBuf[128] = {0};

static uint32_t lastWifiAttemptMs = 0;
static uint32_t currentBackoffMs = WIFI_BACKOFF_INITIAL_MS;
static bool wifiConnecting = false;
static bool wasWifiConnected = false;

static uint32_t tokenObtainedMs = 0;
static uint32_t tokenExpiresInMs = 0;
static uint32_t lastAuthAttemptMs = 0;
static uint32_t lastExperimentPollMs = 0;
static bool firstLiveSentLogged = false;
static bool ntpConfigured = false;

// Persistent Keep-Alive TLS client exclusively for Firebase RTDB host
static WiFiClientSecure* rtdbClient = nullptr;

static bool extractJsonStringField(const char* json, const char* fieldName, char* outBuf, size_t outSize) {
  if (!json || !fieldName || !outBuf || outSize == 0) return false;
  char pattern[64];
  snprintf(pattern, sizeof(pattern), "\"%s\"", fieldName);
  const char* pos = strstr(json, pattern);
  if (!pos) return false;
  pos = strchr(pos + strlen(pattern), ':');
  if (!pos) return false;
  pos = strchr(pos, '"');
  if (!pos) return false;
  pos++;
  const char* end = strchr(pos, '"');
  if (!end) return false;
  size_t len = (size_t)(end - pos);
  if (len >= outSize) len = outSize - 1;
  memcpy(outBuf, pos, len);
  outBuf[len] = '\0';
  return true;
}

static bool signInDevice(uint32_t nowMs) {
  if (WiFi.status() != WL_CONNECTED) return false;

  // Release RTDB TLS socket briefly during rare login so only one mbedTLS session uses heap
  if (rtdbClient) rtdbClient->stop();

  WiFiClientSecure authClient;
  authClient.setCACert(FIREBASE_ROOT_CA);
  authClient.setTimeout(HTTP_TIMEOUT_MS);

  HTTPClient http;
  http.setReuse(false);
  http.setTimeout(HTTP_TIMEOUT_MS);

  snprintf(urlBuf, sizeof(urlBuf),
           "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=%s",
           FIREBASE_WEB_API_KEY);

  snprintf(authBodyBuf, sizeof(authBodyBuf),
           "{\"email\":\"%s\",\"password\":\"%s\",\"returnSecureToken\":true}",
           DEVICE_AUTH_EMAIL, DEVICE_AUTH_PASSWORD);

  if (!http.begin(authClient, urlBuf)) {
    Serial.println(F("[AUTH] http.begin gagal"));
    authClient.stop();
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Connection", "close");
  int code = http.POST((uint8_t*)authBodyBuf, strlen(authBodyBuf));
  lastAuthAttemptMs = nowMs;

  if (code == 200) {
    String resp = http.getString();
    char expStr[16] = {0};
    bool okId = extractJsonStringField(resp.c_str(), "idToken", idToken, sizeof(idToken));
    extractJsonStringField(resp.c_str(), "refreshToken", refreshToken, sizeof(refreshToken));
    extractJsonStringField(resp.c_str(), "expiresIn", expStr, sizeof(expStr));
    uint32_t expSec = (uint32_t)atol(expStr);
    if (expSec == 0) expSec = 3600;
    tokenObtainedMs = nowMs;
    tokenExpiresInMs = (expSec > 120 ? (expSec - 120) : expSec) * 1000UL;
    http.end();
    authClient.stop();
    Serial.println(okId ? F("[AUTH] Login device Firebase OK") : F("[AUTH] Gagal parsing idToken"));
    return okId;
  }

  Serial.print(F("[AUTH] Login device gagal, HTTP code="));
  Serial.print(code);
  Serial.print(F(" ("));
  Serial.print(http.errorToString(code));
  Serial.println(F(")"));
  http.end();
  authClient.stop();
  return false;
}

static bool refreshDeviceToken(uint32_t nowMs) {
  if (WiFi.status() != WL_CONNECTED) return false;
  if (refreshToken[0] == '\0') return signInDevice(nowMs);

  if (rtdbClient) rtdbClient->stop();

  WiFiClientSecure authClient;
  authClient.setCACert(FIREBASE_ROOT_CA);
  authClient.setTimeout(HTTP_TIMEOUT_MS);

  HTTPClient http;
  http.setReuse(false);
  http.setTimeout(HTTP_TIMEOUT_MS);

  snprintf(urlBuf, sizeof(urlBuf),
           "https://securetoken.googleapis.com/v1/token?key=%s",
           FIREBASE_WEB_API_KEY);

  snprintf(authBodyBuf, sizeof(authBodyBuf),
           "grant_type=refresh_token&refresh_token=%s",
           refreshToken);

  if (!http.begin(authClient, urlBuf)) {
    authClient.stop();
    return false;
  }
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");
  http.addHeader("Connection", "close");
  int code = http.POST((uint8_t*)authBodyBuf, strlen(authBodyBuf));
  lastAuthAttemptMs = nowMs;

  if (code == 200) {
    String resp = http.getString();
    char expStr[16] = {0};
    bool okId = extractJsonStringField(resp.c_str(), "id_token", idToken, sizeof(idToken));
    extractJsonStringField(resp.c_str(), "refresh_token", refreshToken, sizeof(refreshToken));
    extractJsonStringField(resp.c_str(), "expires_in", expStr, sizeof(expStr));
    uint32_t expSec = (uint32_t)atol(expStr);
    if (expSec == 0) expSec = 3600;
    tokenObtainedMs = nowMs;
    tokenExpiresInMs = (expSec > 120 ? (expSec - 120) : expSec) * 1000UL;
    http.end();
    authClient.stop();
    return okId;
  }

  http.end();
  authClient.stop();
  idToken[0] = '\0';
  return signInDevice(nowMs);
}

static bool ensureValidToken(uint32_t nowMs) {
  if (idToken[0] != '\0' && (uint32_t)(nowMs - tokenObtainedMs) < tokenExpiresInMs) {
    return true;
  }
  if ((uint32_t)(nowMs - lastAuthAttemptMs) < 5000UL && lastAuthAttemptMs != 0) {
    return false;
  }
  return refreshDeviceToken(nowMs);
}

static bool firebasePutSilent(const char* dbPath, const char* jsonPayload) {
  uint32_t nowMs = millis();
  if (WiFi.status() != WL_CONNECTED || !rtdbClient || !ensureValidToken(nowMs)) {
    return false;
  }

  snprintf(urlBuf, sizeof(urlBuf), "https://%s/%s.json?auth=%s&print=silent",
           FIREBASE_RTDB_HOST, dbPath, idToken);

  int code = -1;
  HTTPClient http;
  http.setReuse(true);
  http.setTimeout(HTTP_TIMEOUT_MS);

  // Attempt up to 2 times so an idle Keep-Alive socket closed by server self-heals immediately
  for (int attempt = 0; attempt < 2; attempt++) {
    if (!http.begin(*rtdbClient, urlBuf)) {
      rtdbClient->stop();
      continue;
    }
    http.addHeader("Content-Type", "application/json");
    code = http.PUT((uint8_t*)jsonPayload, strlen(jsonPayload));
    http.end();

    if (code >= 200 && code < 300) {
      return true;
    }

    if (code == 401) {
      idToken[0] = '\0';
      break;
    }

    // Reset stale TLS/TCP socket before immediate retry
    rtdbClient->stop();
    if (code > 0) {
      // Server returned HTTP 4xx/5xx error (not a stale socket), don't tight-retry
      break;
    }
  }

  Serial.print(F("[RTDB] PUT gagal path="));
  Serial.print(dbPath);
  Serial.print(F(" code="));
  Serial.print(code);
  Serial.print(F(" ("));
  Serial.print(http.errorToString(code));
  Serial.print(F(") heap="));
  Serial.println(ESP.getFreeHeap());
  return false;
}

static void pollActiveExperiment() {
  uint32_t nowMs = millis();
  if (WiFi.status() != WL_CONNECTED || !rtdbClient || !ensureValidToken(nowMs)) {
    return;
  }

  snprintf(urlBuf, sizeof(urlBuf),
           "https://%s/devices/%s/metadata/activeExperimentId.json?auth=%s",
           FIREBASE_RTDB_HOST, DEVICE_ID, idToken);

  HTTPClient http;
  http.setReuse(true);
  http.setTimeout(HTTP_TIMEOUT_MS);

  if (!http.begin(*rtdbClient, urlBuf)) {
    rtdbClient->stop();
    return;
  }

  int code = http.GET();
  if (code == 401) {
    idToken[0] = '\0';
  } else if (code == 200) {
    String resp = http.getString();
    resp.trim();
    if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      if (resp != "null" && resp.length() >= 3 && resp.startsWith("\"") && resp.endsWith("\"")) {
        String clean = resp.substring(1, resp.length() - 1);
        snprintf(cachedActiveExpId, sizeof(cachedActiveExpId), "%s", clean.c_str());
      } else {
        cachedActiveExpId[0] = '\0';
      }
      xSemaphoreGive(netMutex);
    }
  } else if (code < 0) {
    rtdbClient->stop();
  }
  http.end();
}

static void maintainWifi(uint32_t nowMs) {
  if (WiFi.status() == WL_CONNECTED) {
    if (!wasWifiConnected) {
      wasWifiConnected = true;
      Serial.print(F("[WIFI] Terhubung! IP="));
      Serial.println(WiFi.localIP());
      if (!ntpConfigured) {
        ntpConfigured = true;
        configTime(WIB_GMT_OFFSET_SEC, WIB_DST_OFFSET_SEC, NTP_SERVER_1, NTP_SERVER_2);
      }
    }
    wifiConnecting = false;
    currentBackoffMs = WIFI_BACKOFF_INITIAL_MS;
    return;
  }

  if (wasWifiConnected) {
    wasWifiConnected = false;
    if (rtdbClient) rtdbClient->stop();
    Serial.println(F("[WIFI] Koneksi terputus, mencoba reconnect..."));
  }

  if (!wifiConnecting && (uint32_t)(nowMs - lastWifiAttemptMs) >= currentBackoffMs) {
    WiFi.disconnect(false);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    wifiConnecting = true;
    lastWifiAttemptMs = nowMs;
    Serial.println(F("[WIFI] Menghubungkan ke Wi-Fi..."));
  } else if (wifiConnecting && (uint32_t)(nowMs - lastWifiAttemptMs) >= 15000UL) {
    wifiConnecting = false;
    lastWifiAttemptMs = nowMs;
    Serial.print(F("[WIFI] Timeout koneksi, status="));
    Serial.println((int)WiFi.status());
    if (currentBackoffMs < WIFI_BACKOFF_MAX_MS) {
      currentBackoffMs *= 2;
      if (currentBackoffMs > WIFI_BACKOFF_MAX_MS) {
        currentBackoffMs = WIFI_BACKOFF_MAX_MS;
      }
    }
  }
}

static bool hasUrgentLivePending() {
  bool urgent = false;
  if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(10)) == pdTRUE) {
    urgent = hasPendingLive && pendingLiveUrgent;
    xSemaphoreGive(netMutex);
  }
  return urgent;
}

static void flushPendingLive() {
  for (int i = 0; i < 3; i++) {
    bool sendLive = false;
    if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      if (hasPendingLive) {
        snprintf(txJsonBuf, sizeof(txJsonBuf), "%s", pendingLiveJson);
        hasPendingLive = false;
        pendingLiveUrgent = false;
        sendLive = true;
      }
      xSemaphoreGive(netMutex);
    }
    if (!sendLive) break;

    snprintf(txPathBuf, sizeof(txPathBuf), "devices/%s/live", DEVICE_ID);
    if (firebasePutSilent(txPathBuf, txJsonBuf) && !firstLiveSentLogged) {
      firstLiveSentLogged = true;
      Serial.println(F("[RTDB] Live telemetry (Keep-Alive) berhasil terkirim!"));
    }
  }
}

static void networkTaskFn(void* /*param*/) {
  rtdbClient = new WiFiClientSecure();
  if (rtdbClient) {
    rtdbClient->setCACert(FIREBASE_ROOT_CA);
    // NetworkClientSecure in ESP32 Core 3.x uses milliseconds for setTimeout
    rtdbClient->setTimeout(HTTP_TIMEOUT_MS);
  }

  for (;;) {
    uint32_t nowMs = millis();
    maintainWifi(nowMs);

    if (WiFi.status() == WL_CONNECTED && ensureValidToken(nowMs)) {
      // 1. Live telemetry always has highest priority (change-driven + Keep-Alive ~100ms)
      flushPendingLive();

      // 2. Heartbeat (skip if urgent live change arrived so alarm stays sub-second)
      if (!hasUrgentLivePending()) {
        bool sendHb = false;
        if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
          if (hasPendingHb) {
            snprintf(txJsonBuf, sizeof(txJsonBuf), "%s", pendingHbJson);
            hasPendingHb = false;
            sendHb = true;
          }
          xSemaphoreGive(netMutex);
        }
        if (sendHb) {
          snprintf(txPathBuf, sizeof(txPathBuf), "devices/%s/heartbeat", DEVICE_ID);
          firebasePutSilent(txPathBuf, txJsonBuf);
        }
      }

      // 3. Flush queued history/event/experiment items (one at a time, preemptible by urgent live)
      if (!hasUrgentLivePending()) {
        QueuedWrite qItem;
        bool hasQueued = false;
        if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
          hasQueued = offlineQueue.peek(qItem);
          xSemaphoreGive(netMutex);
        }
        if (hasQueued) {
          if (firebasePutSilent(qItem.path, qItem.json)) {
            if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
              offlineQueue.pop();
              xSemaphoreGive(netMutex);
            }
          }
        }
      }

      // 4. Poll active experiment periodically when no urgent live change is waiting
      if (!hasUrgentLivePending() &&
          ((uint32_t)(nowMs - lastExperimentPollMs) >= EXPERIMENT_POLL_INTERVAL_MS || lastExperimentPollMs == 0)) {
        lastExperimentPollMs = nowMs;
        pollActiveExperiment();
      }
    }

    // Wake immediately (<1ms) when Core 1 submits a change, or wake every 100ms for maintenance
    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(100));
  }
}

void networkInit() {
  netMutex = xSemaphoreCreateMutex();

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);  // Disable Wi-Fi modem sleep for low-latency realtime pushes
  WiFi.setAutoReconnect(false);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  wifiConnecting = true;
  lastWifiAttemptMs = millis();

  // Pin Firebase TLS Keep-Alive sync to Core 0 with 12KB stack so Core 1 sensor/fusion loop never blocks
  xTaskCreatePinnedToCore(networkTaskFn, "fb_sync", 12288, nullptr, 1, &fbSyncTaskHandle, 0);
}

bool networkIsWifiConnected() {
  return WiFi.status() == WL_CONNECTED;
}

bool networkIsNtpSynced() {
  time_t now = time(nullptr);
  return now > 1700000000;
}

uint64_t networkGetEpochMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  if (tv.tv_sec < 1700000000) return 0ULL;
  return ((uint64_t)tv.tv_sec * 1000ULL) + ((uint64_t)tv.tv_usec / 1000ULL);
}

void networkGetWibDateKey(uint64_t epochMs, char* outBuf, size_t outSize) {
  time_t wibSec = (time_t)(epochMs / 1000ULL) + WIB_GMT_OFFSET_SEC;
  struct tm tmWib;
  gmtime_r(&wibSec, &tmWib);
  snprintf(outBuf, outSize, "%04d-%02d-%02d",
           tmWib.tm_year + 1900, tmWib.tm_mon + 1, tmWib.tm_mday);
}

void networkSubmitLive(const char* json, bool urgent) {
  if (!json || !netMutex) return;
  if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    if (!hasPendingLive || urgent || !pendingLiveUrgent) {
      snprintf(pendingLiveJson, sizeof(pendingLiveJson), "%s", json);
      hasPendingLive = true;
      if (urgent) pendingLiveUrgent = true;
    }
    xSemaphoreGive(netMutex);
  }
  if (fbSyncTaskHandle) xTaskNotifyGive(fbSyncTaskHandle);
}

void networkSubmitHeartbeat(const char* json) {
  if (!json || !netMutex) return;
  if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    snprintf(pendingHbJson, sizeof(pendingHbJson), "%s", json);
    hasPendingHb = true;
    xSemaphoreGive(netMutex);
  }
  if (fbSyncTaskHandle) xTaskNotifyGive(fbSyncTaskHandle);
}

void networkQueueWrite(const char* path, const char* json) {
  if (!path || !json || !netMutex) return;
  if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(20)) == pdTRUE) {
    offlineQueue.enqueue(path, json);
    xSemaphoreGive(netMutex);
  }
  if (fbSyncTaskHandle) xTaskNotifyGive(fbSyncTaskHandle);
}

void networkGetActiveExperimentCopy(char* outExpId, size_t outSize) {
  if (!outExpId || outSize == 0) return;
  outExpId[0] = '\0';
  if (!netMutex) return;
  if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(10)) == pdTRUE) {
    snprintf(outExpId, outSize, "%s", cachedActiveExpId);
    xSemaphoreGive(netMutex);
  }
}

uint32_t networkGetLostSamples() {
  uint32_t val = 0;
  if (netMutex && xSemaphoreTake(netMutex, pdMS_TO_TICKS(10)) == pdTRUE) {
    val = offlineQueue.lostSamples();
    xSemaphoreGive(netMutex);
  }
  return val;
}

size_t networkGetQueueDepth() {
  size_t val = 0;
  if (netMutex && xSemaphoreTake(netMutex, pdMS_TO_TICKS(10)) == pdTRUE) {
    val = offlineQueue.size();
    xSemaphoreGive(netMutex);
  }
  return val;
}
