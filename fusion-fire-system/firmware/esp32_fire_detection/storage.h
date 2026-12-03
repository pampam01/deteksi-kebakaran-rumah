#ifndef STORAGE_H
#define STORAGE_H

#include "config.h"
#include <Arduino.h>
#include <string.h>

struct QueuedWrite {
  char path[128];
  char json[512];
  bool used;
};

/**
 * Fixed-size RAM ring queue for offline telemetry buffering.
 * Avoids flash wear on normal readings and tracks lost samples transparently.
 */
class BoundedOfflineQueue {
public:
  BoundedOfflineQueue() : head_(0), tail_(0), count_(0), lostCount_(0) {
    memset(buffer_, 0, sizeof(buffer_));
  }

  bool enqueue(const char* path, const char* json) {
    if (!path || !json) return false;

    if (count_ >= OFFLINE_QUEUE_CAPACITY) {
      // Queue full: drop oldest item and record data loss transparently
      head_ = (head_ + 1) % OFFLINE_QUEUE_CAPACITY;
      count_--;
      lostCount_++;
    }

    QueuedWrite& slot = buffer_[tail_];
    snprintf(slot.path, sizeof(slot.path), "%s", path);
    snprintf(slot.json, sizeof(slot.json), "%s", json);
    slot.used = true;

    tail_ = (tail_ + 1) % OFFLINE_QUEUE_CAPACITY;
    count_++;
    return true;
  }

  bool peek(QueuedWrite& out) const {
    if (count_ == 0) return false;
    out = buffer_[head_];
    return true;
  }

  void pop() {
    if (count_ == 0) return;
    buffer_[head_].used = false;
    head_ = (head_ + 1) % OFFLINE_QUEUE_CAPACITY;
    count_--;
  }

  size_t size() const { return count_; }
  uint32_t lostSamples() const { return lostCount_; }

private:
  QueuedWrite buffer_[OFFLINE_QUEUE_CAPACITY];
  size_t head_;
  size_t tail_;
  size_t count_;
  uint32_t lostCount_;
};

#endif
