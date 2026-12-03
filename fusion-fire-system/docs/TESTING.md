# Panduan Pengujian & Validasi — FUSION

Pengujian dibagi secara tegas antara **pengujian perangkat lunak (software/simulator)** dan **pengujian perangkat keras fisik**. Hasil simulasi tidak boleh diklaim sebagai hasil pengujian kebakaran fisik.

## 1. Pengujian Unit Otomatis (Pure Functions & Logic)

Menjalankan seluruh unit test Node.js (`node --test tests/unit/*.test.js`):

```bash
npm test
```

Cakupan unit test:
- Transisi FSM `NORMAL -> CHECKING -> ALARM` dan durasi konfirmasi berkelanjutan (`CHECK_DURATION_MS`).
- Hysteresis ambang aktivasi/penonaktifan MQ-2 dan suhu (`ALARM_RELEASE_DURATION_MS`).
- Penanganan *wraparound* `millis()` 32-bit unsigned (`0xFFFFFFFF -> 0x0000...`).
- Deteksi sensor gagal (`NaN` DHT22, out-of-range MQ-2) dan proteksi *warm-up* MQ-2.
- Perhitungan matriks konfusi per percobaan, FAR, MDR, Precision, Sensitivity, F1, Response Time, dan penanganan pembagian dengan nol (`null` / `N/A`).
- Verifikasi kelengkapan dataset (*sequence gap* & `lostSamples`).
- Normalisasi username, kebijakan password, proteksi admin aktif terakhir, batas hari WIB `Asia/Jakarta`, pemilihan partisi retensi, kapasitas `RingBuffer`, dan sanitasi formula CSV.

## 2. Pengujian Integrasi & Security Rules (Firebase Emulator)

Menjalankan Auth & Realtime Database Emulator lalu mengeksekusi seluruh skenario RBAC, rules, dan endpoint API:

```bash
npm run test:emulator
```

Cakupan emulator test:
- Login valid & tidak valid; penolakan akses tanpa token (`401` & `PERMISSION_DENIED`).
- Pemisahan role `ADMIN` vs `USER` pada `/api/accounts`.
- Proteksi akun nonaktif secara *real-time* pada server & database rules.
- Proteksi admin aktif terakhir (`409 LAST_ACTIVE_ADMIN_PROTECTED`).
- Penolakan penulisan data sensor oleh user browser (`ADMIN` maupun `USER` tidak dapat memalsukan `/devices/{id}/live`).
- Isolasi identitas perangkat (`esp32-001` hanya dapat menulis node miliknya).
- Eksekusi `dryRun` dan *cleanup* partisi lama pada `/api/cleanup` yang mempertahankan history aktif dan seluruh node `/experiments`.

## 3. Pengujian Antarmuka dengan Simulator ESP32

Untuk menguji dashboard tanpa perangkat keras fisik, jalankan Firebase Emulator, `npm run dev`, bootstrap admin, lalu jalankan simulator pada device ID terpisah `esp32-sim-001`:

```bash
npm run simulator -- --scenario normal
npm run simulator -- --scenario checking
npm run simulator -- --scenario alarm
npm run simulator -- --scenario sensor_failure
npm run simulator -- --scenario offline
```

Dashboard akan otomatis menampilkan lencana **`MODE SIMULASI / DEMO`** bila `esp32-sim-001` dipilih.

## 4. Protokol Pengujian Fisik & Kalibrasi (Laboratorium/Rumah Uji)

1. Lakukan uji pendahuluan terpisah untuk mengamati respons ADC MQ-2, DHT22, dan Flame IR pada skenario non-kebakaran (uap air, asap masakan, panas lampu/kompor, gangguan cahaya) serta skenario nyala api terkendali dengan jarak & ventilasi terukur.
2. Bekukan nilai ambang di `config.h` dan perbarui `CONFIG_VERSION`.
3. Gunakan panel **Manajemen Sesi Penelitian** pada Dashboard untuk mencatat setiap percobaan (`Mulai Pengujian` -> `Tandai Kondisi Acuan` -> `Akhiri Pengujian`), lalu ekspor dataset mentah dalam format CSV/JSON lossless sebagai arsip penelitian.

> **Disclaimer Keselamatan:** Sistem ini adalah prototipe penelitian akademik dan **bukan** perangkat keselamatan kebakaran tersertifikasi (seperti SNI/UL/EN). Pengujian pembakaran hanya boleh dilakukan di ruang uji aman dengan alat pemadam siap pakai.
