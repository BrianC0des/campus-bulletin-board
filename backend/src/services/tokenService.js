import crypto from 'crypto';
import { query } from '../config/db.js';

const TOKEN_EXPIRY_HOURS = 48;

/**
 * Generate a cryptographically secure random action token and store its SHA-256 hash in DB.
 * Returns the raw token string (to be embedded in the email link).
 */
export async function createActionToken({ announcementId, action, adviserEmail, adviserId = null }) {
  if (!announcementId || !action || !adviserEmail) {
    throw new Error('announcementId, action, and adviserEmail are required to create an action token');
  }

  // 32 random bytes => 64 hex characters raw token
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

  const expiresAt = new Date(Date.now() + TOKEN_EXPIRY_HOURS * 3600 * 1000);

  await query(
    `INSERT INTO action_tokens (announcement_id, token_hash, action, adviser_email, adviser_id, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [announcementId, tokenHash, action, adviserEmail.toLowerCase().trim(), adviserId, expiresAt]
  );

  return { rawToken, expiresAt };
}

/**
 * Validates a raw action token without consuming it (safe for pre-flight GET rendering).
 */
export async function validateActionToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') {
    return { valid: false, error: 'Token is missing or invalid' };
  }

  const tokenHash = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');

  const res = await query(
    `SELECT t.id, t.announcement_id, t.action, t.adviser_email, t.adviser_id, t.expires_at, t.used_at,
            a.title AS announcement_title, a.body AS announcement_body, a.image_url, a.image_urls, a.video_url, a.video_duration, a.display_status,
            a.target_scope, u.full_name AS author_name, so.name AS organization_name
     FROM action_tokens t
     JOIN announcements a ON t.announcement_id = a.id
     JOIN users u ON a.author_id = u.id
     LEFT JOIN student_organizations so ON a.organization_id = so.id
     WHERE t.token_hash = $1`,
    [tokenHash]
  );

  if (res.rows.length === 0) {
    return { valid: false, error: 'Action token not found or invalid' };
  }

  const record = res.rows[0];

  if (record.used_at) {
    return { valid: false, error: 'This action token has already been used', record };
  }

  if (new Date() > new Date(record.expires_at)) {
    return { valid: false, error: 'This action token has expired', record };
  }

  return { valid: true, record, tokenHash };
}

/**
 * Consumes an action token atomically and returns the token record.
 */
export async function consumeActionToken(rawToken) {
  const check = await validateActionToken(rawToken);
  if (!check.valid) {
    return check;
  }

  const res = await query(
    `UPDATE action_tokens
     SET used_at = CURRENT_TIMESTAMP
     WHERE token_hash = $1 AND used_at IS NULL
     RETURNING *`,
    [check.tokenHash]
  );

  if (res.rows.length === 0) {
    return { valid: false, error: 'Action token was already consumed' };
  }

  return { valid: true, record: check.record };
}
