import express from 'express';
import crypto from 'node:crypto';
import { pool, query } from '../config/db.js';
import {
  requireAuth,
  requireCanManageDisplays,
  requireDisplayEnrollmentCredential,
  hashDisplayReEnrollmentCode,
} from '../middleware/auth.js';
import { allowedColleges, canAccessCollege, normalizeCollege, normalizeDepartment } from '../utils/scope.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { loadPendingCredentialRecovery, consumeDisplayReEnrollment } from './displayCredentialTransactions.js';

const router = express.Router();

const pairingCodeRateLimit = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  message: 'Too many pairing-code requests. Please wait before requesting another code.',
});
const pairingStatusRateLimit = createRateLimiter({
  windowMs: 60 * 1000,
  max: 60,
  message: 'Too many pairing-status checks. Please wait before checking again.',
});

// Codes look like ABCD-EFGH (9 chars); allow up to 10 chars of A-Z, 0-9 and dashes.
const PAIRING_CODE_RE = /^[A-Z0-9-]{1,10}$/;

function requireEnrollmentCredentialForRotation(req, res, next) {
  const hasAuthorizationHeader = req.headers.authorization !== undefined;
  if (req.body?.previousCode) {
    const previousCode = String(req.body.previousCode).trim().toUpperCase();
    if (!PAIRING_CODE_RE.test(previousCode)) {
      return res.status(400).json({ error: 'Invalid previous pairing code format' });
    }
  }

  // Initial issuance has no registered credential yet. Any retry or rotation must
  // prove possession of the existing pending display credential.
  if (req.body?.previousCode || hasAuthorizationHeader) {
    return requireDisplayEnrollmentCredential(req, res, next);
  }
  return next();
}

const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_TTL_SECONDS = 3 * 60;

export async function lockPendingDisplayCredential(client, req, credentialHash) {
  if (!req.display?.id || !req.display?.credentialId) return false;
  return Boolean(await loadPendingCredentialRecovery(
    client, req.display.id, req.display.credentialId, credentialHash
  ));
}

function generatePairingCode() {
  let candidate = '';
  for (let i = 0; i < 8; i++) {
    if (i === 4) candidate += '-';
    candidate += PAIRING_CODE_ALPHABET.charAt(crypto.randomInt(PAIRING_CODE_ALPHABET.length));
  }
  return candidate;
}

async function allocatePairingCode(client) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = generatePairingCode();
    const collision = await client.query(
      'SELECT id FROM displays WHERE pairing_code = $1 OR previous_pairing_code = $1 OR pairing_code_prev2 = $1 LIMIT 1',
      [code]
    );
    if (collision.rows.length === 0) return code;
  }
  return null;
}

