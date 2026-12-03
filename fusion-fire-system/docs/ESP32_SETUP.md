# Panduan Hardware, Wiring & Kalibrasi ESP32

## 1. Daftar Komponen

- Mikrokontroler: **ESP32 DevKit V1** (3.3V logic, 12-bit ADC).
- Sensor Gas/Asap: **MQ-2** (menggunakan keluaran analog `AO`).
- Sensor Suhu & Kelembapan: **DHT22** (AM2302).
- Sensor Nyala Api: **Infrared Flame Sensor** (menggunakan keluaran analog `AO`).
- Aktuator Alarm Lokal: **Buzzer 5V** dengan driver transistor (NPN 2N2222 / BC547 + resistor basis 1kΩ, atau modul transistor aktif).

## 2. Tabel Wiring (Sesuai `config.h`)

| Komponen | Pin Modul | Pin ESP32 | Catatan Teknis Wajib |
| :--- | :--- | :--- | :--- |
| **MQ-2** | `AO` | **GPIO 32** (`ADC1_CH4`) | Gunakan **ADC1** (GPIO 32–39) karena ADC2 tidak dapat digunakan saat Wi-Fi aktif. **Batas input ESP32 adalah 3.3V**: jika modul MQ-2 disuplai 5V dan tegangan `AO` dapat melebihi 3.3V, pasang pembagi tegangan (mis. R1=10kΩ, R2=18kΩ atau 10kΩ/10kΩ) menuju GPIO 32. |
| **DHT22** | `DATA` | **GPIO 33** | Pasang resistor *pull-up* 4.7kΩ–10kΩ ke **3.3V** (sebagian modul PCB sudah memiliki pull-up terpasang). |
| **Flame IR** | `AO` | **GPIO 35** (`ADC1_CH7`) | GPIO 35 adalah pin *input-only* ADC1 yang aman saat Wi-Fi aktif. Jika modul disuplai 5V dan tegangan `AO` saat gelap mendekati 5V, pasang pembagi tegangan agar tidak melebihi batas 3.3V ESP32. |
| **Buzzer** | `+` / Signal | **GPIO 23** | Jangan menyambung buzzer berarus tinggi langsung ke pin GPIO (maks ~12–20mA). Gunakan driver transistor NPN/MOSFET dari suplai 5V dengan *ground* bersama. |
| **Power & GND** | `VCC` / `GND` | `5V (VIN)` / `3.3V` / `GND` | Seluruh modul **wajib terhubung ke Ground (GND) bersama**. Gunakan catu daya eksternal 5V >= 1A karena pemanas internal MQ-2 menarik arus ~150–180mA. |

## 3. Polaritas & Hysteresis Sensor Api Analog

Modul Flame IR analog umumnya menurunkan tegangan `AO` (ADC turun) ketika mendeteksi radiasi inframerah nyala api (`FLAME_ANALOG_ACTIVE_LOW = true`). Nilai ini dikonfigurasi pada `config.h`:

```cpp
#define FLAME_ANALOG_ACTIVE_LOW true
#define FLAME_THRESHOLD_ON      1600
#define FLAME_THRESHOLD_OFF     2000
```

Uji terlebih dahulu pembacaan ADC `flameAdc` saat ruangan gelap/terang dan saat ada nyala api terkendali; ubah `FLAME_ANALOG_ACTIVE_LOW` ke `false` bila modul Anda menaikkan tegangan saat ada api, serta sesuaikan ambang `FLAME_THRESHOLD_ON` dan `FLAME_THRESHOLD_OFF`.

## 4. Kalibrasi & Catatan Ilmiah

1. **MQ-2 ADC bukan ppm:** Nilai pembacaan `mq2` pada sistem ini adalah nilai kuantisasi ADC 12-bit (`0–4095`), **bukan** satuan ppm terkalibrasi.
2. **Warm-up MQ-2:** Elemen pemanas MQ-2 membutuhkan waktu pemanasan (*burn-in* awal sesuai datasheet, serta `MQ2_WARMUP_MS` 30 detik pada setiap *boot* di firmware) sebelum status aktivasi MQ-2 diizinkan memicu keputusan deteksi.
3. **Suhu & Kelembapan (DHT22):** Data suhu dan kelembapan tetap dipantau secara realtime, dicatat ke history/dataset penelitian, serta dihitung sebagai metode pembanding tunggal (`decisions.temperature`). Namun karena respons termal DHT22 lambat/bertahap, suhu **tidak** dimasukkan ke gerbang keputusan cepat fusi (`FUSION_INCLUDE_TEMPERATURE = 0` di `config.h`) agar fusi cepat berfokus pada **MQ-2 + Flame IR**.
4. **Penentuan Ambang Final:** Nilai `MQ2_THRESHOLD_ON`, `MQ2_THRESHOLD_OFF`, `FLAME_THRESHOLD_ON`, `FLAME_THRESHOLD_OFF`, `CHECK_DURATION_MS`, dan aturan kombinasi (`FUSION_MIN_ACTIVE_INDICATORS = 2`) merupakan kandidat awal. Nilai final harus ditetapkan lewat uji pendahuluan, lalu dibekukan dengan memperbarui `CONFIG_VERSION` sebelum pengambilan data uji akhir.

## 5. Keamanan TLS, Firmware & Flash Wear

1. Salin `firmware/esp32_fire_detection/secrets.example.h` menjadi `secrets.h` dan isi kredensial Wi-Fi, `FIREBASE_WEB_API_KEY`, `FIREBASE_RTDB_HOST`, akun perangkat (`DEVICE_AUTH_EMAIL`, `DEVICE_AUTH_PASSWORD`), dan sertifikat Root CA Google Trust Services (`FIREBASE_ROOT_CA`).
2. **Jangan** menaruh *Database Secret* atau *Service Account Private Key* pada firmware.
3. **Strategi Flash Wear:** Firmware tidak menulis ke *flash* (SPIFFS/Preferences) pada pembacaan sensor normal. Antrean offline disimpan di RAM melalui `BoundedOfflineQueue` (`OFFLINE_QUEUE_CAPACITY = 32`) sehingga umur *flash* ESP32 terjaga. Jika antrean penuh saat internet terputus lama, penghitung `lostSamples` dinaikkan dan dilaporkan melalui *heartbeat*.
4. **Alarm Independen:** Buzzer lokal dikendalikan langsung oleh state machine fusi di ESP32. Pemutusan Wi-Fi atau Firebase **tidak menghentikan** deteksi maupun bunyi buzzer lokal. Tidak ada fitur *remote disable buzzer* dari web.
