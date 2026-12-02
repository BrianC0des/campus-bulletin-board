import express from 'express';
import { query } from '../config/db.js';
import { requireAuth, requireCanManageDisplays } from '../middleware/auth.js';
import { allowedColleges, canAccessCollege, normalizeCollege, normalizeDepartment } from '../utils/scope.js';

const router = express.Router();

// Codes look like ABCD-EFGH (9 chars); allow up to 10 chars of A-Z, 0-9 and dashes.
const PAIRING_CODE_RE = /^[A-Z0-9-]{1,10}$/;

// POST /api/pairing/code - Display requests an 8-character pairing code and saves it to DB
router.post('/code', async (req, res, next) => {
  try {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 8; i++) {
      if (i === 4) code += '-';
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const previousCode = req.body?.previousCode ? String(req.body.previousCode).trim().toUpperCase() : null;

    // Clean up old unclaimed pairing codes older than 10 minutes
    await query("DELETE FROM displays WHERE is_paired = FALSE AND created_at < NOW() - INTERVAL '10 minutes'");

    // If screen is refreshing an existing unpaired display code:
    // Update that same row rather than inserting duplicate orphan records
    let updated = null;
    if (previousCode) {
      // First check if previousCode was already claimed by an admin
      const checkPaired = await query(
        'SELECT id, name, location, is_paired FROM displays WHERE pairing_code = $1 OR previous_pairing_code = $1 OR pairing_code_prev2 = $1',
        [previousCode]
      );
      if (checkPaired.rows.length > 0 && checkPaired.rows[0].is_paired) {
        const d = checkPaired.rows[0];
        return res.json({
          isPaired: true,
          displayId: d.id,
          name: d.name,
          displayName: d.name
        });
      }

      // Shift the rotation chain by one: today's previous becomes two-back,
      // today's current becomes previous, and the freshly generated code is current.
      // (RHS of SET reads the pre-update row, so this is a single atomic shift.)
      const updateRes = await query(
        `UPDATE displays
         SET pairing_code_prev2 = previous_pairing_code,
             previous_pairing_code = pairing_code,
             pairing_code = $2,
             created_at = NOW()
         WHERE pairing_code = $1 AND is_paired = FALSE
         RETURNING id`,
        [previousCode, code]
      );
      if (updateRes.rows.length > 0) {
        updated = updateRes.rows[0];
      }
    }

    if (!updated) {
      await query(
        `INSERT INTO displays (pairing_code, is_paired, scope_code)
         VALUES ($1, FALSE, 'ALL')
         ON CONFLICT (pairing_code) DO NOTHING`,
        [code]
      );
    }

    res.json({ pairingCode: code, expiresInSeconds: 60 });
  } catch (err) {
    next(err);
  }
});

