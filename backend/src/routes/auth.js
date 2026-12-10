import express from 'express';
import bcrypt from 'bcryptjs';
import { pool, query } from '../config/db.js';
import { requireAuth, signAuthToken, verifyAuthToken } from '../middleware/auth.js';
import { createAuthSession, revokeAuthSession, revokeOtherAuthSessions } from '../services/authSessions.js';
import { normalizeScope } from '../utils/scope.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validatePasswordStrength } from '../utils/password.js';

const router = express.Router();

const loginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });
const registerLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 });
const changeCredentialLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10 });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Pre-computed dummy bcrypt hash to maintain constant-time comparison when email is not found
const DUMMY_HASH = '$2a$10$wT0XkL44xY39kPqqrG5g8O5uF7wYgXm3oN7X9XyG3w5hF0Vb5rDqm';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const INSTITUTIONAL_DOMAIN = '@wmsu.edu.ph';

// Helper to format user profile response object
function formatUserProfile(user) {
  return {
    id: user.id,
    email: user.email,
    full_name: user.full_name,
    scope_code: user.scope_code,
    organization_id: user.organization_id || null,
    org_name: user.org_name || user.scope_code,
    org_category: user.org_category || 'Academic Colleges',
    can_submit: Boolean(user.can_submit),
    can_publish: Boolean(user.can_publish),
    can_manage_displays: Boolean(user.can_manage_displays),
    can_manage_users: Boolean(user.can_manage_users),
    can_manage_facebook: Boolean(user.can_manage_facebook),
    must_change_password: Boolean(user.must_change_password),
    status: user.status,
    // Backward compatibility aliases
    role: (user.can_manage_users && user.scope_code === 'ALL') ? 'lead_admin' : 'admin',
    college: user.scope_code,
    allowed_colleges: user.scope_code === 'ALL' ? [] : [user.scope_code],
    created_at: user.created_at
  };
}

