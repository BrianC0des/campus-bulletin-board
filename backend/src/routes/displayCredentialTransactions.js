// Shared display-credential transaction primitives. Callers own BEGIN/COMMIT/ROLLBACK.
export async function lockDisplayCredentialRows(client, displayId) {
  const display = await client.query('SELECT id FROM displays WHERE id = $1 FOR UPDATE', [displayId]);
  if (display.rows.length !== 1) return false;
  await client.query(
    'SELECT id FROM display_credentials WHERE display_id = $1 ORDER BY id FOR UPDATE',
    [displayId]
  );
  return true;
}

export async function revokeDisplayCredentials(client, displayId) {
  if (!(await lockDisplayCredentialRows(client, displayId))) return { found: false, revokedCount: 0 };
  const revoked = await client.query(
    `UPDATE display_credentials
     SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP
     WHERE display_id = $1 AND status IN ('active', 'pending')
     RETURNING id`,
    [displayId]
  );
  await client.query(
    `UPDATE displays
     SET re_enrollment_code_hash = NULL,
         re_enrollment_expires_at = NULL,
         re_enrollment_created_by = NULL,
         is_online = FALSE,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [displayId]
  );
  return { found: true, revokedCount: revoked.rows.length };
}

// Return a display to its normal pairing flow while preserving its record,
// settings, and announcement assignments. Pending credentials cannot access
// protected playback; the manager must pair the newly displayed code again.
export async function unpairDisplayForPairing(client, displayId) {
  if (!(await lockDisplayCredentialRows(client, displayId))) return { found: false, pendingCount: 0 };
  const pending = await client.query(
    `UPDATE display_credentials
     SET status = 'pending', revoked_at = NULL, activated_at = NULL
     WHERE display_id = $1 AND status IN ('active', 'pending')
     RETURNING id`,
    [displayId]
  );
  await client.query(
    `UPDATE displays
     SET is_paired = FALSE,
         is_online = FALSE,
         pairing_code = NULL,
         previous_pairing_code = NULL,
         pairing_code_prev2 = NULL,
         re_enrollment_code_hash = NULL,
         re_enrollment_expires_at = NULL,
         re_enrollment_created_by = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [displayId]
  );
  return { found: true, pendingCount: pending.rows.length };
}

export async function consumeDisplayReEnrollment(client, codeHash, credentialHash) {
  const candidate = await client.query(
    `SELECT id FROM displays
     WHERE re_enrollment_code_hash = $1
       AND re_enrollment_expires_at > CURRENT_TIMESTAMP
       AND is_paired = TRUE
     FOR UPDATE`,
    [codeHash]
  );
  if (candidate.rows.length !== 1) return { ok: false };
  const displayId = candidate.rows[0].id;
  await client.query(
    'SELECT id FROM display_credentials WHERE display_id = $1 ORDER BY id FOR UPDATE',
    [displayId]
  );
  const claimed = await client.query(
    `UPDATE displays
     SET re_enrollment_code_hash = NULL,
         re_enrollment_expires_at = NULL,
         re_enrollment_created_by = NULL,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $2
       AND re_enrollment_code_hash = $1
       AND re_enrollment_expires_at > CURRENT_TIMESTAMP
       AND is_paired = TRUE
     RETURNING id`,
    [codeHash, displayId]
  );
  if (claimed.rows.length !== 1) return { ok: false };
  await client.query(
    `UPDATE display_credentials
     SET status = 'revoked', revoked_at = CURRENT_TIMESTAMP
     WHERE display_id = $1 AND status IN ('active', 'pending')`,
    [displayId]
  );
  await client.query(
    `INSERT INTO display_credentials (display_id, credential_hash, status, activated_at)
     VALUES ($1, $2, 'active', CURRENT_TIMESTAMP)`,
    [displayId, credentialHash]
  );
  return { ok: true, displayId };
}

export async function loadPendingCredentialRecovery(client, displayId, credentialId, credentialHash) {
  const display = await client.query(
    'SELECT id, is_paired FROM displays WHERE id = $1 FOR UPDATE',
    [displayId]
  );
  if (display.rows.length !== 1 || display.rows[0].is_paired) return null;
  const credentials = await client.query(
    `SELECT id, status, credential_hash
     FROM display_credentials WHERE display_id = $1 ORDER BY id FOR UPDATE`,
    [displayId]
  );
  const pending = credentials.rows.filter((row) => row.status === 'pending');
  const authenticated = credentials.rows.find((row) => row.id === credentialId);
  if (!authenticated || authenticated.status !== 'pending' ||
      authenticated.credential_hash !== credentialHash || pending.length !== 1 ||
      pending[0].id !== credentialId) return null;
  return { credential_hash: authenticated.credential_hash, status: authenticated.status };
}
