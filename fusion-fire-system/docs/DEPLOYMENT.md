# Panduan Deployment (Vercel & Firebase)

## 1. Ringkasan Arsitektur Deployment

- **Frontend Statis:** Disajikan langsung dari direktori `public/` tanpa langkah build frontend yang kompleks (`vercel.json` -> `outputDirectory: "public"`).
- **Backend Serverless:** Endpoint API berada di `api/accounts.js`, `api/password.js`, dan `api/cleanup.js`.
- **Database & Auth:** Firebase Realtime Database + Firebase Authentication (`firebase deploy --only database`).

## 2. Langkah Deployment ke Vercel

1. Pastikan file `public/assets/js/config/firebase.runtime.json` berisi konfigurasi Web Firebase produksi (`"useEmulator": false`). Jangan commit `.env` atau `secrets.h`.
2. Hubungkan repositori ke Vercel atau jalankan Vercel CLI (`vercel --prod`).
3. Tambahkan **Environment Variables** berikut pada Vercel Project Settings -> Environment Variables (Production & Preview):
   - `FIREBASE_PROJECT_ID`
   - `FIREBASE_CLIENT_EMAIL`
   - `FIREBASE_PRIVATE_KEY` (pertahankan format baris baru `\n` atau multi-line PEM)
   - `FIREBASE_DATABASE_URL`
   - `CRON_SECRET` (string acak minimal 32 karakter)
4. Tambahkan domain Vercel Anda ke **Firebase Console -> Authentication -> Settings -> Authorized domains**.

## 3. Jadwal Cron Cleanup

Berkas `vercel.json` mengonfigurasi cron harian pada pukul `19:00 UTC` (`02:00 WIB`):

```json
"crons": [
  {
    "path": "/api/cleanup",
    "schedule": "0 19 * * *"
  }
]
```

Jadwal harian (`0 19 * * *`) kompatibel dengan paket **Vercel Hobby** maupun **Pro**. Vercel otomatis mengirimkan header `Authorization: Bearer <CRON_SECRET>` ketika `CRON_SECRET` disetel. Admin juga dapat menjalankan *dry-run* maupun *cleanup* manual kapan saja melalui tab **Manajemen Akun**.

## 4. Checklist Keamanan Produksi

- [ ] Akun admin menggunakan password kuat (bukan `admin/admin`).
- [ ] `firebase/database.rules.json` telah di-deploy (`firebase deploy --only database`).
- [ ] `public/assets/js/config/firebase.runtime.json` mengarah ke proyek produksi (`useEmulator: false`).
- [ ] `CRON_SECRET` dan `FIREBASE_PRIVATE_KEY` hanya tersimpan di Vercel Environment Variables, tidak ada di Git.
- [ ] `FIREBASE_ROOT_CA` pada firmware ESP32 terisi sertifikat Root CA yang valid (tanpa `setInsecure()`).
