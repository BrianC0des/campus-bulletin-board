import express from 'express';
import { requireAdmin, requireDisplayCredential } from '../middleware/auth.js';
import { query } from '../config/db.js';
import { getActiveContent } from '../services/dbService.js';

const router = express.Router();

/**
 * GET /api/displays
 * List all campus displays (Admin only).
 */
router.get('/', requireAdmin, async (req, res, next) => {
  try {
    const result = await query(`
      SELECT 
        d.id, d.name, d.location, d.is_paired, d.is_online, d.last_seen_at, d.rotation_seconds,
        COUNT(ad.announcement_id) AS active_announcements_count
      FROM displays d
      LEFT JOIN announcement_displays ad ON d.id = ad.display_id
      GROUP BY d.id
      ORDER BY d.name ASC
    `);
    res.json({ displays: result.rows });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/displays/active-content
 * Real-time polling endpoint for physical display screens.
 * Enforces requireDisplayCredential and executes real PostgreSQL query retrieving ordered image_urls.
 */
router.get('/active-content', requireDisplayCredential, async (req, res, next) => {
  try {
    const displayId = req.display?.id || req.query.display_id || null;
    const content = await getActiveContent(displayId);
    res.json(content);
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/displays/:id/unregister
 * Unregisters a display and marks it unpaired (Admin only).
 */
router.post('/:id/unregister', requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    await query(
      `UPDATE displays 
       SET is_paired = FALSE, paired_at = NULL, is_online = FALSE, last_seen_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [id]
    );
    res.json({ message: 'Display unregistered successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