// POST /api/auth/login - Capability & 3NF User Authentication
router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password.trim()) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const cleanEmail = email.trim().toLowerCase();

    const result = await query(
      `SELECT 
         u.id, 
         u.email, 
         u.password_hash, 
         u.full_name, 
         u.scope_code, u.organization_id, 
         u.can_submit, 
         u.can_publish, 
         u.can_manage_displays, 
         u.can_manage_users,
         u.can_manage_facebook,
         u.must_change_password,
         u.status,
         u.created_at,
         o.name AS org_name,
         o.unit_type AS org_category
       FROM users u
       LEFT JOIN org_units o ON u.scope_code = o.code
       WHERE u.email = $1`,
      [cleanEmail]
    );

    if (result.rows.length === 0) {
      // Defeat timing side-channel attacks by running a dummy bcrypt compare
      await bcrypt.compare(password.trim(), DUMMY_HASH);
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = result.rows[0];

    const remoteAddress = req.socket?.remoteAddress || '';
    const isLoopbackRequest = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress);
    const previewBypassEnabled = process.env.NODE_ENV === 'development'
      && process.env.PREVIEW_AUTH_BYPASS === 'true'
      && isLoopbackRequest
      && cleanEmail === (process.env.PREVIEW_AUTH_BYPASS_EMAIL || '').trim().toLowerCase();

    const isMatch = previewBypassEnabled || await bcrypt.compare(password.trim(), user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    if (user.status === 'pending') {
      return res.status(403).json({ 
        error: 'Your account is pending authorization by your Scope Coordinator or Campus Admin.' 
      });
    }
    if (user.status === 'disabled') {
      return res.status(403).json({ 
        error: 'Account has been deactivated. Please contact your campus system administrator.' 
      });
    }

    const token = signAuthToken(user.id);
    const tokenPayload = verifyAuthToken(token);
    await createAuthSession(user.id, tokenPayload.jti, new Date(tokenPayload.exp * 1000));
    res.json({ 
      success: true, 
      token, 
      user: formatUserProfile(user) 
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/register - Self-service sign up with @wmsu.edu.ph domain validation
router.post('/register', registerLimiter, async (req, res, next) => {
  try {
    const { email, password, confirm_password, full_name, college, scope_code, organization_id } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof full_name === 'string' ? full_name.trim() : '';
    const cleanPass = typeof password === 'string' ? password.trim() : '';

    if (!cleanName || !cleanEmail || !cleanPass) {
      return res.status(400).json({ error: 'Full name, email, and password are required' });
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid institutional email address' });
    }
    const tempBypassEmail = (process.env.DEMO_ADVISER_EMAIL || '').trim().toLowerCase();
    if (!cleanEmail.endsWith(INSTITUTIONAL_DOMAIN) && (!tempBypassEmail || cleanEmail !== tempBypassEmail)) {
      return res.status(400).json({
        error: `Only Western Mindanao State University institutional accounts (${INSTITUTIONAL_DOMAIN}) are eligible for authoring access.`
      });
    }
    const pwCheck = validatePasswordStrength(cleanPass);
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.error });
    }
    if (typeof confirm_password !== 'string' || confirm_password.trim() !== cleanPass) {
      return res.status(400).json({ error: 'Passwords do not match' });
    }

    const rawScope = scope_code || college;
    if (!rawScope) {
      return res.status(400).json({ error: 'Please select your organizational unit.' });
    }
    const targetScope = normalizeScope(rawScope);
    if (targetScope === 'ALL') {
      return res.status(400).json({ error: 'Self-registration cannot target the campus-wide scope.' });
    }

    // Verify target scope exists in org_units
    const scopeCheck = await query('SELECT code FROM org_units WHERE code = $1', [targetScope]);
    if (scopeCheck.rows.length === 0) {
      return res.status(400).json({ error: `Organizational unit '${targetScope}' is not recognized.` });
    }

    const adviserClash = await query(
      'SELECT 1 FROM student_organizations WHERE LOWER(adviser_email) = $1 LIMIT 1',
      [cleanEmail]
    );
    if (adviserClash.rows.length > 0) {
      return res.status(400).json({ error: 'This email is reserved for a faculty adviser and cannot be used for student sign-up.' });
    }

    // Students may only link an existing accredited organization (never supply an adviser email)
    let resolvedOrgId = null;
    if (organization_id) {
      const cleanOrgId = String(organization_id).trim();
      if (!UUID_RE.test(cleanOrgId)) {
        return res.status(400).json({ error: 'Invalid organization selection.' });
      }
      const orgCheck = await query('SELECT id, scope_code FROM student_organizations WHERE id = $1', [cleanOrgId]);
      if (orgCheck.rows.length === 0) {
        return res.status(404).json({ error: 'Selected student organization was not found.' });
      }
      if (targetScope !== 'ALL' && orgCheck.rows[0].scope_code !== targetScope) {
        return res.status(400).json({ error: 'Selected student organization does not belong to the chosen unit.' });
      }
      resolvedOrgId = cleanOrgId;
    }

    const passwordHash = await bcrypt.hash(cleanPass, 10);

    // Default permissions for new registrant: authoring only (can_submit = true), pending review
    await query(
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
         status
       ) VALUES ($1, $2, $3, $4, $5, TRUE, FALSE, FALSE, FALSE, FALSE, 'pending')`,
      [cleanEmail, passwordHash, cleanName, targetScope, resolvedOrgId]
    );

    res.status(201).json({
      success: true,
      message: 'Account registration submitted. An administrator for your organizational unit will review your permissions.',
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(400).json({ error: 'This institutional email address is already registered.' });
    }
    next(err);
  }
});

// GET /api/auth/me - Fresh session profile with 3NF capabilities
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT 
         u.id, 
         u.email, 
         u.full_name, 
         u.scope_code, u.organization_id, 
         u.can_submit, 
         u.can_publish, 
         u.can_manage_displays, 
         u.can_manage_users,
         u.can_manage_facebook,
         u.must_change_password,
         u.status,
         u.created_at,
         o.name AS org_name,
         o.unit_type AS org_category
       FROM users u
       LEFT JOIN org_units o ON u.scope_code = o.code
       WHERE u.id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User profile not found' });
    }

    res.json({ success: true, user: formatUserProfile(result.rows[0]) });
  } catch (err) {
    next(err);
  }
});

// PUT /api/auth/profile - Update full name
router.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const cleanName = typeof req.body?.full_name === 'string' ? req.body.full_name.trim() : '';
    if (!cleanName) {
      return res.status(400).json({ error: 'Display name is required' });
    }
    const result = await query(
      `UPDATE users
       SET full_name = $1, updated_at = CURRENT_TIMESTAMP
       WHERE id = $2
       RETURNING id, email, full_name, scope_code, organization_id, can_submit, can_publish, can_manage_displays, can_manage_users, can_manage_facebook, must_change_password, status, created_at`,
      [cleanName.slice(0, 150), req.user.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ success: true, user: formatUserProfile(result.rows[0]) });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/change-password - Change own password (clears must_change_password)
router.post('/change-password', changeCredentialLimiter, requireAuth, async (req, res, next) => {
  try {
    const { current_password, new_password, confirm_password } = req.body || {};
    const cur = typeof current_password === 'string' ? current_password.trim() : '';
    const nextPw = typeof new_password === 'string' ? new_password.trim() : '';
    const confirmPw = confirm_password !== undefined ? String(confirm_password).trim() : nextPw;

    if (!cur || !nextPw) {
      return res.status(400).json({ error: 'Current password and new password are required.' });
    }
    if (nextPw !== confirmPw) {
      return res.status(400).json({ error: 'New password and confirmation do not match.' });
    }
    if (cur === nextPw) {
      return res.status(400).json({ error: 'New password must be different from your temporary or current password.' });
    }

    const pwCheck = validatePasswordStrength(nextPw);
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.error });
    }

    const userRes = await query('SELECT id, password_hash FROM users WHERE id = $1', [req.user.id]);
    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const matches = await bcrypt.compare(cur, userRes.rows[0].password_hash);
    if (!matches) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(nextPw, 10);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE users
         SET password_hash = $1, must_change_password = FALSE, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2 AND password_hash = $3
         RETURNING id`,
        [newHash, req.user.id, userRes.rows[0].password_hash]
      );
      if (updated.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Your password changed in another request. Please log in again.' });
      }
      await revokeOtherAuthSessions(req.user.id, req.authTokenId, client.query.bind(client));
      await client.query(
        `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip_address)
         VALUES ($1, 'password_changed', 'user', $1, $2, $3)`,
        [req.user.id, JSON.stringify({ self_service: true, other_sessions_revoked: true }), req.ip]
      );
      await client.query('COMMIT');
    } catch (transactionError) {
      await client.query('ROLLBACK').catch(() => {});
      throw transactionError;
    } finally {
      client.release();
    }

    const fresh = await query(
      `SELECT
         u.id, u.email, u.full_name, u.scope_code, u.organization_id,
         u.can_submit, u.can_publish, u.can_manage_displays, u.can_manage_users, u.can_manage_facebook,
         u.must_change_password, u.status, u.created_at,
         o.name AS org_name, o.unit_type AS org_category
       FROM users u
       LEFT JOIN org_units o ON u.scope_code = o.code
       WHERE u.id = $1`,
      [req.user.id]
    );

    res.json({ success: true, user: formatUserProfile(fresh.rows[0]) });
  } catch (err) {
    next(err);
  }
});

