# FUSION — Fire Detection System

**Implementasi Fusi Data Multi-Sensor pada ESP32 untuk Mengurangi False Alarm pada Sistem Deteksi Kebakaran Rumah**

- **Peneliti / Pengembang:** Muhammad Efriadi
- **NIM:** 8030230015
- **Institusi:** Universitas Dinamika Bangsa Jambi

> **Peringatan Penting:** Sistem ini merupakan **prototipe penelitian akademik**, bukan perangkat deteksi atau keselamatan kebakaran tersertifikasi.

## Teknologi Ringan

- **Frontend:** HTML5 Semantik, Vanilla CSS3 (Industrial 3D Control Center), Vanilla JS ES Modules, Firebase JS SDK Modular (`13.4.0`), Chart.js (`4.6.2`), jsPDF (`4.2.1`) + AutoTable (`5.0.9`) *lazy-loaded*.
- **Backend:** Node.js Vercel Serverless Functions (`/api/accounts`, `/api/password`, `/api/cleanup`) + Firebase Admin SDK (`14.5.1`).
- **Database & Auth:** Firebase Realtime Database + Firebase Authentication (Email/Password + Custom Claims `ADMIN`/`USER`/`device`).
- **Firmware:** C++ Arduino untuk ESP32 DevKit (MQ-2 pada ADC1 GPIO 34, DHT22 GPIO 4, Flame IR GPIO 27, Buzzer GPIO 25).

## Struktur Proyek

```text
fusion-fire-system/
├── public/                 # Static frontend (HTML, CSS, JS ESM, vendor lokal)
├── api/                    # Vercel Serverless Functions
├── server/                 # Firebase Admin, RBAC middleware, retention, FSM mirror
├── firmware/               # Sketch & modul C++ ESP32
├── firebase/               # database.rules.json & seed.example.json
├── scripts/                # Bootstrap admin, registrasi device, dev server, simulator
├── tests/                  # Unit tests & Firebase Emulator integration tests
├── docs/                   # Arsitektur, Setup Firebase, Wiring ESP32, Testing, Deployment
├── firebase.json
├── vercel.json
└── package.json
```

## Menjalankan Secara Lokal (Firebase Emulator)

1. Instal dependensi:
   ```bash
   npm install
   ```
2. Jalankan unit test:
   ```bash
   npm test
   ```
3. Jalankan pengujian integrasi & rules pada Firebase Emulator:
   ```bash
   npm run test:emulator
   ```
4. Untuk mencoba antarmuka web secara interaktif dengan emulator:
   - Terminal 1: `firebase emulators:start --only auth,database`
   - Terminal 2:
     - Set environment emulator (`FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, `FIREBASE_DATABASE_EMULATOR_HOST=127.0.0.1:9000`)
     - `npm run bootstrap-admin`
     - `npm run dev`
   - Terminal 3 (opsional, simulator): `npm run simulator -- --scenario normal`
   - Buka `http://127.0.0.1:5173` di browser.

## Dokumentasi Lengkap

- [Arsitektur Sistem](docs/ARCHITECTURE.md)
- [Setup Firebase & Rules](docs/FIREBASE_SETUP.md)
- [Wiring, Hardware & Kalibrasi ESP32](docs/ESP32_SETUP.md)
- [Panduan Pengujian](docs/TESTING.md)
- [Panduan Deployment Vercel](docs/DEPLOYMENT.md)
