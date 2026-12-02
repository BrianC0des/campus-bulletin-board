import express from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../config/db.js';
import { requireAuth, requireCanManageUsers } from '../middleware/auth.js';
import { normalizeScope } from '../utils/scope.js';
import { validatePasswordStrength } from '../utils/password.js';
import { validateAdviserEmail } from '../utils/adviserValidation.js';

const router = express.Router();

const USER_COLUMNS = `
  u.id, 
  u.email, 
  u.full_name, 
  u.scope_code, 
  u.organization_id,
  so.name AS organization_name,
  so.code AS organization_code,
  so.adviser_name,
  so.adviser_email,
  u.can_submit, 
  u.can_publish, 
  u.can_manage_displays, 
  u.can_manage_users,
  u.can_manage_facebook,
  u.must_change_password,
  u.status, 
  u.disabled_reason, 
  (u.status = 'active') AS is_active, 
  u.created_at, 
  u.updated_at,
  o.name AS org_name,
  o.unit_type AS org_category
`;

// Format row to ensure backward-compatible UI keys
function formatUserRow(row) {
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    scope_code: row.scope_code,
    organization_id: row.organization_id || null,
    organization_name: row.organization_name || null,
    organization_code: row.organization_code || null,
    adviser_name: row.adviser_name || null,
    adviser_email: row.adviser_email || null,
    can_submit: Boolean(row.can_submit),
    can_publish: Boolean(row.can_publish),
    can_manage_displays: Boolean(row.can_manage_displays),
    can_manage_users: Boolean(row.can_manage_users),
    can_manage_facebook: Boolean(row.can_manage_facebook),
    must_change_password: Boolean(row.must_change_password),
    status: row.status,
    disabled_reason: row.disabled_reason,
    is_active: row.status === 'active',
    created_at: row.created_at,
    updated_at: row.updated_at,
    org_name: row.org_name || row.scope_code,
    org_category: row.org_category || 'Academic Colleges',
    // Legacy UI compatibility
    role: (row.can_manage_users && row.scope_code === 'ALL') ? 'lead_admin' : 'admin',
    college: row.scope_code,
    department: row.scope_code,
    allowed_colleges: row.scope_code === 'ALL' ? [] : [row.scope_code]
  };
}

// Check if caller can access a target user row by scope
function canCallerAccessUser(caller, targetScopeCode) {
  if (caller.scope_code === 'ALL') return true;
  return caller.scope_code === targetScopeCode;
}

const CAPABILITY_KEYS = ['can_submit', 'can_publish', 'can_manage_displays', 'can_manage_users', 'can_manage_facebook'];

// Validate that capability values are strict booleans to defeat coercion bypasses (e.g. 1, "true", "false")
function parseAndValidateCapabilities(body) {
  const caps = {};
  for (const key of CAPABILITY_KEYS) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') {
        return { error: `Capability flag '${key}' must be a strict boolean (true or false)` };
      }
      caps[key] = body[key];
    }
  }
  return { caps };
}

// Invariant: A user manager can only delegate capabilities that they themselves possess
function checkCapabilityCeiling(caller, requestedCaps) {
  if (caller.scope_code === 'ALL' && caller.can_manage_users) return null; // Unrestricted Lead Admin
  for (const cap of CAPABILITY_KEYS) {
    if (requestedCaps[cap] === true && !caller[cap]) {
      return `Permission denied: Cannot grant capability '${cap}' because your account does not possess it.`;
    }
  }
  return null;
}

