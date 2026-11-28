import express from 'express';
import { requireAdmin } from '../middleware/auth.js';
import { query } from '../config/db.js';
import {
  createAnnouncement,
  updateAnnouncement,
} from '../services/dbService.js';

const router = express.Router();

/**
 * GET /api/announcements
 * List announcements with optional search query & status filtering.
 */
router.get('/', requireAdmin, async (req, res, next) => {
  try {
    const { q, status } = req.query;
    let sql = `
      SELECT 
        id, title, body, publish_status, status,
        starts_at, ends_at, image_url, image_urls,
        created_by, author_email, created_at, updated_at
      FROM v_announcements
      WHERE 1=1
    `;
    const params = [];

    if (status && status !== 'all') {
      params.push(status.toLowerCase());
      sql += ` AND status = $${params.length}`;
    }

    if (q && q.trim()) {
      params.push(`%${q.trim()}%`);
      sql += ` AND (title ILIKE $${params.length} OR body ILIKE $${params.length})`;
    }

    sql += ' ORDER BY created_at DESC';

    const result = await query(sql, params);
    res.json({ announcements: result.rows });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/announcements/:id
 * Retrieve a single announcement by ID with all image URLs.
 */
router.get('/:id', requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const sql = `
      SELECT 
        id, title, body, publish_status, status,
        starts_at, ends_at, image_url, image_urls,
        created_by, author_email, created_at, updated_at
      FROM v_announcements
      WHERE id = $1
    `;
    const result = await query(sql, [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    res.json({ announcement: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/announcements
 * Create an announcement with normalized multi-image support & legacy image_url fallback.
 * Uses real PostgreSQL transactions and enforces authenticated administrator identity.
 */
router.post('/', requireAdmin, async (req, res, next) => {
  try {
    const {
      title,
      body,
      publish_status = 'draft',
      starts_at,
      ends_at,
      image_urls,
      image_url,
      display_ids = [],
    } = req.body;

    // Validation
    if (!title || !title.trim()) {
      return res.status(400).json({ error: 'Announcement title is required' });
    }
    if (!body || !body.trim()) {
      return res.status(400).json({ error: 'Announcement body is required' });
    }
    if (!starts_at || !ends_at) {
      return res.status(400).json({ error: 'starts_at and ends_at dates are required' });
    }
    if (new Date(ends_at) <= new Date(starts_at)) {
      return res.status(400).json({ error: 'ends_at must be strictly after starts_at' });
    }

    const validStatuses = ['draft', 'published', 'archived'];
    if (!validStatuses.includes(publish_status)) {
      return res.status(400).json({
        error: `publish_status must be one of: ${validStatuses.join(', ')}`,
      });
    }

    const actorId = req.user?.id;
    if (!actorId) {
      return res.status(401).json({ error: 'Unauthorized: Missing authenticated administrator profile' });
    }

    const createdAnnouncement = await createAnnouncement({
      title: title.trim(),
      body: body.trim(),
      publish_status,
      starts_at,
      ends_at,
      image_urls,
      image_url,
      created_by: actorId,
      display_ids,
    });

    res.status(201).json({
      message: 'Announcement created successfully',
      announcement: createdAnnouncement,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/announcements/:id
 * Update an existing announcement and re-sync its ordered image URLs within a PostgreSQL transaction.
 */
router.put('/:id', requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { title, body, starts_at, ends_at, publish_status } = req.body;

    if (starts_at && ends_at && new Date(ends_at) <= new Date(starts_at)) {
      return res.status(400).json({ error: 'ends_at must be strictly after starts_at' });
    }

    if (publish_status) {
      const validStatuses = ['draft', 'published', 'archived'];
      if (!validStatuses.includes(publish_status)) {
        return res.status(400).json({
          error: `publish_status must be one of: ${validStatuses.join(', ')}`,
        });
      }
    }

    const updatedAnnouncement = await updateAnnouncement(id, req.body);
    if (!updatedAnnouncement) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    res.json({
      message: 'Announcement updated successfully',
      announcement: updatedAnnouncement,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * DELETE /api/announcements/:id
 * Soft-delete announcement by setting deleted_at = CURRENT_TIMESTAMP.
 */
router.delete('/:id', requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    const sql = `
      UPDATE announcements
      SET deleted_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND deleted_at IS NULL
      RETURNING id
    `;
    const result = await query(sql, [id]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    res.json({ message: 'Announcement soft-deleted successfully' });
  } catch (err) {
    next(err);
  }
});

export default router;
