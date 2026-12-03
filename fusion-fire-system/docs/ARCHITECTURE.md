# Arsitektur Sistem — FUSION Fire Detection System

**Judul Penelitian:** Implementasi Fusi Data Multi-Sensor pada ESP32 untuk Mengurangi False Alarm pada Sistem Deteksi Kebakaran Rumah  
**Peneliti:** Muhammad Efriadi (NIM: 8030230015) — Universitas Dinamika Bangsa Jambi

## 1. Gambaran Arsitektur Modular

Sistem menggunakan pendekatan *modular microservice-oriented architecture* dalam satu repositori ringan tanpa framework frontend berat dan tanpa server backend yang berjalan 24 jam.

| Layanan | Lokasi Implementasi | Tanggung Jawab |
| :--- | :--- | :--- |
| **1. Authentication Service** | `public/assets/js/services/auth.service.js`, `server/auth-middleware.js` | Login username-to-email internal, `onAuthStateChanged`, verifikasi token ID & klaim kustom server-side. |
| **2. Realtime Monitoring Service** | `public/assets/js/services/realtime.service.js`, `public/assets/js/core/store.js` | Listener node spesifik RTDB, status koneksi browser vs ESP32, deteksi *stale/offline*, ring buffer 150 titik. |
| **3. Sensor Data Service** | `public/assets/js/services/sensor.service.js` | Pengambilan history jangka pendek untuk grafik, manajemen siklus hidup sesi eksperimen & kuota penyimpanan. |
| **4. History Service** | `public/assets/js/services/history.service.js` | Query berbasis partisi tanggal WIB (`Asia/Jakarta`), *cursor pagination* `(timestamp, recordId)`, filter status & mode dataset. |
| **5. Analytics Service** | `public/assets/js/services/analytics.service.js` | Fungsi murni (*pure functions*) untuk matriks konfusi per percobaan, FAR, MDR, Precision, Sensitivity, F1, dan Response Time 5 metode. |
| **6. Account Management Service** | `api/accounts.js`, `api/password.js`, `server/accounts.service.js` | CRUD akun via Firebase Admin SDK, proteksi admin aktif terakhir, audit log, dan perubahan password. |
| **7. Report Export Service** | `public/assets/js/services/export.service.js` | Lazy-loading jsPDF & AutoTable untuk ekspor laporan A4 PDF, serta ekspor CSV (anti formula injection) dan JSON lossless. |
| **8. Data Retention Service** | `api/cleanup.js`, `server/retention.service.js` | Pembersihan partisi history operasional & audit log kedaluwarsa via `?shallow=true`, dry-run, dan perlindungan penuh dataset penelitian. |
| **9. ESP32 Fusion Engine** | `firmware/esp32_fire_detection/fusion.*`, `server/fusion-engine.js` | FSM `NORMAL -> CHECKING -> ALARM`, hysteresis, debounce api, deteksi sensor gagal, baseline 5 metode, dan alarm buzzer lokal independen. |

## 2. Alur Komunikasi

1. **Telemetri Perangkat:** `ESP32 -> Firebase Realtime Database -> Web Dashboard` (sinkronisasi realtime via `onValue`, tanpa polling melalui Vercel).
2. **Operasi Administratif & Keamanan:** `Web Dashboard -> Firebase Authentication (ID Token) -> Vercel Serverless API -> Firebase Admin SDK`.

## 3. Strategi Penyimpanan Tiga Lapisan

1. **Layer A — Live (`/devices/{deviceId}/live`):** Ditimpa (`PUT`) setiap 2 detik atau segera saat status fusi / status fault berubah.
2. **Layer B — History Operasional (`/devices/{deviceId}/history/{YYYY-MM-DD}/{recordId}`):** Disimpan setiap 60 detik atau segera pada transisi status/alarm/fault. Partisi tanggal dihitung pada zona waktu `Asia/Jakarta` (WIB) dan dibersihkan otomatis setelah 7 hari (default).
3. **Layer C — Dataset Penelitian (`/experiments/{experimentId}/samples/{deviceId}_{sequence}`):** ID sampel deterministik untuk mencegah duplikasi saat *retry*. Tidak pernah dihapus oleh *cleanup* operasional otomatis.

## 4. Manajemen Memori

- **Frontend:** Ring buffer maksimal 150 titik untuk grafik langsung, pembaruan instance Chart.js secara *in-place* (`chart.update('none')`), pembersihan listener & interval lewat `ViewLifecycle` saat berpindah tab/logout, serta *lazy loading* library PDF.
- **ESP32:** Alokasi buffer statis (`char[]`, `snprintf`), antrean offline RAM berkapasitas tetap (`BoundedOfflineQueue` dalam `storage.h`) untuk menghindari keausan *flash*, pemantauan `freeHeap` & `minFreeHeap`, dan pelacakan transparan `lostSamples` bila antrean penuh.
