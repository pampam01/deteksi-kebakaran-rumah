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
#include <strings.h>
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
static char httpReqBuf[2600] = {0};
static char httpLineBuf[256] = {0};
static char expRespBuf[128] = {0};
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
static uint32_t lastLiveSentAtMs = 0;
static bool firstLiveSentLogged = false;
static bool ntpConfigured = false;

// Persistent HTTP/1.1 Keep-Alive TLS client exclusively for Firebase RTDB host
static WiFiClientSecure* rtdbClient = nullptr;

static bool containsIgnoreCase(const char* haystack, const char* needle) {
  if (!haystack || !needle || !*needle) return false;
  size_t nLen = strlen(needle);
  for (const char* p = haystack; *p; p++) {
    if (strncasecmp(p, needle, nLen) == 0) return true;
  }
  return false;
}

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

  // Release RTDB socket briefly during login so only one mbedTLS session uses heap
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

static bool readHttpLine(WiFiClientSecure& client, char* buf, size_t maxLen, uint32_t startMs) {
  size_t idx = 0;
  while ((uint32_t)(millis() - startMs) < HTTP_TIMEOUT_MS) {
    int avail = client.available();
    if (avail > 0) {
      int c = client.read();
      if (c < 0) continue;
      if (c == '\r') continue;
      if (c == '\n') {
        buf[idx] = '\0';
        return true;
      }
      if (idx + 1 < maxLen) {
        buf[idx++] = (char)c;
      }
    } else {
      if (!client.connected()) break;
      vTaskDelay(1);
    }
  }
  buf[idx] = '\0';
  return false;
}

static bool drainHttpBytes(WiFiClientSecure& client, long contentLen, char* outBuf, size_t outSize, uint32_t startMs) {
  if (outBuf && outSize > 0) outBuf[0] = '\0';
  long received = 0;
  size_t outIdx = 0;

  while (received < contentLen && (uint32_t)(millis() - startMs) < HTTP_TIMEOUT_MS) {
    int avail = client.available();
    if (avail > 0) {
      uint8_t tmp[128];
      long remaining = contentLen - received;
      size_t toRead = (remaining < (long)sizeof(tmp)) ? (size_t)remaining : sizeof(tmp);
      int n = client.read(tmp, toRead);
      if (n > 0) {
        if (outBuf && outSize > 1) {
          size_t copyLen = (size_t)n;
          if (outIdx + copyLen >= outSize) {
            copyLen = (outSize - 1) - outIdx;
          }
          if (copyLen > 0) {
            memcpy(outBuf + outIdx, tmp, copyLen);
            outIdx += copyLen;
          }
        }
        received += n;
      }
    } else {
      if (!client.connected()) break;
      vTaskDelay(1);
    }
  }
  if (outBuf && outSize > 0) outBuf[outIdx] = '\0';
  return (received >= contentLen);
}

