#ifndef COMMS_H
#define COMMS_H

#include <Arduino.h>

void networkInit();
bool networkIsWifiConnected();
bool networkIsNtpSynced();
uint64_t networkGetEpochMs();
void networkGetWibDateKey(uint64_t epochMs, char* outBuf, size_t outSize);

void networkSubmitLive(const char* json, bool urgent);
void networkSubmitHeartbeat(const char* json);
void networkQueueWrite(const char* path, const char* json);
void networkGetActiveExperimentCopy(char* outExpId, size_t outSize);
uint32_t networkGetLostSamples();
size_t networkGetQueueDepth();

#endif