// Append security audit event
async function recordAuditLog(actorId, action, targetType, targetId, details = {}, ip = null) {
  try {
    await query(
      `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [actorId, action, targetType, targetId, JSON.stringify(details), ip]
    );
  } catch (err) {
    console.error('Audit log failure (non-fatal):', err.message);
  }
}

// GET /api/users - List users with strict scope isolation
router.get('/', requireAuth, requireCanManageUsers, async (req, res, next) => {
  try {
    let sql = `
      SELECT ${USER_COLUMNS}
      FROM users u
      LEFT JOIN org_units o ON u.scope_code = o.code
      LEFT JOIN student_organizations so ON u.organization_id = so.id
    `;
    const params = [];

    // Scope Admins only see users within their assigned scope
    if (req.user.scope_code !== 'ALL') {
      sql += ' WHERE u.scope_code = $1';
      params.push(req.user.scope_code);
    }

    sql += ' ORDER BY u.created_at DESC';

    const result = await query(sql, params);
    const users = result.rows.map(formatUserRow);

    res.json({ users, administrators: users });
  } catch (err) {
    next(err);
  }
});

// POST /api/users - Create new authorized user (Scoped)
router.post('/', requireAuth, requireCanManageUsers, async (req, res, next) => {
  try {
    const {
      email,
      password,
      full_name,
      scope_code,
      college,
      organization_id,
      org_name,
      org_code,
      adviser_name,
      adviser_email,
      can_submit,
      can_publish,
      can_manage_displays,
      can_manage_users,
      can_manage_facebook,
      status
    } = req.body || {};

    if (!email || !password || !full_name) {
      return res.status(400).json({ error: 'Email, password, and full name are required' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanName = String(full_name).trim();

    // Determine target scope
    let targetScope = normalizeScope(scope_code || college || 'ALL');
    if (req.user.scope_code !== 'ALL') {
      // Scope Admins can NEVER create users outside their own scope
      targetScope = req.user.scope_code;
    }

    // Verify target scope exists
    const scopeCheck = await query('SELECT code FROM org_units WHERE code = $1', [targetScope]);
    if (scopeCheck.rows.length === 0) {
      return res.status(400).json({ error: `Invalid organizational unit '${targetScope}'` });
    }

    const parsedCaps = parseAndValidateCapabilities(req.body || {});
    if (parsedCaps.error) {
      return res.status(400).json({ error: parsedCaps.error });
    }

    const requestedCaps = {
      can_submit: parsedCaps.caps.can_submit !== undefined ? parsedCaps.caps.can_submit : true,
      can_publish: Boolean(parsedCaps.caps.can_publish),
      can_manage_displays: Boolean(parsedCaps.caps.can_manage_displays),
      can_manage_users: Boolean(parsedCaps.caps.can_manage_users),
      can_manage_facebook: Boolean(parsedCaps.caps.can_manage_facebook),
    };

    const ceilingError = checkCapabilityCeiling(req.user, requestedCaps);
    if (ceilingError) {
      return res.status(403).json({ error: ceilingError });
    }

    const pwCheck = validatePasswordStrength(String(password));
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.error });
    }

    const passwordHash = await bcrypt.hash(String(password).trim(), 10);

    // Resolve or upsert student organization & faculty adviser
    let resolvedOrgId = organization_id || null;
    if (organization_id) {
      const orgCheck = await query('SELECT id, scope_code, code, adviser_email FROM student_organizations WHERE id = $1', [organization_id]);
      if (orgCheck.rows.length === 0) {
        return res.status(404).json({ error: 'Student organization not found' });
      }
      if (req.user.scope_code !== 'ALL' && orgCheck.rows[0].scope_code !== targetScope) {
        return res.status(403).json({ error: 'Permission denied: Cannot link or modify an organization outside your unit' });
      }
      if (adviser_email) {
        const advCheck = await validateAdviserEmail(adviser_email, { studentEmail: cleanEmail });
        if (!advCheck.valid) {
          return res.status(400).json({ error: advCheck.error });
        }
        const cleanAdvEmail = advCheck.email;
        const cleanAdvName = adviser_name ? String(adviser_name).trim() : null;
        await query(
          `UPDATE student_organizations
           SET adviser_email = $1,
               adviser_name = COALESCE($2, adviser_name)
           WHERE id = $3`,
          [cleanAdvEmail, cleanAdvName, organization_id]
        );
        if (orgCheck.rows[0].adviser_email !== cleanAdvEmail) {
          await recordAuditLog(req.user.id, 'organization_adviser_updated', 'student_organization', organization_id, {
            org_code: orgCheck.rows[0].code,
            old_adviser_email: orgCheck.rows[0].adviser_email,
            new_adviser_email: cleanAdvEmail,
          }, req.ip);
        }
      }
      resolvedOrgId = organization_id;
    } else if (adviser_email && (org_name || org_code)) {
      const cleanOrgCode = String(org_code || org_name.slice(0, 8)).trim().toUpperCase();
      const cleanOrgName = String(org_name || org_code).trim();
      const advCheck = await validateAdviserEmail(adviser_email, { studentEmail: cleanEmail });
      if (!advCheck.valid) {
        return res.status(400).json({ error: advCheck.error });
      }
      const cleanAdvEmail = advCheck.email;
      const cleanAdvName = adviser_name ? String(adviser_name).trim() : 'Faculty Adviser';

      const existingOrg = await query('SELECT id, scope_code, adviser_email FROM student_organizations WHERE code = $1', [cleanOrgCode]);
      if (existingOrg.rows.length > 0 && req.user.scope_code !== 'ALL' && existingOrg.rows[0].scope_code !== targetScope) {
        return res.status(403).json({ error: 'Permission denied: Organization belongs to another unit' });
      }

      const upsertOrg = await query(
        `INSERT INTO student_organizations (code, name, scope_code, adviser_name, adviser_email)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           scope_code = EXCLUDED.scope_code,
           adviser_name = EXCLUDED.adviser_name,
           adviser_email = EXCLUDED.adviser_email
         RETURNING id`,
        [cleanOrgCode, cleanOrgName, targetScope, cleanAdvName, cleanAdvEmail]
      );
      resolvedOrgId = upsertOrg.rows[0].id;
      const oldAdv = existingOrg.rows[0]?.adviser_email || null;
      if (oldAdv !== cleanAdvEmail) {
        await recordAuditLog(req.user.id, 'organization_adviser_updated', 'student_organization', resolvedOrgId, {
          org_code: cleanOrgCode,
          old_adviser_email: oldAdv,
          new_adviser_email: cleanAdvEmail,
        }, req.ip);
      }
    }

    const result = await query(
      `INSERT INTO users (
         email,
         password_hash,
         full_name,
         scope_code,
         organization_id,
         can_submit,
         can_publish,
         can_manage_displays,
         can_manage_users,
         can_manage_facebook,
         must_change_password,
         status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE, $11)
       RETURNING id`,
      [
        cleanEmail,
        passwordHash,
        cleanName,
        targetScope,
        resolvedOrgId,
        can_submit !== undefined ? Boolean(can_submit) : true,
        Boolean(can_publish),
        Boolean(can_manage_displays),
        Boolean(can_manage_users),
        Boolean(can_manage_facebook),
        status === 'pending' ? 'pending' : 'active'
      ]
    );

    const fresh = await query(
      `SELECT ${USER_COLUMNS} FROM users u LEFT JOIN org_units o ON u.scope_code = o.code LEFT JOIN student_organizations so ON u.organization_id = so.id WHERE u.id = $1`,
      [result.rows[0].id]
    );

    const createdUser = formatUserRow(fresh.rows[0]);
    await recordAuditLog(req.user.id, 'user_created', 'user', createdUser.id, {
      email: cleanEmail,
      scope_code: targetScope,
      capabilities: requestedCaps
    }, req.ip);

    res.status(201).json({ success: true, user: createdUser, administrator: createdUser });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'This email is already registered.' });
    }
    next(err);
  }
});

// PATCH /api/users/:id/capabilities - Update user permission flags
router.patch('/:id/capabilities', requireAuth, requireCanManageUsers, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id === req.user.id) {
      return res.status(400).json({ error: 'Cannot modify your own capability permissions.' });
    }

    const parsed = parseAndValidateCapabilities(req.body || {});
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    const { caps } = parsed;

    const ceilingError = checkCapabilityCeiling(req.user, caps);
    if (ceilingError) {
      return res.status(403).json({ error: ceilingError });
    }

    const target = await query(
      `SELECT id, scope_code, can_submit, can_publish, can_manage_displays, can_manage_users, can_manage_facebook
       FROM users WHERE id = $1`,
      [id]
    );
    if (target.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!canCallerAccessUser(req.user, target.rows[0].scope_code)) {
      return res.status(403).json({ error: 'Permission denied: User belongs to another organizational unit.' });
    }

    const prevCaps = {
      can_submit: target.rows[0].can_submit,
      can_publish: target.rows[0].can_publish,
      can_manage_displays: target.rows[0].can_manage_displays,
      can_manage_users: target.rows[0].can_manage_users,
      can_manage_facebook: target.rows[0].can_manage_facebook,
    };

    await query(
      `UPDATE users
       SET can_submit = COALESCE($1, can_submit),
           can_publish = COALESCE($2, can_publish),
           can_manage_displays = COALESCE($3, can_manage_displays),
           can_manage_users = COALESCE($4, can_manage_users),
           can_manage_facebook = COALESCE($5, can_manage_facebook),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $6`,
      [
        caps.can_submit !== undefined ? caps.can_submit : null,
        caps.can_publish !== undefined ? caps.can_publish : null,
        caps.can_manage_displays !== undefined ? caps.can_manage_displays : null,
        caps.can_manage_users !== undefined ? caps.can_manage_users : null,
        caps.can_manage_facebook !== undefined ? caps.can_manage_facebook : null,
        id
      ]
    );

    const fresh = await query(
      `SELECT ${USER_COLUMNS} FROM users u LEFT JOIN org_units o ON u.scope_code = o.code LEFT JOIN student_organizations so ON u.organization_id = so.id WHERE u.id = $1`,
      [id]
    );

    const updatedUser = formatUserRow(fresh.rows[0]);
    await recordAuditLog(req.user.id, 'capabilities_updated', 'user', id, {
      previous_capabilities: prevCaps,
      new_capabilities: {
        can_submit: updatedUser.can_submit,
        can_publish: updatedUser.can_publish,
        can_manage_displays: updatedUser.can_manage_displays,
        can_manage_users: updatedUser.can_manage_users,
        can_manage_facebook: updatedUser.can_manage_facebook,
      }
    }, req.ip);

    res.json({ success: true, user: updatedUser });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/users/:id/status - Toggle account status ('active' | 'pending' | 'disabled')
router.patch('/:id/status', requireAuth, requireCanManageUsers, (req, res, next) => setUserStatus(req, res, next));

// Shared by PATCH /:id/status and the legacy PATCH /:id (is_active) route
async function setUserStatus(req, res, next, override = {}) {
  try {
    const { id } = req.params;
    const { disabled_reason, reason } = req.body || {};
    const status = override.status ?? req.body?.status;

    if (!['active', 'pending', 'disabled'].includes(status)) {
      return res.status(400).json({ error: "Status must be 'active', 'pending', or 'disabled'" });
    }

    if (id === req.user.id && status === 'disabled') {
      return res.status(400).json({ error: 'You cannot disable your own account' });
    }

    const target = await query('SELECT id, scope_code, status FROM users WHERE id = $1', [id]);
    if (target.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!canCallerAccessUser(req.user, target.rows[0].scope_code)) {
      return res.status(403).json({ error: 'Permission denied: User belongs to another organizational unit.' });
    }

    const finalReason = status === 'disabled'
      ? (String(disabled_reason || reason || '').trim().slice(0, 300) || null)
      : null;

    await query(
      `UPDATE users
       SET status = $1, disabled_reason = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [status, finalReason, id]
    );

    const fresh = await query(
      `SELECT ${USER_COLUMNS} FROM users u LEFT JOIN org_units o ON u.scope_code = o.code LEFT JOIN student_organizations so ON u.organization_id = so.id WHERE u.id = $1`,
      [id]
    );

    const updatedUser = formatUserRow(fresh.rows[0]);
    await recordAuditLog(req.user.id, 'status_changed', 'user', id, {
      previous_status: target.rows[0].status,
      new_status: status,
      disabled_reason: finalReason
    }, req.ip);

    res.json({ success: true, user: updatedUser, administrator: updatedUser });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/users/:id - Backward compatibility toggle via ({ is_active: boolean })
router.patch('/:id', requireAuth, requireCanManageUsers, (req, res, next) => {
  const { is_active } = req.body || {};
  if (typeof is_active !== 'boolean') {
    return res.status(400).json({ error: 'is_active must be a boolean' });
  }
  return setUserStatus(req, res, next, { status: is_active ? 'active' : 'disabled' });
});

// PATCH /api/users/:id/scopes - Backward compatibility scope update
router.patch('/:id/scopes', requireAuth, requireCanManageUsers, async (req, res, next) => {
  try {
    const { id } = req.params;
    const target = await query('SELECT id, scope_code FROM users WHERE id = $1', [id]);
    if (target.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (req.user.scope_code !== 'ALL') {
      return res.status(403).json({ error: 'Only Campus Admins can reassign organizational units.' });
    }

    const rawScope = req.body?.scope_code || req.body?.college || req.body?.allowed_colleges?.[0];
    const newScope = normalizeScope(rawScope);

    await query(
      `UPDATE users SET scope_code = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2`,
      [newScope, id]
    );

    const fresh = await query(
      `SELECT ${USER_COLUMNS} FROM users u LEFT JOIN org_units o ON u.scope_code = o.code LEFT JOIN student_organizations so ON u.organization_id = so.id WHERE u.id = $1`,
      [id]
    );

    const updatedUser = formatUserRow(fresh.rows[0]);
    await recordAuditLog(req.user.id, 'scope_reassigned', 'user', id, {
      previous_scope: target.rows[0].scope_code,
      new_scope: newScope
    }, req.ip);

    res.json({ success: true, user: updatedUser, administrator: updatedUser });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/users/:id - Remove user
router.delete('/:id', requireAuth, requireCanManageUsers, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id === req.user.id) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }

    const target = await query('SELECT id, scope_code, email FROM users WHERE id = $1', [id]);
    if (target.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (!canCallerAccessUser(req.user, target.rows[0].scope_code)) {
      return res.status(403).json({ error: 'Permission denied: User belongs to another organizational unit.' });
    }

    await query('DELETE FROM users WHERE id = $1', [id]);
    await recordAuditLog(req.user.id, 'user_deleted', 'user', id, {
      email: target.rows[0].email,
      scope_code: target.rows[0].scope_code
    }, req.ip);

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// POST /api/users/import - Bulk import with scope protection
router.post('/import', requireAuth, requireCanManageUsers, async (req, res, next) => {
  try {
    if (!req.user.can_submit && req.user.scope_code !== 'ALL') {
      return res.status(403).json({ error: 'Permission denied: Cannot import submitter accounts without can_submit capability' });
    }
    const rows = Array.isArray(req.body?.users) ? req.body.users : req.body?.administrators;
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'users must be a non-empty array' });
    }

    let created = 0;
    let skipped = 0;
    const errors = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNum = i + 1;
      const fail = (msg) => errors.push({ row: rowNum, email: row?.email ? String(row.email) : null, error: msg });

      if (!row || typeof row !== 'object') {
        fail('Row must be an object');
        continue;
      }

      const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
      const fullName = typeof row.full_name === 'string' ? row.full_name.trim() : '';
      const password = typeof row.password === 'string' ? row.password.trim() : '';

      if (!email || !fullName || password.length < 6) {
        fail('Valid email, full name, and min 6-char password required');
        continue;
      }

      // Determine scope
      let scope = normalizeScope(row.scope_code || row.college || 'ALL');
      if (req.user.scope_code !== 'ALL') {
        scope = req.user.scope_code; // Enforce caller's scope
      }

      try {
        const passwordHash = await bcrypt.hash(password, 10);
        const result = await query(
          `INSERT INTO users (
             email, password_hash, full_name, scope_code,
             can_submit, can_publish, can_manage_displays, can_manage_users, can_manage_facebook,
             must_change_password, status
           ) VALUES ($1, $2, $3, $4, TRUE, FALSE, FALSE, FALSE, FALSE, TRUE, 'active')
           ON CONFLICT (email) DO NOTHING
           RETURNING id`,
          [email, passwordHash, fullName, scope]
        );

        if (result.rows.length > 0) created++;
        else skipped++;
      } catch (rowErr) {
        fail('Database error saving user');
      }
    }

    await recordAuditLog(req.user.id, 'users_bulk_imported', 'user_batch', null, {
      created,
      skipped,
      error_count: errors.length
    }, req.ip);

    res.status(created > 0 ? 201 : 200).json({ success: true, created, skipped, errors });
  } catch (err) {
    next(err);
  }
});

export default router;
