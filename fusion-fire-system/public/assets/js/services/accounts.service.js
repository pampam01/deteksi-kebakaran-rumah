import { getFreshIdToken } from './auth.service.js';

async function apiRequest(path, { method = 'GET', body = null } = {}) {
  const token = await getFreshIdToken();
  if (!token) {
    throw new Error('Sesi autentikasi berakhir. Silakan login kembali.');
  }

  const headers = {
    Authorization: `Bearer ${token}`
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(path, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });

  const payload = await response.json();
  if (!response.ok || !payload.ok) {
    throw new Error(payload?.error?.message || `Permintaan gagal (${response.status})`);
  }
  return payload.data;
}

export async function listAccounts({ search = '', role = 'ALL' } = {}) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (role && role !== 'ALL') params.set('role', role);
  const qs = params.toString();
  return apiRequest(`/api/accounts${qs ? `?${qs}` : ''}`);
}

export async function createAccount(data) {
  return apiRequest('/api/accounts', { method: 'POST', body: data });
}

export async function updateAccount(data) {
  return apiRequest('/api/accounts', { method: 'PATCH', body: data });
}

export async function deleteAccount(uid) {
  return apiRequest(`/api/accounts?uid=${encodeURIComponent(uid)}`, { method: 'DELETE' });
}

export async function adminResetPassword(targetUid, newPassword) {
  return apiRequest('/api/password', {
    method: 'POST',
    body: { targetUid, newPassword }
  });
}

export async function previewCleanup() {
  return apiRequest('/api/cleanup?dryRun=true', { method: 'GET' });
}

export async function executeCleanup() {
  return apiRequest('/api/cleanup', { method: 'POST', body: { dryRun: false } });
}
