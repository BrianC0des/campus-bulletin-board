import express from 'express';
import { query } from '../config/db.js';
import { requireAuth, requireCanManageUsers } from '../middleware/auth.js';
import { normalizeScope } from '../utils/scope.js';
import { validateAdviserEmail } from '../utils/adviserValidation.js';

const router = express.Router();

// GET /api/organizations/public - Read-only accredited org list for sign-up (no adviser email exposed)
router.get('/public', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT id, code, name, scope_code
       FROM student_organizations
       ORDER BY name ASC`
    );
    res.json({ organizations: result.rows });
  } catch (err) {
    next(err);
  }
});

// GET /api/organizations - List organizations with adviser details
router.get('/', requireAuth, async (req, res, next) => {
  try {
    let sql = `
      SELECT so.id, so.code, so.name, so.scope_code, so.adviser_name, so.adviser_email, so.created_at,
             ou.name AS scope_name
      FROM student_organizations so
      LEFT JOIN org_units ou ON so.scope_code = ou.code
    `;
    const params = [];
    if (req.user.scope_code !== 'ALL') {
      sql += ' WHERE so.scope_code = $1';
      params.push(req.user.scope_code);
    }
    sql += ' ORDER BY so.name ASC';

    const result = await query(sql, params);
    res.json({ organizations: result.rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/organizations - Create or update organization and adviser
router.post('/', requireAuth, requireCanManageUsers, async (req, res, next) => {
  try {
    const { code, name, scope_code, adviser_name, adviser_email } = req.body || {};
    if (!code || !name || !adviser_email) {
      return res.status(400).json({ error: 'Organization code, name, and adviser_email are required' });
    }

    const cleanCode = String(code).trim().toUpperCase();
    const cleanName = String(name).trim();
    const advCheck = await validateAdviserEmail(adviser_email);
    if (!advCheck.valid) {
      return res.status(400).json({ error: advCheck.error });
    }
    const cleanEmail = advCheck.email;
    const cleanAdviserName = adviser_name ? String(adviser_name).trim() : 'Faculty Adviser';

    let targetScope = normalizeScope(scope_code || req.user.scope_code || 'ALL');
    if (req.user.scope_code !== 'ALL') {
      targetScope = req.user.scope_code;
    }

    // Verify scope exists
    const scopeCheck = await query('SELECT code FROM org_units WHERE code = $1', [targetScope]);
    if (scopeCheck.rows.length === 0) {
      return res.status(400).json({ error: `Invalid organizational unit scope '${targetScope}'` });
    }

    // Prevent scoped admins from taking over an organization belonging to another unit
    const existingOrg = await query('SELECT id, scope_code, adviser_email FROM student_organizations WHERE code = $1', [cleanCode]);
    if (existingOrg.rows.length > 0 && req.user.scope_code !== 'ALL' && existingOrg.rows[0].scope_code !== targetScope) {
      return res.status(403).json({ error: 'Permission denied: Organization belongs to another unit' });
    }

    // Upsert organization
    const resOrg = await query(
      `INSERT INTO student_organizations (code, name, scope_code, adviser_name, adviser_email)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET
         name = EXCLUDED.name,
         scope_code = EXCLUDED.scope_code,
         adviser_name = EXCLUDED.adviser_name,
         adviser_email = EXCLUDED.adviser_email
       RETURNING *`,
      [cleanCode, cleanName, targetScope, cleanAdviserName, cleanEmail]
    );

    const oldAdviser = existingOrg.rows[0]?.adviser_email || null;
    if (oldAdviser !== cleanEmail) {
      await query(
        `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip_address)
         VALUES ($1, 'organization_adviser_updated', 'student_organization', $2, $3, $4)`,
        [
          req.user.id,
          resOrg.rows[0].id,
          JSON.stringify({ org_code: cleanCode, old_adviser_email: oldAdviser, new_adviser_email: cleanEmail }),
          req.ip,
        ]
      );
    }

    res.status(201).json({ success: true, organization: resOrg.rows[0] });
  } catch (err) {
    next(err);
  }
});

export default router;