static int rtdbKeepAliveRequest(
    const char* method,
    const char* dbPath,
    const char* extraQuery,
    const char* jsonBody,
    char* outBody,
    size_t outBodySize,
    bool* outWasReused,
    uint32_t* outElapsedMs) {
  uint32_t startMs = millis();
  bool reused = (rtdbClient && rtdbClient->connected());
  if (outWasReused) *outWasReused = reused;

  if (!reused) {
    if (rtdbClient) rtdbClient->stop();
    if (!rtdbClient || !rtdbClient->connect(FIREBASE_RTDB_HOST, 443)) {
      if (outElapsedMs) *outElapsedMs = millis() - startMs;
      return -1;
    }
    rtdbClient->setNoDelay(true);
  }

  size_t bodyLen = jsonBody ? strlen(jsonBody) : 0;
  int reqLen = 0;
  if (jsonBody) {
    reqLen = snprintf(
        httpReqBuf, sizeof(httpReqBuf),
        "%s /%s.json?auth=%s%s HTTP/1.1\r\n"
        "Host: %s\r\n"
        "Content-Type: application/json\r\n"
        "Content-Length: %u\r\n"
        "Connection: keep-alive\r\n\r\n%s",
        method, dbPath, idToken, extraQuery ? extraQuery : "",
        FIREBASE_RTDB_HOST, (unsigned int)bodyLen, jsonBody);
  } else {
    reqLen = snprintf(
        httpReqBuf, sizeof(httpReqBuf),
        "%s /%s.json?auth=%s%s HTTP/1.1\r\n"
        "Host: %s\r\n"
        "Connection: keep-alive\r\n\r\n",
        method, dbPath, idToken, extraQuery ? extraQuery : "",
        FIREBASE_RTDB_HOST);
  }

  if (reqLen <= 0 || (size_t)reqLen >= sizeof(httpReqBuf)) {
    rtdbClient->stop();
    if (outElapsedMs) *outElapsedMs = millis() - startMs;
    return -2;
  }

  // Write request in one contiguous TCP burst (TCP_NODELAY enabled)
  size_t totalSent = 0;
  while (totalSent < (size_t)reqLen) {
    size_t chunk = rtdbClient->write((const uint8_t*)httpReqBuf + totalSent, (size_t)reqLen - totalSent);
    if (chunk == 0) {
      rtdbClient->stop();
      if (outElapsedMs) *outElapsedMs = millis() - startMs;
      return -3;
    }
    totalSent += chunk;
  }

  // Read HTTP status line
  if (!readHttpLine(*rtdbClient, httpLineBuf, sizeof(httpLineBuf), startMs) ||
      strncmp(httpLineBuf, "HTTP/", 5) != 0) {
    rtdbClient->stop();
    if (outElapsedMs) *outElapsedMs = millis() - startMs;
    return -11;
  }

  const char* sp = strchr(httpLineBuf, ' ');
  int statusCode = sp ? atoi(sp + 1) : -7;

  long contentLen = -1;
  bool serverClose = false;
  bool isChunked = false;

  // Read response headers
  while (true) {
    if (!readHttpLine(*rtdbClient, httpLineBuf, sizeof(httpLineBuf), startMs)) {
      rtdbClient->stop();
      if (outElapsedMs) *outElapsedMs = millis() - startMs;
      return -11;
    }
    if (httpLineBuf[0] == '\0') break;
    if (strncasecmp(httpLineBuf, "content-length:", 15) == 0) {
      contentLen = atol(httpLineBuf + 15);
    } else if (strncasecmp(httpLineBuf, "connection:", 11) == 0 &&
               containsIgnoreCase(httpLineBuf + 11, "close")) {
      serverClose = true;
    } else if (strncasecmp(httpLineBuf, "transfer-encoding:", 18) == 0 &&
               containsIgnoreCase(httpLineBuf + 18, "chunked")) {
      isChunked = true;
    }
  }

  // Drain response body cleanly so Keep-Alive stream stays aligned
  if (statusCode == 204 || statusCode == 304) {
    if (outBody && outBodySize > 0) outBody[0] = '\0';
  } else if (contentLen > 0) {
    if (!drainHttpBytes(*rtdbClient, contentLen, outBody, outBodySize, startMs)) {
      rtdbClient->stop();
    }
  } else if (isChunked || serverClose) {
    // Unknown/chunked framing on non-204 GET/error: close cleanly after reading brief body
    rtdbClient->stop();
  }

  if (serverClose) {
    rtdbClient->stop();
  }

  if (outElapsedMs) *outElapsedMs = millis() - startMs;
  return statusCode;
}

static bool firebasePutSilent(const char* dbPath, const char* jsonPayload, bool isLive) {
  uint32_t nowMs = millis();
  if (WiFi.status() != WL_CONNECTED || !rtdbClient || !ensureValidToken(nowMs)) {
    return false;
  }

  int code = -1;
  bool wasReused = false;
  uint32_t elapsedMs = 0;

  for (int attempt = 0; attempt < 2; attempt++) {
    code = rtdbKeepAliveRequest("PUT", dbPath, "&print=silent", jsonPayload, nullptr, 0, &wasReused, &elapsedMs);
    if (code >= 200 && code < 300) {
      if (isLive) {
        lastLiveSentAtMs = millis();
        if (!firstLiveSentLogged || elapsedMs > 800) {
          firstLiveSentLogged = true;
          Serial.printf("[RTDB] LIVE OK %lums (reused=%d) heap=%lu\n",
                        (unsigned long)elapsedMs, wasReused ? 1 : 0, (unsigned long)ESP.getFreeHeap());
        }
      }
      return true;
    }
    if (code == 401) {
      idToken[0] = '\0';
      break;
    }
    rtdbClient->stop();
    if (code > 0) {
      break;
    }
  }

  Serial.printf("[RTDB] PUT gagal path=%s code=%d ms=%lu heap=%lu\n",
                dbPath, code, (unsigned long)elapsedMs, (unsigned long)ESP.getFreeHeap());
  return false;
}

