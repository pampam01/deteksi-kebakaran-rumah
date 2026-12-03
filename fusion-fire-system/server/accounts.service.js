import { ServerValue } from 'firebase-admin/database';
import { getAdminAuth, getAdminDatabase, isProductionEnvironment } from './firebase-admin.js';
import { HttpError } from './auth-middleware.js';
import {
  getWibDateKey,
  normalizeUsername,
  sanitizeText,
  usernameToInternalEmail,
  validateDisplayName,
  validatePassword,
  validateRole
} from './validation.js';

export function countActiveAdmins(usersMap) {
  if (!usersMap || typeof usersMap !== 'object') return 0;
  let count = 0;
  for (const user of Object.values(usersMap)) {
    if (user && user.role === 'ADMIN' && user.active === true) {
      count += 1;
    }
  }
  return count;
}

export async function writeAuditLog({ actorUid, actorUsername, action, targetUid = '', targetUsername = '', details = '' }) {
  const adminDb = getAdminDatabase();
  const dateKey = getWibDateKey();
  const logRef = adminDb.ref(`auditLogs/${dateKey}`).push();
  await logRef.set({
    actorUid: sanitizeText(actorUid, 64),
    actorUsername: sanitizeText(actorUsername, 40),
    action: sanitizeText(action, 48),
    targetUid: sanitizeText(targetUid, 64),
    targetUsername: sanitizeText(targetUsername, 40),
    details: sanitizeText(details, 200),
    timestamp: ServerValue.TIMESTAMP
  });
}

