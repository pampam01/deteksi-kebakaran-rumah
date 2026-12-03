import {
  enforceRateLimit,
  handleApiError,
  HttpError,
  parseJsonBody,
  requireAdmin,
  sendJson
} from '../server/auth-middleware.js';
import {
  createAccount,
  deleteAccount,
  listAccounts,
  updateAccount
} from '../server/accounts.service.js';

function getQueryParam(req, name) {
  if (req.query && req.query[name] !== undefined) {
    return String(req.query[name]);
  }
  const url = new URL(req.url || '/', 'http://localhost');
  return url.searchParams.get(name) || '';
}

export default async function handler(req, res) {
  try {
    const admin = await requireAdmin(req);
    await enforceRateLimit(req, `accounts:${admin.uid}`, { maxRequests: 60, windowMs: 60000 });

    if (req.method === 'GET') {
      const search = getQueryParam(req, 'search');
      const role = getQueryParam(req, 'role');
      const accounts = await listAccounts({ search, role });
      return sendJson(res, 200, { ok: true, data: accounts });
    }

    if (req.method === 'POST') {
      const body = await parseJsonBody(req);
      const created = await createAccount(body, admin);
      return sendJson(res, 201, { ok: true, data: created });
    }

    if (req.method === 'PATCH') {
      const body = await parseJsonBody(req);
      const uid = body?.uid || getQueryParam(req, 'uid');
      const updated = await updateAccount(uid, body, admin);
      return sendJson(res, 200, { ok: true, data: updated });
    }

    if (req.method === 'DELETE') {
      let uid = getQueryParam(req, 'uid');
      if (!uid) {
        const body = await parseJsonBody(req);
        uid = body?.uid || '';
      }
      const deleted = await deleteAccount(uid, admin);
      return sendJson(res, 200, { ok: true, data: deleted });
    }

    throw new HttpError('Metode HTTP tidak didukung', 'METHOD_NOT_ALLOWED', 405);
  } catch (err) {
    return handleApiError(res, err);
  }
}
