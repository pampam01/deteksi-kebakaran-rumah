import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';

let cachedApp = null;

function normalizePrivateKey(rawKey) {
  if (!rawKey) return '';
  return rawKey.replace(/\\n/g, '\n');
}

export function isEmulatorEnvironment() {
  return Boolean(
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||
    process.env.FIREBASE_DATABASE_EMULATOR_HOST
  );
}

export function isProductionEnvironment() {
  return (
    process.env.VERCEL_ENV === 'production' ||
    (process.env.NODE_ENV === 'production' && !isEmulatorEnvironment())
  );
}

export function getFirebaseAdminApp() {
  if (cachedApp) return cachedApp;
  if (getApps().length > 0) {
    cachedApp = getApps()[0];
    return cachedApp;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || (isEmulatorEnvironment() ? 'demo-fusion-fire' : '');
  const databaseURL =
    process.env.FIREBASE_DATABASE_URL ||
    (isEmulatorEnvironment() ? `https://${projectId}-default-rtdb.firebaseio.com` : '');

  if (!databaseURL) {
    throw new Error('FIREBASE_DATABASE_URL is not configured');
  }

  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (clientEmail && privateKey && projectId) {
    cachedApp = initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey
      }),
      databaseURL
    });
    return cachedApp;
  }

  if (isEmulatorEnvironment()) {
    cachedApp = initializeApp({
      projectId,
      databaseURL,
      credential: {
        getAccessToken: async () => ({
          access_token: 'owner',
          expires_in: 3600
        })
      }
    });
    return cachedApp;
  }

  throw new Error(
    'Missing Firebase Admin credentials (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, FIREBASE_DATABASE_URL)'
  );
}

export function getAdminAuth() {
  return getAuth(getFirebaseAdminApp());
}

export function getAdminDatabase() {
  return getDatabase(getFirebaseAdminApp());
}

export async function getAdminAccessToken() {
  const app = getFirebaseAdminApp();
  if (isEmulatorEnvironment() && !process.env.FIREBASE_CLIENT_EMAIL) {
    return null;
  }
  const credential = app.options.credential;
  if (!credential || typeof credential.getAccessToken !== 'function') {
    return null;
  }
  const tokenObj = await credential.getAccessToken();
  return tokenObj?.access_token || null;
}