export async function listAccounts({ search = '', role = '' } = {}) {
  const adminDb = getAdminDatabase();
  const snap = await adminDb.ref('users').get();
  const usersObj = snap.val() || {};

  const searchTerm = sanitizeText(search, 64).toLowerCase();
  const roleFilter = role ? role.trim().toUpperCase() : '';

  const list = Object.entries(usersObj)
    .map(([uid, record]) => ({
      uid,
      username: record.username,
      displayName: record.displayName,
      role: record.role,
      active: Boolean(record.active),
      createdAt: record.createdAt || 0,
      updatedAt: record.updatedAt || 0,
      createdBy: record.createdBy || ''
    }))
    .filter((u) => {
      if (roleFilter && roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (searchTerm) {
        const hay = `${u.username} ${u.displayName}`.toLowerCase();
        if (!hay.includes(searchTerm)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  return list;
}

export async function createAccount(payload, actor) {
  const username = normalizeUsername(payload?.username);
  const displayName = validateDisplayName(payload?.displayName);
  const role = validateRole(payload?.role);
  const password = validatePassword(payload?.password, {
    isProduction: isProductionEnvironment()
  });

  if (payload?.confirmPassword !== undefined && payload.confirmPassword !== password) {
    throw new HttpError('Konfirmasi password tidak cocok', 'PASSWORD_MISMATCH', 400);
  }

  const email = usernameToInternalEmail(username);
  const adminAuth = getAdminAuth();
  const adminDb = getAdminDatabase();

  let userRecord;
  try {
    userRecord = await adminAuth.createUser({
      email,
      password,
      displayName,
      disabled: false
    });
  } catch (err) {
    if (err?.code === 'auth/email-already-exists') {
      throw new HttpError('Username sudah digunakan', 'USERNAME_EXISTS', 409);
    }
    throw err;
  }

  try {
    await adminAuth.setCustomUserClaims(userRecord.uid, {
      role,
      active: true
    });

    const profile = {
      uid: userRecord.uid,
      username,
      displayName,
      role,
      active: true,
      createdAt: ServerValue.TIMESTAMP,
      updatedAt: ServerValue.TIMESTAMP,
      createdBy: actor.username
    };

    await adminDb.ref(`users/${userRecord.uid}`).set(profile);

    await writeAuditLog({
      actorUid: actor.uid,
      actorUsername: actor.username,
      action: 'CREATE_ACCOUNT',
      targetUid: userRecord.uid,
      targetUsername: username,
      details: `Membuat akun role ${role}`
    });

    const saved = await adminDb.ref(`users/${userRecord.uid}`).get();
    return saved.val();
  } catch (err) {
    await adminAuth.deleteUser(userRecord.uid).catch(() => {});
    throw err;
  }
}

export async function updateAccount(targetUid, payload, actor) {
  if (!targetUid || typeof targetUid !== 'string') {
    throw new HttpError('UID akun tidak valid', 'INVALID_UID', 400);
  }

  const adminAuth = getAdminAuth();
  const adminDb = getAdminDatabase();
  const usersSnap = await adminDb.ref('users').get();
  const usersMap = usersSnap.val() || {};
  const existing = usersMap[targetUid];

  if (!existing) {
    throw new HttpError('Akun tidak ditemukan', 'ACCOUNT_NOT_FOUND', 404);
  }

  const nextDisplayName =
    payload?.displayName !== undefined ? validateDisplayName(payload.displayName) : existing.displayName;
  const nextRole = payload?.role !== undefined ? validateRole(payload.role) : existing.role;
  const nextActive = payload?.active !== undefined ? Boolean(payload.active) : Boolean(existing.active);

  const removingAdminPrivilege =
    existing.role === 'ADMIN' &&
    existing.active === true &&
    (nextRole !== 'ADMIN' || nextActive === false);

  if (removingAdminPrivilege && countActiveAdmins(usersMap) <= 1) {
    throw new HttpError(
      'Tidak dapat menonaktifkan atau menurunkan role admin aktif terakhir',
      'LAST_ACTIVE_ADMIN_PROTECTED',
      409
    );
  }

  await adminAuth.updateUser(targetUid, {
    displayName: nextDisplayName,
    disabled: !nextActive
  });

  await adminAuth.setCustomUserClaims(targetUid, {
    role: nextRole,
    active: nextActive
  });

  if (!nextActive || nextRole !== existing.role) {
    await adminAuth.revokeRefreshTokens(targetUid);
  }

  await adminDb.ref(`users/${targetUid}`).update({
    displayName: nextDisplayName,
    role: nextRole,
    active: nextActive,
    updatedAt: ServerValue.TIMESTAMP
  });

  await writeAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    action: 'UPDATE_ACCOUNT',
    targetUid,
    targetUsername: existing.username,
    details: `Update role=${nextRole}, active=${nextActive}`
  });

  const updatedSnap = await adminDb.ref(`users/${targetUid}`).get();
  return updatedSnap.val();
}

export async function deleteAccount(targetUid, actor) {
  if (!targetUid || typeof targetUid !== 'string') {
    throw new HttpError('UID akun tidak valid', 'INVALID_UID', 400);
  }
  if (targetUid === actor.uid) {
    throw new HttpError('Admin tidak dapat menghapus akunnya sendiri', 'SELF_DELETE_FORBIDDEN', 409);
  }

  const adminAuth = getAdminAuth();
  const adminDb = getAdminDatabase();
  const usersSnap = await adminDb.ref('users').get();
  const usersMap = usersSnap.val() || {};
  const existing = usersMap[targetUid];

  if (!existing) {
    throw new HttpError('Akun tidak ditemukan', 'ACCOUNT_NOT_FOUND', 404);
  }

  if (existing.role === 'ADMIN' && existing.active === true && countActiveAdmins(usersMap) <= 1) {
    throw new HttpError(
      'Tidak dapat menghapus admin aktif terakhir',
      'LAST_ACTIVE_ADMIN_PROTECTED',
      409
    );
  }

  await adminAuth.deleteUser(targetUid).catch((err) => {
    if (err?.code !== 'auth/user-not-found') throw err;
  });
  await adminDb.ref(`users/${targetUid}`).remove();

  await writeAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    action: 'DELETE_ACCOUNT',
    targetUid,
    targetUsername: existing.username,
    details: `Menghapus akun role ${existing.role}`
  });

  return { uid: targetUid, deleted: true };
}

export async function resetUserPassword(targetUid, newPassword, actor) {
  if (!targetUid || typeof targetUid !== 'string') {
    throw new HttpError('UID akun tidak valid', 'INVALID_UID', 400);
  }
  const validated = validatePassword(newPassword, {
    isProduction: isProductionEnvironment()
  });

  const adminAuth = getAdminAuth();
  const adminDb = getAdminDatabase();
  const targetSnap = await adminDb.ref(`users/${targetUid}`).get();
  const target = targetSnap.val();

  if (!target) {
    throw new HttpError('Akun tidak ditemukan', 'ACCOUNT_NOT_FOUND', 404);
  }

  await adminAuth.updateUser(targetUid, { password: validated });
  await adminAuth.revokeRefreshTokens(targetUid);
  await adminDb.ref(`users/${targetUid}`).update({ updatedAt: ServerValue.TIMESTAMP });

  await writeAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    action: 'RESET_PASSWORD',
    targetUid,
    targetUsername: target.username,
    details: 'Reset password oleh admin'
  });

  return { uid: targetUid, updated: true };
}

export async function changeOwnPassword(newPassword, actor) {
  const nowSec = Math.floor(Date.now() / 1000);
  if (!actor.authTime || nowSec - actor.authTime > 300) {
    throw new HttpError(
      'Autentikasi ulang diperlukan sebelum mengubah password',
      'REAUTHENTICATION_REQUIRED',
      403
    );
  }

  const validated = validatePassword(newPassword, {
    isProduction: isProductionEnvironment()
  });

  const adminAuth = getAdminAuth();
  const adminDb = getAdminDatabase();
  await adminAuth.updateUser(actor.uid, { password: validated });
  await adminAuth.revokeRefreshTokens(actor.uid);
  await adminDb.ref(`users/${actor.uid}`).update({ updatedAt: ServerValue.TIMESTAMP });

  await writeAuditLog({
    actorUid: actor.uid,
    actorUsername: actor.username,
    action: 'CHANGE_OWN_PASSWORD',
    targetUid: actor.uid,
    targetUsername: actor.username,
    details: 'Pengguna mengubah password sendiri'
  });

  return { uid: actor.uid, updated: true };
}
