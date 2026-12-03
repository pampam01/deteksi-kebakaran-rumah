import crypto from 'node:crypto';

export const ALLOWED_ROLES = Object.freeze(['ADMIN', 'USER']);
export const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;
export const DEVICE_ID_REGEX = /^[a-z0-9_-]{3,48}$/i;
export const INTERNAL_EMAIL_DOMAIN = 'users.fusion.local';
export const DEVICE_EMAIL_DOMAIN = 'device.fusion.local';

export class ValidationError extends Error {
  constructor(message, code = 'VALIDATION_ERROR', statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function normalizeUsername(rawUsername) {
  if (typeof rawUsername !== 'string') {
    throw new ValidationError('Username harus berupa teks', 'INVALID_USERNAME');
  }
  const normalized = rawUsername.trim().toLowerCase();
  if (!USERNAME_REGEX.test(normalized)) {
    throw new ValidationError(
      'Username harus 3–32 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung)',
      'INVALID_USERNAME'
    );
  }
  if (normalized === 'all' || normalized === 'system') {
    throw new ValidationError('Username tidak diizinkan', 'RESERVED_USERNAME');
  }
  return normalized;
}

export function usernameToInternalEmail(username) {
  const normalized = normalizeUsername(username);
  return `${normalized}@${INTERNAL_EMAIL_DOMAIN}`;
}

export function validateDisplayName(rawName) {
  if (typeof rawName !== 'string') {
    throw new ValidationError('Nama lengkap wajib diisi', 'INVALID_DISPLAY_NAME');
  }
  const cleaned = rawName.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (cleaned.length < 2 || cleaned.length > 80) {
    throw new ValidationError('Nama lengkap harus 2–80 karakter', 'INVALID_DISPLAY_NAME');
  }
  return cleaned;
}

export function validateRole(rawRole) {
  if (typeof rawRole !== 'string') {
    throw new ValidationError('Role wajib diisi', 'INVALID_ROLE');
  }
  const upper = rawRole.trim().toUpperCase();
  if (!ALLOWED_ROLES.includes(upper)) {
    throw new ValidationError('Role harus ADMIN atau USER', 'INVALID_ROLE');
  }
  return upper;
}

export function validatePassword(rawPassword, { isProduction = false } = {}) {
  if (typeof rawPassword !== 'string') {
    throw new ValidationError('Password wajib diisi', 'INVALID_PASSWORD');
  }
  if (rawPassword.length < 8 || rawPassword.length > 128) {
    throw new ValidationError('Password harus 8–128 karakter', 'WEAK_PASSWORD');
  }
  const hasLower = /[a-z]/.test(rawPassword);
  const hasUpper = /[A-Z]/.test(rawPassword);
  const hasDigit = /\d/.test(rawPassword);
  if (!hasLower || !hasUpper || !hasDigit) {
    throw new ValidationError(
      'Password harus mengandung huruf besar, huruf kecil, dan angka',
      'WEAK_PASSWORD'
    );
  }
  if (isProduction && rawPassword.toLowerCase() === 'admin') {
    throw new ValidationError('Kredensial demo dilarang pada production', 'DEMO_PASSWORD_FORBIDDEN');
  }
  return rawPassword;
}

export function validateRetentionSettings(input) {
  if (!input || typeof input !== 'object') {
    throw new ValidationError('Konfigurasi retensi tidak valid', 'INVALID_RETENTION');
  }
  const operationalHistoryDays = Number(input.operationalHistoryDays);
  const auditLogsDays = Number(input.auditLogsDays);
  const maxExperimentSamples = Number(input.maxExperimentSamples);
  const maxStorageBytes = Number(input.maxStorageBytes);

  if (!Number.isInteger(operationalHistoryDays) || operationalHistoryDays < 1 || operationalHistoryDays > 365) {
    throw new ValidationError('Retensi history operasional harus 1–365 hari', 'INVALID_RETENTION');
  }
  if (!Number.isInteger(auditLogsDays) || auditLogsDays < 1 || auditLogsDays > 365) {
    throw new ValidationError('Retensi audit log harus 1–365 hari', 'INVALID_RETENTION');
  }
  if (!Number.isInteger(maxExperimentSamples) || maxExperimentSamples < 100 || maxExperimentSamples > 500000) {
    throw new ValidationError('Batas sampel eksperimen harus 100–500000', 'INVALID_RETENTION');
  }
  if (!Number.isFinite(maxStorageBytes) || maxStorageBytes < 1024 || maxStorageBytes > 5 * 1024 * 1024 * 1024) {
    throw new ValidationError('Batas storage eksperimen tidak valid', 'INVALID_RETENTION');
  }

  return {
    operationalHistoryDays,
    auditLogsDays,
    maxExperimentSamples,
    maxStorageBytes
  };
}

export function sanitizeText(value, maxLen = 160) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

export function getWibDateKey(epochMs = Date.now()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  return formatter.format(new Date(epochMs));
}

export function getWibCutoffDateKey(daysToKeep, nowMs = Date.now()) {
  const days = Math.max(1, Number(daysToKeep) || 7);
  const cutoffMs = nowMs - days * 24 * 60 * 60 * 1000;
  return getWibDateKey(cutoffMs);
}

export function timingSafeEqualString(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
