import { query } from '../config/db.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INSTITUTIONAL_DOMAIN = '@wmsu.edu.ph';

/**
 * Validates that a faculty adviser email is a legitimate institutional address
 * and does not belong to the student being registered or any existing student org member.
 */
export async function validateAdviserEmail(adviserEmail, { studentEmail = null } = {}) {
  const cleanAdv = typeof adviserEmail === 'string' ? adviserEmail.trim().toLowerCase() : '';
  if (!cleanAdv || !EMAIL_RE.test(cleanAdv)) {
    return { valid: false, error: 'Please enter a valid faculty adviser email address.' };
  }

  const tempBypass = (process.env.DEMO_ADVISER_EMAIL || '').trim().toLowerCase();
  const isBypass = Boolean(tempBypass && cleanAdv === tempBypass);

  if (!cleanAdv.endsWith(INSTITUTIONAL_DOMAIN) && !isBypass) {
    return {
      valid: false,
      error: `Faculty adviser email must be an institutional ${INSTITUTIONAL_DOMAIN} address.`,
    };
  }

  if (studentEmail && cleanAdv === String(studentEmail).trim().toLowerCase() && !isBypass) {
    return {
      valid: false,
      error: 'Faculty adviser email cannot be the same as the student account email.',
    };
  }

  if (!isBypass) {
    const studentConflict = await query(
      `SELECT id FROM users
       WHERE LOWER(email) = $1
         AND (organization_id IS NOT NULL
              OR (can_submit = TRUE AND can_publish = FALSE AND can_manage_users = FALSE AND can_manage_displays = FALSE))
       LIMIT 1`,
      [cleanAdv]
    );
    if (studentConflict.rows.length > 0) {
      return {
        valid: false,
        error: 'Adviser email belongs to a registered student/submitter account and cannot be used as a faculty adviser.',
      };
    }
  }

  return { valid: true, email: cleanAdv, error: null };
}
