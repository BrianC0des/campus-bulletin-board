const SHORT_DEVICE_ID_LENGTH = 8;

// The API exposes only the display UUID as device identity; show a short form and keep the full value in a tooltip.
export function shortDeviceId(id) {
  const value = String(id ?? '').trim();
  return value ? value.slice(0, SHORT_DEVICE_ID_LENGTH).toUpperCase() : '—';
}

export function parseTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatAbsolute(date) {
  return date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatRelative(date, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - date.getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function describeLastSeen(value, now = Date.now()) {
  const date = parseTimestamp(value);
  if (!date) return null;
  return { iso: date.toISOString(), absolute: formatAbsolute(date), relative: formatRelative(date, now) };
}

// Online state is computed server-side from the heartbeat window; the UI never derives it from timestamps.
export function getConnection(display) {
  if (!display?.is_paired) return { key: 'pending', label: 'Not connected', badge: 'offline', glyph: '○' };
  if (display.is_online) return { key: 'online', label: 'Online', badge: 'online', glyph: '●' };
  return { key: 'offline', label: 'Offline', badge: 'standby', glyph: '○' };
}
