// Output escaping and input normalisation for announcement content.

const HTML_ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Safe for HTML text nodes and quoted attribute values
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ENTITIES[c]);
}

// Only http(s) URLs and root-relative paths (local uploads) may be used as an image source.
// Returns '' for anything else. The result still needs escapeHtml before going into markup.
export function safeImageUrl(value) {
  const url = String(value ?? '').trim();
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/') && !url.startsWith('//') && !url.includes('\\')) return url;
  return '';
}

// Normalize legacy single-image and current multi-image fields for review previews.
export function safeImageUrls(values, fallback) {
  const candidates = [...(Array.isArray(values) ? values : []), fallback];
  return [...new Set(candidates.map(safeImageUrl).filter(Boolean))].slice(0, 10);
}

// Emails are opened outside the app, so site-relative media paths (/uploads/...) must become absolute.
export function absoluteMediaUrl(value, baseUrl) {
  const url = safeImageUrl(value);
  if (!url || /^https?:\/\//i.test(url)) return url;
  const base = String(baseUrl || '').replace(/\/+$/, '');
  return /^https?:\/\//i.test(base) ? `${base}${url}` : url;
}

// 75 -> "1:15"
export function formatVideoDuration(seconds) {
  const n = Math.round(Number(seconds));
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

// Returns an ISO string, or null when the input is not a usable date.
// A value without a timezone is read as campus time (Asia/Manila), not the server's or database's zone.
export function normalizeDateTime(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i
    .exec(String(value ?? '').trim());
  if (!match) return null;
  const [, day, time = '00:00', zone = '+08:00'] = match;
  // Date.parse rolls 2027-02-30 over into March, so check the calendar day first
  const calendarDay = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== day) return null;
  const ms = Date.parse(`${day}T${time}${zone}`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
