import { query } from '../config/db.js';

/**
 * Authentication and authorization middleware for campus administrators.
 * Enforces valid active administrator identity from administrator_profiles.
 */
export async function requireAdmin(req, res, next) {
  const userId = req.headers['x-user-id'];

  if (!userId || !userId.trim()) {
    return res.status(401).json({ error: 'Authentication required: Missing administrator credentials' });
  }

  try {
    const result = await query(
      'SELECT id, email, full_name, role, status FROM administrator_profiles WHERE id = $1',
      [userId.trim()]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Unauthorized: Administrator account not found' });
    }

    const admin = result.rows[0];

    if (admin.status === 'disabled') {
      return res.status(403).json({ error: 'Forbidden: Administrator account has been disabled' });
    }

    req.user = admin;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Authentication and credential verification middleware for physical display screens.
 * Enforces valid registered and paired display credentials.
 */
export async function requireDisplayCredential(req, res, next) {
  const displayId = req.query.display_id || req.headers['x-display-id'];

  if (!displayId || !displayId.trim()) {
    return res.status(401).json({ error: 'Authentication required: Missing display identifier' });
  }

  try {
    const result = await query(
      'SELECT id, name, location, is_paired, is_online, rotation_seconds FROM displays WHERE id = $1',
      [displayId.trim()]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Display not found: Unrecognized display identifier' });
    }

    const display = result.rows[0];

    if (!display.is_paired) {
      return res.status(403).json({ error: 'Forbidden: Display is not yet paired to campus network' });
    }

    req.display = display;
    next();
  } catch (err) {
    next(err);
  }
}
