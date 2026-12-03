import {
  enforceRateLimit,
  handleApiError,
  HttpError,
  parseJsonBody,
  sendJson,
  verifyAuthenticatedUser
} from '../server/auth-middleware.js';
import { changeOwnPassword, resetUserPassword } from '../server/accounts.service.js';

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') {
      throw new HttpError('Metode HTTP tidak didukung', 'METHOD_NOT_ALLOWED', 405);
    }

    const user = await verifyAuthenticatedUser(req);
    await enforceRateLimit(req, `password:${user.uid}`, { maxRequests: 15, windowMs: 60000 });

    const body = await parseJsonBody(req);
    const targetUid = typeof body?.targetUid === 'string' ? body.targetUid.trim() : '';
    const newPassword = body?.newPassword;

    if (targetUid && targetUid !== user.uid) {
      if (user.role !== 'ADMIN') {
        throw new HttpError('Hanya ADMIN yang dapat mereset password pengguna lain', 'FORBIDDEN', 403);
      }
      const result = await resetUserPassword(targetUid, newPassword, user);
      return sendJson(res, 200, { ok: true, data: result });
    }

    const result = await changeOwnPassword(newPassword, user);
    return sendJson(res, 200, { ok: true, data: result });
  } catch (err) {
    return handleApiError(res, err);
  }
}
