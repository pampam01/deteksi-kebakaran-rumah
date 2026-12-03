export const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

export function normalizeUsername(raw) {
  return String(raw || '').trim().toLowerCase();
}

export function validateUsernameInput(raw) {
  const normalized = normalizeUsername(raw);
  if (!USERNAME_REGEX.test(normalized)) {
    return { valid: false, message: 'Username harus 3–32 karakter (a-z, 0-9, ., _, -).' };
  }
  return { valid: true, value: normalized };
}

export function validatePasswordStrength(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return { valid: false, message: 'Password harus 8–128 karakter.' };
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return {
      valid: false,
      message: 'Password wajib mengandung huruf besar, huruf kecil, dan angka.'
    };
  }
  return { valid: true };
}

export function usernameToInternalEmail(username) {
  return `${normalizeUsername(username)}@users.fusion.local`;
}
