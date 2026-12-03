# Panduan Konfigurasi Firebase — FUSION

## 1. Persiapan Proyek Firebase

1. Buat proyek baru di [Firebase Console](https://console.firebase.google.com/).
2. Aktifkan **Authentication** -> Sign-in method -> **Email/Password** (aktifkan). Jangan aktifkan pendaftaran publik di antarmuka aplikasi.
3. Aktifkan **Realtime Database** (pilih region terdekat, misalnya `asia-southeast1` / Singapore) dan mulai dalam mode terkunci (*locked mode*).
4. Daftarkan satu aplikasi Web di Project Settings untuk mendapatkan konfigurasi klien (`apiKey`, `authDomain`, `databaseURL`, `projectId`, `appId`).

## 2. Konfigurasi Aplikasi Web

Salin berkas template dan isi nilai konfigurasi Web Firebase Anda:

```bash
cp public/assets/js/config/firebase.runtime.example.json public/assets/js/config/firebase.runtime.json
```

Pastikan `"useEmulator": false` saat menghubungkan ke proyek Firebase cloud.

## 3. Deploy Database Rules

Deploy aturan keamanan dari `firebase/database.rules.json` menggunakan Firebase CLI:

```bash
firebase login
firebase use <PROJECT_ID>
firebase deploy --only database
```

Aturan tersebut menerapkan *deny by default*, memisahkan identitas perangkat (`auth.token.device === true`) dari pengguna web (`ADMIN` / `USER`), memeriksa status aktif pada token dan `/users/{uid}/active`, serta menyertakan `.indexOn` untuk query history.

## 4. Kredensial Server & Bootstrap Admin

1. Di Firebase Console -> Project Settings -> Service Accounts -> **Generate new private key**.
2. Salin `.env.example` menjadi `.env` dan isi:
   - `FIREBASE_PROJECT_ID`
   - `FIREBASE_CLIENT_EMAIL`
   - `FIREBASE_PRIVATE_KEY`
   - `FIREBASE_DATABASE_URL`
   - `CRON_SECRET`
3. Jalankan script bootstrap admin (khusus development):

```bash
npm run bootstrap-admin
```

> **Catatan Kebijakan Password Firebase:** Untuk akun awal development `admin` / `admin`, Firebase Authentication secara bawaan mewajibkan password minimal 6 karakter (`auth/weak-password`). Jika Firebase menolak password `admin`, script `bootstrap-admin.js` tidak melemahkan kebijakan password, melainkan otomatis menggunakan password sementara development `Admin#Fusion2026` (atau nilai `BOOTSTRAP_FALLBACK_PASSWORD`) dan mencetak pemberitahuan pada terminal. Pada lingkungan *production*, kredensial demo ditolak dan password kuat wajib digunakan.

## 5. Registrasi Akun Perangkat ESP32

Setiap ESP32 harus memiliki akun perangkat tersendiri yang hanya boleh menulis ke node miliknya (`/devices/{deviceId}/...`):

```bash
npm run register-device -- esp32-001 "Node Ruang Dapur"
```

Salin email dan password yang dicetak oleh script ke `firmware/esp32_fire_detection/secrets.h` (berkas ini diabaikan oleh Git).

## 6. Authorized Domains

Di Firebase Console -> Authentication -> Settings -> **Authorized domains**, tambahkan domain Vercel Anda (misalnya `nama-proyek.vercel.app`) agar proses login produksi berjalan normal.