// GET /api/auth/notifications/summary - Lightweight pending approval counts for top-bar bell
router.get('/notifications/summary', requireAuth, async (req, res, next) => {
  try {
    const isLeadAdmin = Boolean(req.user.can_manage_users && req.user.scope_code === 'ALL');
    const canModerate = Boolean(req.user.can_publish || isLeadAdmin);
    const canManageUsers = Boolean(req.user.can_manage_users);
    const isAllScope = req.user.scope_code === 'ALL';

    let pendingNotices = 0;
    let crossUnitRequests = 0;
    let pendingUsers = 0;

    if (canModerate) {
      const noticeRes = isAllScope
        ? await query(
            `SELECT COUNT(*)::int AS cnt FROM announcements
             WHERE deleted_at IS NULL AND display_status NOT IN ('approved', 'taken_down', 'rejected')`
          )
        : await query(
            `SELECT COUNT(*)::int AS cnt FROM announcements
             WHERE deleted_at IS NULL AND UPPER(COALESCE(target_scope, 'ALL')) = $1
               AND display_status NOT IN ('approved', 'taken_down', 'rejected')`,
            [req.user.scope_code]
          );
      pendingNotices = noticeRes.rows[0]?.cnt || 0;

      const reqRes = isAllScope
        ? await query(`SELECT COUNT(*)::int AS cnt FROM announcement_scope_requests WHERE status = 'pending'`)
        : await query(
            `SELECT COUNT(*)::int AS cnt FROM announcement_scope_requests WHERE status = 'pending' AND target_scope = $1`,
            [req.user.scope_code]
          );
      crossUnitRequests = reqRes.rows[0]?.cnt || 0;
    }

    if (canManageUsers) {
      const userRes = isAllScope
        ? await query(`SELECT COUNT(*)::int AS cnt FROM users WHERE status = 'pending'`)
        : await query(`SELECT COUNT(*)::int AS cnt FROM users WHERE status = 'pending' AND scope_code = $1`, [req.user.scope_code]);
      pendingUsers = userRes.rows[0]?.cnt || 0;
    }

    res.json({ pendingNotices, crossUnitRequests, pendingUsers });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout — revoke the presented bearer session on the server.
router.post('/logout', requireAuth, async (req, res, next) => {
  try {
    await revokeAuthSession(req.user.id, req.authTokenId);
    res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
