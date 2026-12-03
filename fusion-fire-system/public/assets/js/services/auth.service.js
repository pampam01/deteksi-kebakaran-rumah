import {
  EmailAuthProvider,
  get,
  onAuthStateChanged,
  reauthenticateWithCredential,
  ref,
  signInWithEmailAndPassword,
  signOut
} from '../../vendor/firebase-sdk.js';
import { getFirebaseClients } from '../config/firebase.js';
import { usernameToInternalEmail, validateUsernameInput } from '../utils/validation.js';

async function fetchUserProfileWithFallback(db, uid, idToken, databaseURL) {
  try {
    const snap = await Promise.race([
      get(ref(db, `users/${uid}`)),
      new Promise((_, reject) => setTimeout(() => reject(new Error('RTDB_GET_TIMEOUT')), 2500))
    ]);
    return snap.val();
  } catch {
    const base = String(databaseURL || '').replace(/\/$/, '');
    const res = await fetch(`${base}/users/${uid}.json?auth=${encodeURIComponent(idToken)}`);
    if (!res.ok) {
      throw new Error(`Gagal memuat profil akun (${res.status}).`);
    }
    return res.json();
  }
}

export async function loginWithUsername(rawUsername, password) {
  const check = validateUsernameInput(rawUsername);
  if (!check.valid) {
    throw new Error(check.message);
  }
  if (!password) {
    throw new Error('Password wajib diisi.');
  }

  const { auth, db, config } = await getFirebaseClients();
  const email = usernameToInternalEmail(check.value);
  const credential = await signInWithEmailAndPassword(auth, email, password);
  const tokenResult = await credential.user.getIdTokenResult(true);
  const claims = tokenResult.claims || {};

  if (claims.active !== true || (claims.role !== 'ADMIN' && claims.role !== 'USER')) {
    await signOut(auth);
    throw new Error('Akun belum aktif atau tidak memiliki role otorisasi.');
  }

  const profile = await fetchUserProfileWithFallback(
    db,
    credential.user.uid,
    tokenResult.token,
    config.databaseURL
  );
  if (!profile || profile.active !== true) {
    await signOut(auth);
    throw new Error('Profil akun dinonaktifkan.');
  }

  return {
    uid: credential.user.uid,
    username: profile.username,
    displayName: profile.displayName || profile.username,
    role: profile.role,
    active: true
  };
}

export async function logoutCurrentUser() {
  const { auth } = await getFirebaseClients();
  await signOut(auth);
}

export async function getFreshIdToken(forceRefresh = false) {
  const { auth } = await getFirebaseClients();
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
}

export async function subscribeAuthSession(onSession) {
  const { auth, db, config } = await getFirebaseClients();
  return onAuthStateChanged(auth, async (firebaseUser) => {
    if (!firebaseUser) {
      onSession(null);
      return;
    }

    try {
      const tokenResult = await firebaseUser.getIdTokenResult();
      const claims = tokenResult.claims || {};
      if (claims.active !== true || (claims.role !== 'ADMIN' && claims.role !== 'USER')) {
        await signOut(auth);
        onSession(null);
        return;
      }

      const profile = await fetchUserProfileWithFallback(
        db,
        firebaseUser.uid,
        tokenResult.token,
        config.databaseURL
      );
      if (!profile || profile.active !== true || profile.role !== claims.role) {
        await signOut(auth);
        onSession(null);
        return;
      }

      onSession({
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        username: profile.username,
        displayName: profile.displayName || profile.username,
        role: profile.role,
        active: true
      });
    } catch {
      onSession(null);
    }
  });
}

export async function changeOwnPassword({ currentPassword, newPassword }) {
  const { auth } = await getFirebaseClients();
  const user = auth.currentUser;
  if (!user || !user.email) {
    throw new Error('Sesi pengguna tidak ditemukan.');
  }

  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  const idToken = await user.getIdToken(true);

  const response = await fetch('/api/password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({ newPassword })
  });

  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload?.error?.message || 'Gagal mengubah password.');
  }
  return payload.data;
}
