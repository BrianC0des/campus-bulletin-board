// Shared scope helpers for multi-tenant organizational units (Academic colleges & Admin offices)
//
// Canonical forms:
//   - Campus-wide scope is the token 'ALL'.
//   - Scope codes are compared case-insensitively (stored upper-cased).
//   - Unrestricted managers (Lead Admin with scope_code === 'ALL') return null for allowedScopes().
//   - Scoped coordinators return [scope_code].

export const CAMPUS_WIDE_SCOPE = 'ALL';
export const RESERVED_SCOPE_CODES = ['ALL', 'NONE', 'CAMPUS-WIDE'];
export const RESERVED_COLLEGE_CODES = RESERVED_SCOPE_CODES;

export const isCampusWideValue = (value) =>
  ['ALL', 'CAMPUS-WIDE'].includes(String(value ?? '').trim().toUpperCase());

// 'ALL' for blank / 'ALL' / 'Campus-Wide'; otherwise the trimmed, upper-cased scope code.
export function normalizeScope(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed || isCampusWideValue(trimmed)) return 'ALL';
  return trimmed.toUpperCase();
}

// Backward-compatible alias
export const normalizeCollege = normalizeScope;

// Value stored in displays.scope_code / displays.department
export function normalizeDepartment(value) {
  const normalized = normalizeScope(value);
  return normalized === 'ALL' ? 'Campus-Wide' : normalized;
}

// Returns null for unrestricted (Lead Admin with ALL scope), or array of allowed scope codes
export function allowedScopes(user) {
  if (!user) return [];
  if (user.scope_code === 'ALL') return null;
  return [normalizeScope(user.scope_code)];
}

// Backward-compatible alias
export const allowedColleges = allowedScopes;

export function canAccessScope(user, targetScope) {
  const allowed = allowedScopes(user);
  if (!allowed) return true; // Unrestricted
  return allowed.includes(normalizeScope(targetScope));
}

// Backward-compatible alias
export const canAccessCollege = canAccessScope;

// Values to compare in SQL queries (`= ANY($n)`): returns null for unrestricted users
export function scopeSqlValues(user) {
  const allowed = allowedScopes(user);
  if (!allowed) return null;
  return allowed;
}
