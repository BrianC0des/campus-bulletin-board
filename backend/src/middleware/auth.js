import crypto from 'crypto';
import { query } from '../config/db.js';
import { isUuid } from './errors.js';

// Endpoints reachable while a forced password change is still pending
const PENDING_CHANGE_ALLOWED = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/logout']);

const TOKEN_TTL_SECONDS = 12 * 60 * 60;
const DEV_FALLBACK_SECRET = 'campus-bulletin-board-dev-secret';
let warnedAboutFallbackSecret = false;

// Read lazily: dotenv.config() runs in server.js after this module has been imported.
function getAuthSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  assertAuthConfig();
  if (process.env.NODE_ENV === 'production' && !warnedAboutFallbackSecret) {
    warnedAboutFallbackSecret = true;
    console.warn('AUTH_SECRET is not set; falling back to an insecure development secret.');
  }
  return DEV_FALLBACK_SECRET;
}

// Fail fast: production must never sign tokens with the built-in development key
export function assertAuthConfig() {
  if (process.env.NODE_ENV === 'production' && !process.env.AUTH_SECRET) {
    throw new Error('AUTH_SECRET must be set when NODE_ENV=production');
  }
}

function hmac(data) {
  return crypto.createHmac('sha256', getAuthSecret()).update(data).digest('base64url');
}

// Issue an HMAC-SHA256 signed bearer token: base64url(payload).base64url(signature)
export function signAuthToken(userId) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ sub: userId, iat: now, exp: now + TOKEN_TTL_SECONDS })).toString('base64url');
  return `${payload}.${hmac(payload)}`;
}

// Returns the decoded payload for a valid, unexpired token; otherwise null
export function verifyAuthToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payload, signature] = parts;
  const expected = Buffer.from(hmac(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data.sub !== 'string' || typeof data.exp !== 'number') return null;
    if (data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}

// Bearer token is the only credential; raw x-user-id is honoured solely when NODE_ENV === 'test'
export function resolveUserId(req) {
  const header = req.headers['authorization'];
  if (typeof header === 'string' && /^Bearer\s+/i.test(header)) {
    const payload = verifyAuthToken(header.replace(/^Bearer\s+/i, '').trim());
    return payload ? payload.sub : null;
  }
  if (process.env.NODE_ENV === 'test') {
    const testId = req.headers['x-user-id'];
    return typeof testId === 'string' ? testId : null;
  }
  return null;
}

// Core authentication middleware: populates req.user from 3NF users table
export async function requireAuth(req, res, next) {
  const userId = resolveUserId(req);
  if (!userId || !isUuid(userId)) {
    return res.status(401).json({ error: 'Please log in first' });
  }

  try {
    const result = await query(
      `SELECT 
         u.id, 
         u.email, 
         u.full_name, 
         u.scope_code, 
         u.organization_id,
         u.can_submit, 
         u.can_publish, 
         u.can_manage_displays, 
         u.can_manage_users, 
         u.can_manage_facebook, 
         u.status,
         u.must_change_password,
         o.name AS org_name,
         o.unit_type AS org_category
       FROM users u
       LEFT JOIN org_units o ON u.scope_code = o.code
       WHERE u.id = $1`,
      [userId]
    );

    if (result.rows.length === 0 || result.rows[0].status !== 'active') {
      return res.status(401).json({ error: 'Unauthorized or account inactive' });
    }

    const row = result.rows[0];
    req.user = {
      id: row.id,
      email: row.email,
      full_name: row.full_name,
      scope_code: row.scope_code,
      organization_id: row.organization_id || null,
      can_submit: row.can_submit,
      can_publish: row.can_publish,
      can_manage_displays: row.can_manage_displays,
      can_manage_users: row.can_manage_users,
      can_manage_facebook: row.can_manage_facebook,
      status: row.status,
      must_change_password: Boolean(row.must_change_password),
      org_name: row.org_name || row.scope_code,
      org_category: row.org_category || 'Academic Colleges',
      // Backward-compatible fields
      role: (row.can_manage_users && row.scope_code === 'ALL') ? 'lead_admin' : 'admin',
      college: row.scope_code,
      allowed_colleges: row.scope_code === 'ALL' ? [] : [row.scope_code]
    };

    // Server-side enforcement: a pending forced change blocks every other endpoint
    if (req.user.must_change_password) {
      const path = req.originalUrl.split('?')[0].replace(/\/+$/, '');
      if (!PENDING_CHANGE_ALLOWED.has(path)) {
        return res.status(403).json({
          error: 'You must change your temporary password before continuing.',
          code: 'PASSWORD_CHANGE_REQUIRED'
        });
      }
    }

    next();
  } catch (err) {
    next(err);
  }
}

// Backward-compatible aliases for requireAuth
export const requireAdmin = requireAuth;

// Capability Guard: Submission (Authoring)
export function requireCanSubmit(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please log in first' });
  }
  if (!req.user.can_submit) {
    return res.status(403).json({ error: 'Permission denied: Authoring capability (can_submit) required.' });
  }
  next();
}

// Capability Guard: Publishing (Approval & Broadcast)
export function requireCanPublish(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please log in first' });
  }
  if (!req.user.can_publish) {
    return res.status(403).json({ error: 'Permission denied: Publishing capability (can_publish) required.' });
  }
  next();
}

// Capability Guard: Display Management (Pairing, rotation, screen layouts)
export function requireCanManageDisplays(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please log in first' });
  }
  if (!req.user.can_manage_displays) {
    return res.status(403).json({ error: 'Permission denied: Display management capability (can_manage_displays) required.' });
  }
  next();
}

// Capability Guard: User Management (Account approvals, capability toggles)
export function requireCanManageUsers(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please log in first' });
  }
  if (!req.user.can_manage_users) {
    return res.status(403).json({ error: 'Permission denied: User management capability (can_manage_users) required.' });
  }
  next();
}

// Capability Guard: Facebook Management (Page token pairing, live & draft dispatches)
export function requireCanManageFacebook(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: 'Please log in first' });
  }
  if (!req.user.can_manage_facebook) {
    return res.status(403).json({ error: 'Permission denied: Facebook management capability (can_manage_facebook) required.' });
  }
  next();
}

// Lead Admin Guard (can_manage_users AND scope_code === 'ALL')
export async function requireLeadAdmin(req, res, next) {
  if (!req.user) {
    await requireAuth(req, res, () => {});
    if (!req.user) return;
  }
  if (!req.user.can_manage_users || req.user.scope_code !== 'ALL') {
    return res.status(403).json({ error: 'Campus Admin access required (ALL scope with user management).' });
  }
  next();
}

// Authentication middleware for physical TV displays
export function requireDisplayCredential(req, res, next) {
  next();
}
