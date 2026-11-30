import express from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../config/db.js';
import { requireAuth, signAuthToken } from '../middleware/auth.js';
import { normalizeScope } from '../utils/scope.js';

const router = express.Router();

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
    status: user.status,
    // Backward compatibility aliases
    role: (user.can_manage_users && user.scope_code === 'ALL') ? 'lead_admin' : 'admin',
    college: user.scope_code,
    allowed_colleges: user.scope_code === 'ALL' ? [] : [user.scope_code],
    created_at: user.created_at
  };
}

// POST /api/auth/login - Capability & 3NF User Authentication
router.post('/login', async (req, res, next) => {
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

    const isMatch = await bcrypt.compare(password.trim(), user.password_hash);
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
router.post('/register', async (req, res, next) => {
  try {
    const { email, password, full_name, college, scope_code } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof full_name === 'string' ? full_name.trim() : '';
    const cleanPass = typeof password === 'string' ? password.trim() : '';

    if (!cleanName || !cleanEmail || !cleanPass) {
      return res.status(400).json({ error: 'Full name, email, and password are required' });
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid institutional email address' });
    }
    if (!cleanEmail.endsWith(INSTITUTIONAL_DOMAIN)) {
      return res.status(400).json({ 
        error: `Only Western Mindanao State University institutional accounts (${INSTITUTIONAL_DOMAIN}) are eligible for authoring access.` 
      });
    }
    if (cleanPass.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const rawScope = scope_code || college || 'ALL';
    const targetScope = normalizeScope(rawScope);

    // Verify target scope exists in org_units
    const scopeCheck = await query('SELECT code FROM org_units WHERE code = $1', [targetScope]);
    if (scopeCheck.rows.length === 0) {
      return res.status(400).json({ error: `Organizational unit '${targetScope}' is not recognized.` });
    }

    const passwordHash = await bcrypt.hash(cleanPass, 10);

    // Default permissions for new registrant: authoring only (can_submit = true), pending review
    await query(
      `INSERT INTO users (
         email, 
         password_hash, 
         full_name, 
         scope_code, 
         can_submit, 
         can_publish, 
         can_manage_displays, 
         can_manage_users, 
         can_manage_facebook, 
         status
       ) VALUES ($1, $2, $3, $4, TRUE, FALSE, FALSE, FALSE, FALSE, 'pending')`,
      [cleanEmail, passwordHash, cleanName, targetScope]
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
       RETURNING id, email, full_name, scope_code, can_submit, can_publish, can_manage_displays, can_manage_users, can_manage_facebook, status, created_at`,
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

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  res.json({ success: true, message: 'Logged out successfully' });
});

export default router;