// POST /api/pairing/code
// First issue: { credentialHash } with no Authorization header.
// Lost-response recovery: repeat { credentialHash } with Authorization: Display <same secret>.
// The authenticated pending credential identifies the existing display; the code is returned
// unchanged while valid, or safely reissued on that same display after expiry.
router.post('/code', pairingCodeRateLimit, requireEnrollmentCredentialForRotation, async (req, res, next) => {
  const credentialHash = req.body?.credentialHash;
  if (typeof credentialHash !== 'string' || !/^[a-f0-9]{64}$/i.test(credentialHash)) {
    return res.status(400).json({ error: 'A SHA-256 display credential hash is required' });
  }
  const normalizedCredentialHash = credentialHash.toLowerCase();
  const previousCode = req.body?.previousCode ? String(req.body.previousCode).trim().toUpperCase() : null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (!req.display && !previousCode) {
      // Serialize concurrent first requests that use the same generated credential.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [normalizedCredentialHash]);
    }
    // Only abandoned first-time enrollments. A disconnected display (paired_at set) is waiting to be
    // reconnected; deleting it would also cascade away its announcement assignments.
    await client.query(
      "DELETE FROM displays WHERE is_paired = FALSE AND paired_at IS NULL AND created_at < NOW() - INTERVAL '10 minutes'"
    );

    if (req.display && !(await lockPendingDisplayCredential(client, req, normalizedCredentialHash))) {

      await client.query('ROLLBACK');
      return res.status(401).json({
        error: 'The authenticated pending display credential is revoked, superseded, or no longer valid',
        code: 'DISPLAY_AUTH_INVALID',
      });
    }

    if (req.display && !previousCode) {
      const existing = await client.query(
        `SELECT d.id, d.pairing_code, d.created_at, d.is_paired,
                c.status, c.credential_hash,
                GREATEST(0, CEIL(EXTRACT(EPOCH FROM
                  (d.created_at + INTERVAL '3 minutes' - CURRENT_TIMESTAMP))))::int AS expires_in_seconds
         FROM displays d
         JOIN display_credentials c
           ON c.display_id = d.id AND c.id = $2
         WHERE d.id = $1`,
        [req.display.id, req.display.credentialId]
      );

      if (existing.rows.length !== 1) {
        await client.query('ROLLBACK');
        return res.status(401).json({ error: 'Display credential is no longer valid', code: 'DISPLAY_AUTH_INVALID' });
      }

      const pending = existing.rows[0];
      if (pending.status === 'revoked') {
        await client.query('ROLLBACK');
        return res.status(401).json({ error: 'Display credential has been revoked', code: 'DISPLAY_AUTH_REVOKED' });
      }
      if (pending.status !== 'pending' || pending.is_paired) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Display is already paired; initial pairing-code recovery is no longer available', code: 'DISPLAY_ALREADY_PAIRED' });
      }
      if (pending.credential_hash !== normalizedCredentialHash) {
        await client.query('ROLLBACK');
        return res.status(400).json({ error: 'credentialHash must match the authenticated display credential', code: 'DISPLAY_CREDENTIAL_HASH_MISMATCH' });
      }

      const remainingSeconds = Number(pending.expires_in_seconds);
      if (pending.pairing_code && remainingSeconds > 0) {
        await client.query('COMMIT');
        return res.json({
          pairingCode: pending.pairing_code,
          expiresInSeconds: remainingSeconds,
          recovered: true,
        });
      }

      const replacementCode = await allocatePairingCode(client);
      if (!replacementCode) {
        await client.query('ROLLBACK');
        return res.status(503).json({ error: 'Unable to allocate a unique pairing code. Please retry shortly.' });
      }
      const refreshed = await client.query(
        `UPDATE displays
         SET pairing_code = $2,
             previous_pairing_code = NULL,
             pairing_code_prev2 = NULL,
             created_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND is_paired = FALSE
         RETURNING id`,
        [req.display.id, replacementCode]
      );
      if (refreshed.rows.length !== 1) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Display is no longer eligible for initial pairing', code: 'DISPLAY_ALREADY_PAIRED' });
      }
      await client.query('COMMIT');
      return res.json({
        pairingCode: replacementCode,
        expiresInSeconds: PAIRING_CODE_TTL_SECONDS,
        recovered: true,
      });
    }

    if (previousCode) {
      const paired = await client.query(
        'SELECT id FROM displays WHERE (pairing_code = $1 OR previous_pairing_code = $1 OR pairing_code_prev2 = $1) AND is_paired = TRUE LIMIT 1',
        [previousCode]
      );
      if (paired.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This display is already paired; authenticate with its display credential' });
      }
    } else {
      const existingCredential = await client.query(
        'SELECT status FROM display_credentials WHERE credential_hash = $1 LIMIT 1',
        [normalizedCredentialHash]
      );
      if (existingCredential.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(401).json({
          error: 'This credential is already enrolled; retry with Authorization: Display <same credential> to recover its pairing code',
          code: 'DISPLAY_AUTH_REQUIRED',
        });
      }
    }


    let issuedCode = null;
    let displayId = null;
    for (let attempt = 0; attempt < 8 && !issuedCode; attempt++) {
      const code = await allocatePairingCode(client);
      if (!code) break;

      if (previousCode) {
        const updateRes = await client.query(
          `UPDATE displays
           SET pairing_code_prev2 = previous_pairing_code,
               previous_pairing_code = pairing_code,
               pairing_code = $2,
               created_at = NOW()
           WHERE pairing_code = $1 AND id = $3 AND is_paired = FALSE
           RETURNING id`,
          [previousCode, code, req.display.id]
        );
        if (updateRes.rows.length > 0) {
          issuedCode = code;
          displayId = updateRes.rows[0].id;
          break;
        }
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Pairing code does not belong to this display or has expired' });
      }

      const insertRes = await client.query(
        `INSERT INTO displays (pairing_code, is_paired, scope_code)
         VALUES ($1, FALSE, 'ALL')
         ON CONFLICT (pairing_code) DO NOTHING
         RETURNING id`,
        [code]
      );
      if (insertRes.rows.length > 0) {
        issuedCode = code;
        displayId = insertRes.rows[0].id;
      }
    }

    if (!issuedCode) {
      await client.query('ROLLBACK');
      return res.status(503).json({ error: 'Unable to allocate a unique pairing code. Please retry shortly.' });
    }

    await client.query("DELETE FROM display_credentials WHERE display_id = $1 AND status = 'pending'", [displayId]);
    await client.query(
      "INSERT INTO display_credentials (display_id, credential_hash, status) VALUES ($1, $2, 'pending')",
      [displayId, normalizedCredentialHash]
    );
    await client.query('COMMIT');
    return res.json({
      pairingCode: issuedCode,
      expiresInSeconds: PAIRING_CODE_TTL_SECONDS,
      recovered: false,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

// POST /api/pairing/re-enroll - Consume a manager-issued, short-lived re-enrollment code.
router.post('/re-enroll', pairingCodeRateLimit, async (req, res, next) => {
  const { code, credentialHash } = req.body || {};
  if (typeof code !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code.toUpperCase())) {
    return res.status(400).json({ error: 'A valid re-enrollment code is required' });
  }
  if (typeof credentialHash !== 'string' || !/^[a-f0-9]{64}$/i.test(credentialHash)) {
    return res.status(400).json({ error: 'A SHA-256 display credential hash is required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reEnrollmentCodeHash = hashDisplayReEnrollmentCode(code.toUpperCase());
    // Claim the display row first, then lock its credential rows. Revocation and
    // re-pair use this same order, so either revocation wins and the code is
    // cleared, or enrollment commits first and revocation sees the new row.
    const enrolled = await consumeDisplayReEnrollment(
      client, reEnrollmentCodeHash, credentialHash.toLowerCase()
    );
    if (!enrolled.ok) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Re-enrollment code is invalid, expired, or already used' });
    }
    await client.query('COMMIT');
    return res.json({ success: true, displayId: enrolled.displayId });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
});

// Enrollment status is only available to the display holding its pending/active credential.
// Pairing codes are for manager-side pairing, not device authentication or status polling.
router.get('/status', pairingStatusRateLimit, requireDisplayEnrollmentCredential, async (req, res, next) => {
  try {

    const result = await query(
      'SELECT id, name, location, is_paired, pairing_code, created_at FROM displays WHERE id = $1',
      [req.display.id]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Display is not paired', code: 'DISPLAY_NOT_PAIRED' });
    }
    const display = result.rows[0];
    return res.json({
      found: true,
      isPaired: display.is_paired,
      hasPairingCode: Boolean(display.pairing_code),
      displayId: display.id,
      name: display.name,
      displayName: display.name,
      createdAt: display.created_at,
    });
  } catch (err) {
    return next(err);
  }
});

// Unpaired display currently showing this code (codes stay valid for 3 minutes).
const PAIRABLE_BY_CODE = `(pairing_code = $1 OR previous_pairing_code = $1 OR pairing_code_prev2 = $1)
           AND is_paired = FALSE
           AND created_at > NOW() - INTERVAL '3 minutes'`;

function parsePairingCode(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return PAIRING_CODE_RE.test(code) ? code : null;
}

// Unit for a first-time display. Lead admins are unrestricted; everyone else may only pair into their own
// colleges. A blank department defaults to the admin's own college (or Campus-Wide when unscoped).
async function resolveNewDisplayUnit(user, department) {
  const allowed = allowedColleges(user);
  let requestedDept;
  if (department !== undefined && department !== null && String(department).trim() !== '') {
    requestedDept = normalizeDepartment(department);
  } else if (!allowed) {
    requestedDept = normalizeDepartment('');
  } else {
    const own = normalizeCollege(user.scope_code);
    const fallback = allowed.includes(own) ? own : allowed.find((c) => c !== 'ALL') || (allowed.includes('ALL') ? 'ALL' : null);
    if (!fallback) return { status: 403, error: 'Cannot pair a display outside your unit' };
    requestedDept = normalizeDepartment(fallback);
  }
  if (!canAccessCollege(user, requestedDept)) {
    return { status: 403, error: 'Cannot pair a display outside your unit' };
  }
  const scopeCode = normalizeCollege(requestedDept);
  const unit = await query('SELECT code FROM org_units WHERE code = $1', [scopeCode]);
  if (unit.rows.length === 0) return { status: 400, error: `Unknown unit '${scopeCode}'` };
  return { department: requestedDept, scopeCode };
}

// POST /api/pairing/lookup - Tell a manager whether a code belongs to a display they already registered,
// so Pair Display can reconnect it without asking for its name and location again.
router.post('/lookup', pairingStatusRateLimit, requireAuth, requireCanManageDisplays, async (req, res, next) => {
  try {
    const code = parsePairingCode(req.body?.code);
    if (!code) return res.status(400).json({ error: 'Invalid pairing code format' });
    const result = await query(
      `SELECT name, location, COALESCE(department, 'Campus-Wide') AS department
       FROM displays WHERE ${PAIRABLE_BY_CODE} AND paired_at IS NOT NULL LIMIT 1`,
      [code]
    );
    const display = result.rows[0];
    if (!display || !canAccessCollege(req.user, display.department)) return res.json({ existing: false });
    return res.json({ existing: true, ...display });
  } catch (err) {
    return next(err);
  }
});

// POST /api/pairing/pair - Pair a new display, or reconnect a disconnected one. Requires the can_manage_displays capability; student
// authors and other submitters cannot pair, and nobody can pair into a unit outside their own scope.
router.post('/pair', requireAuth, requireCanManageDisplays, async (req, res, next) => {
  try {
    const { code, name, location, department } = req.body || {};
    if (!code) {
      return res.status(400).json({ error: 'Pairing code is required' });
    }
    const pairingCode = parsePairingCode(code);
    if (!pairingCode) {
      return res.status(400).json({ error: 'Invalid pairing code format' });
    }

    const client = await pool.connect();
    let display;
    let reconnected;
    try {
      await client.query('BEGIN');
      const fail = async (status, error) => {
        await client.query('ROLLBACK');
        return res.status(status).json({ error });
      };

      // Display row first, then its credentials: the same lock order as every other credential writer.
      const found = await client.query(
        `SELECT id, paired_at, COALESCE(department, 'Campus-Wide') AS department
         FROM displays WHERE ${PAIRABLE_BY_CODE} FOR UPDATE`,
        [pairingCode]
      );
      if (found.rows.length === 0) {
        return await fail(404, 'Pairing code not found, expired, or already used');
      }
      const target = found.rows[0];
      reconnected = target.paired_at !== null;

      // Reconnecting keeps the display's name, location, unit and settings; only its own managers may do it.
      let details = [null, null, null, null];
      if (reconnected) {
        if (!canAccessCollege(req.user, target.department)) {
          return await fail(403, 'This display belongs to another unit');
        }
      } else {
        const displayName = typeof name === 'string' ? name.trim() : '';
        if (!displayName) {
          return await fail(400, 'Pairing code and name are required');
        }
        const unit = await resolveNewDisplayUnit(req.user, department);
        if (unit.error) return await fail(unit.status, unit.error);
        details = [displayName, location ? String(location).trim() || null : null, unit.department, unit.scopeCode];
      }

      // Consume the code and activate only the credential hash enrolled by this display.
      const result = await client.query(
        `UPDATE displays
         SET name = COALESCE($2, name), location = COALESCE($3, location),
             department = COALESCE($4, department), scope_code = COALESCE($5, scope_code), paired_by = $6,
             is_paired = TRUE, paired_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP,
             pairing_code = NULL, previous_pairing_code = NULL, pairing_code_prev2 = NULL
         WHERE id = $1
         RETURNING id, pairing_code, previous_pairing_code, pairing_code_prev2,
                   name, location, scope_code, department, rotation_speed, orientation,
                   layout_mode, is_paired, paired_at, is_online, last_seen_at,
                   paired_by, created_at, updated_at`,
        [target.id, ...details, req.user.id]
      );
      display = result.rows[0];

      const activated = await client.query(
        `UPDATE display_credentials
         SET status = 'active', activated_at = CURRENT_TIMESTAMP
         WHERE display_id = $1 AND status = 'pending'
         RETURNING id`,
        [display.id]
      );

      if (activated.rows.length !== 1) {
        return await fail(409, 'Display enrollment credential is missing or already consumed');
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    // First-time displays start empty: announcements are only shown once explicitly assigned to them.
    return res.json({ success: true, message: 'Display paired successfully', reconnected, display });
  } catch (err) {
    next(err);
  }
});

export default router;
