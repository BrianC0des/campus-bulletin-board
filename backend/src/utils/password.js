// Shared password strength validation for registration, admin-created users, and password changes.

export function validatePasswordStrength(password) {
  const pw = typeof password === 'string' ? password.trim() : '';
  if (pw.length < 8) {
    return { valid: false, error: 'Password must be at least 8 characters long.' };
  }
  if (!/[A-Z]/.test(pw)) {
    return { valid: false, error: 'Password must include at least one uppercase letter (A-Z).' };
  }
  if (!/[a-z]/.test(pw)) {
    return { valid: false, error: 'Password must include at least one lowercase letter (a-z).' };
  }
  if (!/[0-9]/.test(pw)) {
    return { valid: false, error: 'Password must include at least one number (0-9).' };
  }
  if (!/[^A-Za-z0-9]/.test(pw)) {
    return { valid: false, error: 'Password must include at least one symbol (e.g. !@#$%^&*).' };
  }
  return { valid: true, error: null };
}
