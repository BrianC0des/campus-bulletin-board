import { query } from '../config/db.js';

export async function createAuthSession(userId, jti, expiresAt, queryFn = query) {
  if (!userId || !jti || !(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
    throw new TypeError('A user ID, token ID, and valid expiry are required to create an auth session.');
  }
  await queryFn(
    'INSERT INTO auth_sessions (jti, user_id, expires_at) VALUES ($1, $2, $3)',
    [jti, userId, expiresAt],
  );
}

export async function isAuthSessionActive(userId, jti, queryFn = query) {
  if (!userId || !jti) return false;
  const result = await queryFn(
    `SELECT 1 FROM auth_sessions
     WHERE jti = $1 AND user_id = $2
       AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
    [jti, userId],
  );
  return result.rows.length > 0;
}

export async function revokeAuthSession(userId, jti, queryFn = query) {
  if (!userId || !jti) return;
  await queryFn(
    `UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP
     WHERE jti = $1 AND user_id = $2 AND revoked_at IS NULL`,
    [jti, userId],
  );
}

// Password changes preserve the session performing the change so the current
// client remains signed in, while every other active session is invalidated.
export async function revokeOtherAuthSessions(userId, currentJti, queryFn = query) {
  if (!userId) return;
  await queryFn(
    `UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP
     WHERE user_id = $1 AND revoked_at IS NULL
       AND ($2::text IS NULL OR jti <> $2)`,
    [userId, currentJti || null],
  );
}
