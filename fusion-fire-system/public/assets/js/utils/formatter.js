export function formatNumber(value, decimals = 1, fallback = '--') {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value.toFixed(decimals);
}

export function formatInteger(value, fallback = '--') {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return String(Math.round(value));
}

export function formatPercent(ratio, decimals = 1) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 'N/A';
  return `${(ratio * 100).toFixed(decimals)}%`;
}

export function formatDurationMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return 'N/A';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} dtk`;
}

export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function statusBadgeClass(status) {
  switch (status) {
    case 'NORMAL':
      return 'badge-normal';
    case 'CHECKING':
      return 'badge-checking';
    case 'ALARM':
      return 'badge-alarm';
    default:
      return 'badge-offline';
  }
}

export function statusDisplayText(status) {
  switch (status) {
    case 'NORMAL':
      return 'NORMAL';
    case 'CHECKING':
      return 'CHECKING';
    case 'ALARM':
      return 'ALARM';
    case 'STALE':
      return 'STALE';
    case 'OFFLINE':
      return 'OFFLINE';
    default:
      return 'MENUNGGU DATA';
  }
}
