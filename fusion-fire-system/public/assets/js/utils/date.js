const WIB_TIMEZONE = 'Asia/Jakarta';

const dateFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: WIB_TIMEZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
});

const timeFormatter = new Intl.DateTimeFormat('id-ID', {
  timeZone: WIB_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

const dateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: WIB_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const partsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: WIB_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

export function isValidEpochMs(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function formatWibDate(epochMs) {
  if (!isValidEpochMs(epochMs)) return '--/--/----';
  return dateFormatter.format(new Date(epochMs));
}

export function formatWibTime(epochMs, { withSuffix = true } = {}) {
  if (!isValidEpochMs(epochMs)) return withSuffix ? '--:--:-- WIB' : '--:--:--';
  const formatted = timeFormatter.format(new Date(epochMs)).replace(/\./g, ':');
  return withSuffix ? `${formatted} WIB` : formatted;
}

export function formatWibDateTime(epochMs) {
  if (!isValidEpochMs(epochMs)) return '--/--/---- --:--:-- WIB';
  return `${formatWibDate(epochMs)} ${formatWibTime(epochMs)}`;
}

export function getWibDateKey(epochMs = Date.now()) {
  if (!isValidEpochMs(epochMs)) return dateKeyFormatter.format(new Date());
  return dateKeyFormatter.format(new Date(epochMs));
}

/**
 * Converts a YYYY-MM-DD WIB calendar date into UTC epoch ms boundaries.
 * Asia/Jakarta is fixed UTC+07:00 year-round (no DST).
 */
export function wibDateBoundaryToEpoch(dateKey, endOfDay = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || ''))) return null;
  const suffix = endOfDay ? 'T23:59:59.999+07:00' : 'T00:00:00.000+07:00';
  const ms = Date.parse(`${dateKey}${suffix}`);
  return Number.isFinite(ms) ? ms : null;
}

export function enumerateWibDateKeys(startDateKey, endDateKey, maxDays = 60) {
  const startMs = wibDateBoundaryToEpoch(startDateKey, false);
  const endMs = wibDateBoundaryToEpoch(endDateKey, false);
  if (startMs === null || endMs === null || startMs > endMs) return [];

  const keys = [];
  const oneDayMs = 24 * 60 * 60 * 1000;
  for (let cur = startMs; cur <= endMs && keys.length < maxDays; cur += oneDayMs) {
    keys.push(getWibDateKey(cur));
  }
  return keys;
}

export function formatReportFilenameTimestamp(epochMs = Date.now()) {
  const parts = partsFormatter.formatToParts(new Date(epochMs));
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}_${map.hour}-${map.minute}`;
}
