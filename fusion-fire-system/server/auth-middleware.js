import crypto from 'node:crypto';
import { getAdminAuth, getAdminDatabase } from './firebase-admin.js';
import { timingSafeEqualString } from './validation.js';

export class HttpError extends Error {
  constructor(message, code = 'HTTP_ERROR', statusCode = 500) {
    super(message);
    this.name = 'HttpError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
}

export function sendJson(res, statusCode, payload) {
  applySecurityHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function handleApiError(res, err) {
  const statusCode = err?.statusCode || 500;
  const code = err?.code || 'INTERNAL_ERROR';
  const message =
    statusCode >= 500
      ? 'Terjadi kesalahan internal pada server'
      : err?.message || 'Permintaan tidak valid';

  if (statusCode >= 500) {
    console.error('[API_ERROR]', code, err?.message || err);
  }
  sendJson(res, statusCode, { ok: false, error: { code, message } });
}

export async function parseJsonBody(req, maxBytes = 32768) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string') {
    if (req.body.length > maxBytes) {
      throw new HttpError('Ukuran payload terlalu besar', 'PAYLOAD_TOO_LARGE', 413);
    }
    try {
      return req.body ? JSON.parse(req.body) : {};
    } catch {
      throw new HttpError('Format JSON tidak valid', 'INVALID_JSON', 400);
    }
  }

  return await new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError('Ukuran payload terlalu besar', 'PAYLOAD_TOO_LARGE', 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError('Format JSON tidak valid', 'INVALID_JSON', 400));
      }
    });
    req.on('error', () => {
      reject(new HttpError('Gagal membaca payload', 'BODY_READ_ERROR', 400));
    });
  });
}

export function extractBearerToken(req) {
  const authHeader = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  return token || null;
}

export async function verifyAuthenticatedUser(req) {
  const token = extractBearerToken(req);
  if (!token) {
    throw new HttpError('Autentikasi diperlukan', 'UNAUTHORIZED', 401);
  }

  const adminAuth = getAdminAuth();
  const adminDb = getAdminDatabase();

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token, true);
  } catch (err) {
    const code = err?.code === 'auth/id-token-revoked' ? 'TOKEN_REVOKED' : 'INVALID_TOKEN';
    throw new HttpError('Sesi tidak valid atau telah berakhir', code, 401);
  }

  if (decoded.active !== true || (decoded.role !== 'ADMIN' && decoded.role !== 'USER')) {
    throw new HttpError('Akun tidak memiliki otorisasi aktif', 'FORBIDDEN', 403);
  }

  const [userRecord, dbSnap] = await Promise.all([
    adminAuth.getUser(decoded.uid),
    adminDb.ref(`users/${decoded.uid}`).get()
  ]);

  const profile = dbSnap.val();
  if (userRecord.disabled || !profile || profile.active !== true) {
    throw new HttpError('Akun dinonaktifkan atau belum terdaftar', 'ACCOUNT_DISABLED', 403);
  }

  if (profile.role !== decoded.role) {
    throw new HttpError('Role akun tidak sinkron', 'ROLE_MISMATCH', 403);
  }

  return {
    uid: decoded.uid,
    username: profile.username,
    displayName: profile.displayName || '',
    role: profile.role,
    active: true,
    authTime: Number(decoded.auth_time || 0)
  };
}

export async function requireAdmin(req) {
  const user = await verifyAuthenticatedUser(req);
  if (user.role !== 'ADMIN') {
    throw new HttpError('Hanya ADMIN yang dapat mengakses fitur ini', 'FORBIDDEN', 403);
  }
  return user;
}

export function verifyCronSecret(req) {
  const expected = process.env.CRON_SECRET || '';
  if (!expected || expected.length < 16) {
    return false;
  }
  const token = extractBearerToken(req);
  if (!token) return false;
  return timingSafeEqualString(token, expected);
}

/**
 * Stateless-friendly distributed rate limiter backed by Firebase Realtime Database.
 * Uses a transaction per bucket key so limits hold across serverless instances.
 */
export async function enforceRateLimit(req, scope, { maxRequests = 30, windowMs = 60000 } = {}) {
  const forwarded = req.headers?.['x-forwarded-for'] || '';
  const ip = (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '') ||
    req.socket?.remoteAddress ||
    'unknown';

  const bucketId = crypto
    .createHash('sha256')
    .update(`${scope}:${ip}`)
    .digest('hex')
    .slice(0, 24);

  const now = Date.now();
  const ref = getAdminDatabase().ref(`rateLimits/${bucketId}`);

  const result = await ref.transaction((current) => {
    if (!current || typeof current.resetAt !== 'number' || now >= current.resetAt) {
      return { count: 1, resetAt: now + windowMs };
    }
    return {
      count: (Number(current.count) || 0) + 1,
      resetAt: current.resetAt
    };
  });

  const snapshotVal = result.snapshot.val();
  if (snapshotVal && snapshotVal.count > maxRequests) {
    throw new HttpError(
      'Terlalu banyak permintaan. Coba lagi beberapa saat.',
      'RATE_LIMITED',
      429
    );
  }
}