// GET /api/pairing/status?code=XXXX-XXXX or ?display_id=<uuid> - Check if a pairing code or display has been claimed
router.get('/status', async (req, res, next) => {
  try {
    const { code, display_id: displayId } = req.query;
    if (!code && !displayId) return res.status(400).json({ error: 'code or display_id is required' });

    if (displayId) {
      const cleanId = String(displayId).trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)) {
        return res.json({ found: false, isPaired: false });
      }
      const byId = await query(
        'SELECT id, name, location, is_paired, created_at FROM displays WHERE id = $1',
        [cleanId]
      );
      if (byId.rows.length === 0) return res.json({ found: false, isPaired: false });
      const d = byId.rows[0];
      if (d.is_paired) {
        await query('UPDATE displays SET is_online = TRUE, last_seen_at = CURRENT_TIMESTAMP WHERE id = $1', [d.id]);
      }
      return res.json({
        found: true,
        isPaired: d.is_paired,
        displayId: d.id,
        name: d.name,
        displayName: d.name,
        createdAt: d.created_at,
      });
    }

    const cleanCode = String(code).trim().toUpperCase();
    const result = await query(
      `SELECT id, name, location, is_paired, created_at,
              (created_at > NOW() - INTERVAL '3 minutes') AS is_valid
       FROM displays WHERE pairing_code = $1 OR previous_pairing_code = $1 OR pairing_code_prev2 = $1`,
      [cleanCode]
    );
    if (result.rows.length === 0) return res.json({ found: false, isPaired: false });
    const display = result.rows[0];

    // If an unpaired code has expired (>3 minutes without rotation), purge it and inform the screen
    if (!display.is_paired && !display.is_valid) {
      await query('DELETE FROM displays WHERE id = $1 AND is_paired = FALSE', [display.id]);
      return res.json({ found: false, expired: true, isPaired: false });
    }

    if (display.is_paired) {
      await query('UPDATE displays SET is_online = TRUE, last_seen_at = CURRENT_TIMESTAMP WHERE id = $1', [display.id]);
    }
    res.json({
      found: true,
      isPaired: display.is_paired,
      displayId: display.id,
      name: display.name,
      displayName: display.name,
      createdAt: display.created_at,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/pairing/pair - Pair an unregistered display. Requires the can_manage_displays capability; student
// authors and other submitters cannot pair, and nobody can pair into a unit outside their own scope.
router.post('/pair', requireAuth, requireCanManageDisplays, async (req, res, next) => {
  try {
    const { code, name, location, department } = req.body || {};
    if (!code || !name) {
      return res.status(400).json({ error: 'Pairing code and name are required' });
    }
    if (typeof code !== 'string' || typeof name !== 'string') {
      return res.status(400).json({ error: 'Pairing code and name must be text' });
    }

    const pairingCode = code.trim().toUpperCase();
    if (!PAIRING_CODE_RE.test(pairingCode)) {
      return res.status(400).json({ error: 'Invalid pairing code format' });
    }
    const displayName = name.trim();
    if (!displayName) {
      return res.status(400).json({ error: 'Pairing code and name are required' });
    }

    // Scope: lead admins are unrestricted; everyone else may only pair into their own colleges.
    // A blank department defaults to the admin's own college (or Campus-Wide when unscoped).
    const allowed = allowedColleges(req.user);
    let requestedDept;
    if (department !== undefined && department !== null && String(department).trim() !== '') {
      requestedDept = normalizeDepartment(department);
    } else if (!allowed) {
      requestedDept = normalizeDepartment('');
    } else {
      const own = normalizeCollege(req.user.scope_code);
      const fallback = allowed.includes(own) ? own : allowed.find((c) => c !== 'ALL') || (allowed.includes('ALL') ? 'ALL' : null);
      if (!fallback) {
        return res.status(403).json({ error: 'Cannot pair a display outside your unit' });
      }
      requestedDept = normalizeDepartment(fallback);
    }
    if (!canAccessCollege(req.user, requestedDept)) {
      return res.status(403).json({ error: 'Cannot pair a display outside your unit' });
    }

    const scopeCode = normalizeCollege(requestedDept);
    const unit = await query('SELECT code FROM org_units WHERE code = $1', [scopeCode]);
    if (unit.rows.length === 0) {
      return res.status(400).json({ error: `Unknown unit '${scopeCode}'` });
    }

    // Only an unclaimed, unexpired code can be paired (matching current code or previous rollover code);
    // never create or overwrite a row here.
    const result = await query(
      `UPDATE displays
       SET name = $1, location = $2, department = $3, scope_code = $5, paired_by = $6,
           is_paired = TRUE, paired_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP,
           previous_pairing_code = NULL, pairing_code_prev2 = NULL
       WHERE (pairing_code = $4 OR previous_pairing_code = $4 OR pairing_code_prev2 = $4)
         AND is_paired = FALSE
         AND created_at > NOW() - INTERVAL '3 minutes'
       RETURNING *`,
      [displayName, location ? String(location).trim() || null : null, requestedDept, pairingCode, scopeCode, req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Pairing code not found, expired, or already used' });
    }

    const display = result.rows[0];

    // Newly paired displays start empty: announcements are only shown once explicitly assigned to them
    res.json({ success: true, message: 'Display paired successfully', display });
  } catch (err) {
    next(err);
  }
});

export default router;