static void pollActiveExperiment() {
  uint32_t nowMs = millis();
  if (WiFi.status() != WL_CONNECTED || !rtdbClient || !ensureValidToken(nowMs)) {
    return;
  }

  char expPath[96];
  snprintf(expPath, sizeof(expPath), "devices/%s/metadata/activeExperimentId", DEVICE_ID);

  bool wasReused = false;
  uint32_t elapsedMs = 0;
  int code = rtdbKeepAliveRequest("GET", expPath, "", nullptr, expRespBuf, sizeof(expRespBuf), &wasReused, &elapsedMs);
  if (code == 401) {
    idToken[0] = '\0';
    return;
  }
  if (code == 200) {
    size_t len = strlen(expRespBuf);
    while (len > 0 && (expRespBuf[len - 1] == '\r' || expRespBuf[len - 1] == '\n' || expRespBuf[len - 1] == ' ')) {
      expRespBuf[--len] = '\0';
    }
    if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
      if (strcmp(expRespBuf, "null") != 0 && len >= 3 && expRespBuf[0] == '"' && expRespBuf[len - 1] == '"') {
        expRespBuf[len - 1] = '\0';
        snprintf(cachedActiveExpId, sizeof(cachedActiveExpId), "%s", expRespBuf + 1);
      } else {
        cachedActiveExpId[0] = '\0';
      }
      xSemaphoreGive(netMutex);
    }
  }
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

static bool hasPendingLiveOrUrgent(bool urgentOnly) {
  bool flag = false;
  if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(10)) == pdTRUE) {
    flag = urgentOnly ? (hasPendingLive && pendingLiveUrgent) : hasPendingLive;
    xSemaphoreGive(netMutex);
  }
  return flag;
}

static void flushPendingLive() {
  for (int i = 0; i < 4; i++) {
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
    firebasePutSilent(txPathBuf, txJsonBuf, true);
  }
}

static void networkTaskFn(void* /*param*/) {
  rtdbClient = new WiFiClientSecure();
  if (rtdbClient) {
    rtdbClient->setCACert(FIREBASE_ROOT_CA);
    rtdbClient->setTimeout(HTTP_TIMEOUT_MS);
  }

  for (;;) {
    uint32_t nowMs = millis();
    maintainWifi(nowMs);

    if (WiFi.status() == WL_CONNECTED && ensureValidToken(nowMs)) {
      // 1. Live telemetry ALWAYS first priority (raw Keep-Alive PUT ~120-250ms)
      flushPendingLive();

      // Defer background housekeeping briefly during active sensor changes so socket stays clear for live
      bool liveQuiet = (uint32_t)(millis() - lastLiveSentAtMs) >= 500UL && !hasPendingLiveOrUrgent(false);

      // 2. Heartbeat (only when live stream isn't actively updating)
      if (liveQuiet) {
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
          firebasePutSilent(txPathBuf, txJsonBuf, false);
          flushPendingLive();
        }
      }

      // 3. Flush queued history/event/experiment items when no urgent live change is waiting
      if (!hasPendingLiveOrUrgent(true)) {
        QueuedWrite qItem;
        bool hasQueued = false;
        if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
          hasQueued = offlineQueue.peek(qItem);
          xSemaphoreGive(netMutex);
        }
        if (hasQueued) {
          if (firebasePutSilent(qItem.path, qItem.json, false)) {
            if (xSemaphoreTake(netMutex, pdMS_TO_TICKS(50)) == pdTRUE) {
              offlineQueue.pop();
              xSemaphoreGive(netMutex);
            }
          }
          flushPendingLive();
        }
      }

      // 4. Poll active experiment periodically only while stream is quiet
      if (liveQuiet && !hasPendingLiveOrUrgent(false) &&
          ((uint32_t)(nowMs - lastExperimentPollMs) >= EXPERIMENT_POLL_INTERVAL_MS || lastExperimentPollMs == 0)) {
        lastExperimentPollMs = nowMs;
        pollActiveExperiment();
      }
    }

    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(50));
  }
}

void networkInit() {
  netMutex = xSemaphoreCreateMutex();

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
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
