import {
  enforceRateLimit,
  handleApiError,
  HttpError,
  parseJsonBody,
  requireAdmin,
  sendJson,
  verifyCronSecret
} from '../server/auth-middleware.js';
import { runOperationalCleanup } from '../server/retention.service.js';

function getDryRunFromQuery(req) {
  if (req.query && req.query.dryRun !== undefined) {
    return req.query.dryRun !== 'false';
  }
  const url = new URL(req.url || '/', 'http://localhost');
  const raw = url.searchParams.get('dryRun');
  return raw === null ? true : raw !== 'false';
}

export default async function handler(req, res) {
  try {
    const isCron = verifyCronSecret(req);

    if (req.method === 'GET') {
      if (isCron) {
        const result = await runOperationalCleanup({ dryRun: false }, null);
        return sendJson(res, 200, { ok: true, data: result });
      }
      const admin = await requireAdmin(req);
      await enforceRateLimit(req, `cleanup:${admin.uid}`, { maxRequests: 15, windowMs: 60000 });
      const dryRun = getDryRunFromQuery(req);
      const result = await runOperationalCleanup({ dryRun }, admin);
      return sendJson(res, 200, { ok: true, data: result });
    }

    if (req.method === 'POST') {
      if (isCron) {
        const result = await runOperationalCleanup({ dryRun: false }, null);
        return sendJson(res, 200, { ok: true, data: result });
      }
      const admin = await requireAdmin(req);
      await enforceRateLimit(req, `cleanup:${admin.uid}`, { maxRequests: 10, windowMs: 60000 });
      const body = await parseJsonBody(req);
      const dryRun = body?.dryRun !== false;
      const result = await runOperationalCleanup({ dryRun }, admin);
      return sendJson(res, 200, { ok: true, data: result });
    }

    throw new HttpError('Metode HTTP tidak didukung', 'METHOD_NOT_ALLOWED', 405);
  } catch (err) {
    return handleApiError(res, err);
  }
}
