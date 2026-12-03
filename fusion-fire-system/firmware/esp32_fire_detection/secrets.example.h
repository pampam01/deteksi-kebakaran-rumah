#ifndef SECRETS_EXAMPLE_H
#define SECRETS_EXAMPLE_H

// Copy this file to secrets.h (gitignored) and fill in your credentials.
// NEVER commit secrets.h, Firebase Admin private keys, or database secrets.

#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// Firebase Web API Key (public project identifier) & RTDB HTTPS host (without https://)
#define FIREBASE_WEB_API_KEY "YOUR_FIREBASE_WEB_API_KEY"
#define FIREBASE_RTDB_HOST "your-firebase-project-id-default-rtdb.asia-southeast1.firebasedatabase.app"

// Dedicated ESP32 device account created via: npm run register-device
#define DEVICE_AUTH_EMAIL "esp32-001@device.fusion.local"
#define DEVICE_AUTH_PASSWORD "YOUR_DEVICE_ACCOUNT_PASSWORD"

// Optional PEM Root CA (Google Trust Services / DigiCert) for strict TLS verification
// Leave empty only if using a custom root bundle configured in network.cpp
#define FIREBASE_ROOT_CA \
"-----BEGIN CERTIFICATE-----\n" \
"REPLACE_WITH_GOOGLE_TRUST_SERVICES_ROOT_CA_PEM\n" \
"-----END CERTIFICATE-----\n"

#endif
