import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getWibCutoffDateKey,
  getWibDateKey,
  normalizeUsername,
  usernameToInternalEmail,
  validatePassword,
  ValidationError
} from '../../server/validation.js';
import { countActiveAdmins } from '../../server/accounts.service.js';
import { selectExpiredPartitions } from '../../server/retention.service.js';
import { RingBuffer } from '../../public/assets/js/core/store.js';
import { sanitizeCsvCell } from '../../public/assets/js/utils/security.js';
import { wibDateBoundaryToEpoch } from '../../public/assets/js/utils/date.js';

test('Username normalization is case-insensitive and maps consistently', () => {
  assert.equal(normalizeUsername('  AdMin_01 '), 'admin_01');
  assert.equal(usernameToInternalEmail('EfriAdi'), 'efriadi@users.fusion.local');
  assert.throws(() => normalizeUsername('bad user!'), ValidationError);
});

test('Password policy enforces complexity and blocks demo credential in production', () => {
  assert.throws(() => validatePassword('admin', { isProduction: true }), ValidationError);
  assert.throws(() => validatePassword('weakpass', { isProduction: false }), ValidationError);
  assert.equal(validatePassword('StrongPass1', { isProduction: true }), 'StrongPass1');
});

test('Active admin counter protects last active ADMIN', () => {
  const users = {
    u1: { role: 'ADMIN', active: true },
    u2: { role: 'ADMIN', active: false },
    u3: { role: 'USER', active: true }
  };
  assert.equal(countActiveAdmins(users), 1);
});

test('WIB Asia/Jakarta date boundaries and partition retention selection work without UTC drift', () => {
  // 2026-12-03T17:30:00Z is 2026-12-04 00:30:00 WIB!
  const utcEveningMs = Date.parse('2026-12-03T17:30:00.000Z');
  assert.equal(getWibDateKey(utcEveningMs), '2026-12-04');

  const startWib = wibDateBoundaryToEpoch('2026-12-04', false);
  const endWib = wibDateBoundaryToEpoch('2026-12-04', true);
  assert.equal(endWib - startWib, 86399999);

  const cutoff = getWibCutoffDateKey(7, Date.parse('2026-12-10T05:00:00+07:00'));
  assert.equal(cutoff, '2026-12-03');

  const expired = selectExpiredPartitions(
    ['2026-11-25', '2026-12-02', '2026-12-03', '2026-12-10', 'invalid-key'],
    cutoff
  );
  assert.deepEqual(expired, ['2026-11-25', '2026-12-02']);
});

test('RingBuffer caps memory growth at configured capacity', () => {
  const buf = new RingBuffer(15);
  for (let i = 1; i <= 40; i += 1) {
    buf.push(i);
  }
  assert.equal(buf.length, 15);
  assert.deepEqual(buf.toArray()[0], 26);
  assert.deepEqual(buf.toArray()[14], 40);
});

test('CSV cell sanitizer neutralizes spreadsheet formula injection', () => {
  assert.equal(sanitizeCsvCell('=CMD()'), "'=CMD()");
  assert.equal(sanitizeCsvCell('+123'), "'+123");
  assert.equal(sanitizeCsvCell('normal,text'), '"normal,text"');
});
