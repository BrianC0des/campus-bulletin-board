import express from 'express';
import { query } from '../config/db.js';
import { requireAdmin, requireCanPublish, requireLeadAdmin } from '../middleware/auth.js';
import { upload } from '../middleware/upload.js';
import { canAccessCollege, RESERVED_COLLEGE_CODES } from '../utils/scope.js';

// Units are stored in org_units. The /api/colleges path and the `college(s)` response keys are
// kept so existing clients keep working.
const router = express.Router();

const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,29}$/;

const CATEGORY_TO_TYPE = {
  'Academic Colleges': 'academic_college',
  'Administrative Offices': 'administrative_office',
  'Student Governance': 'student_governance',
};

const UNIT_COLUMNS = `code AS id, code, name,
  CASE unit_type
    WHEN 'academic_college' THEN 'Academic Colleges'
    WHEN 'administrative_office' THEN 'Administrative Offices'
    WHEN 'student_governance' THEN 'Student Governance'
  END AS category,
  logo_url, created_at`;

// GET /api/colleges - List all units (the campus-wide scope is not a unit)
router.get('/', async (req, res, next) => {
  try {
    const result = await query(
      `SELECT ${UNIT_COLUMNS} FROM org_units WHERE unit_type <> 'campus_wide' ORDER BY category ASC, code ASC`
    );
    res.json({ colleges: result.rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/colleges - Add or update a unit (Campus Admin)
router.post('/', requireLeadAdmin, async (req, res, next) => {
  try {
    const rawCode = String(req.body?.code || '').trim().toUpperCase().replace(/\s+/g, '-');
    const name = String(req.body?.name || '').trim();
    const category = String(req.body?.category || 'Academic Colleges').trim();

    if (!CODE_RE.test(rawCode)) {
      return res.status(400).json({ error: 'Code must be 2–30 uppercase letters, numbers, or dashes (e.g. CAIS)' });
    }
    if (RESERVED_COLLEGE_CODES.includes(rawCode)) {
      return res.status(400).json({ error: `'${rawCode}' is a reserved code and cannot be used for a unit` });
    }
    if (name.length < 2 || name.length > 150) {
      return res.status(400).json({ error: 'Unit name must be 2–150 characters' });
    }
    if (!Object.hasOwn(CATEGORY_TO_TYPE, category)) {
      return res.status(400).json({ error: `Group must be one of: ${Object.keys(CATEGORY_TO_TYPE).join(', ')}` });
    }

    const result = await query(
      `INSERT INTO org_units (code, name, unit_type)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, unit_type = EXCLUDED.unit_type
       RETURNING ${UNIT_COLUMNS}`,
      [rawCode, name, CATEGORY_TO_TYPE[category]]
    );
    res.status(201).json({ success: true, college: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/colleges/:code/logo - Upload or replace a unit logo
router.post('/:code/logo', requireAdmin, upload.fields([{ name: 'image', maxCount: 1 }]), async (req, res, next) => {
  try {
    if (!req.user?.can_publish && !req.user?.can_manage_users) {
      return res.status(403).json({ error: 'Permission denied: Publishing or user management capability required' });
    }
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!CODE_RE.test(code) || (code !== 'ALL' && RESERVED_COLLEGE_CODES.includes(code))) {
      return res.status(400).json({ error: 'Invalid unit code' });
    }
    if (!canAccessCollege(req.user, code)) {
      return res.status(403).json({ error: 'You do not have access to update this unit logo' });
    }
    const urls = req.files?.uploadedUrls || [];
    const logoUrl = urls[0];
    if (!logoUrl) {
      return res.status(400).json({ error: 'Logo image file is required' });
    }
    const result = await query(
      `UPDATE org_units SET logo_url = $1 WHERE code = $2 RETURNING ${UNIT_COLUMNS}`,
      [logoUrl, code]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Unit not found' });
    }
    res.json({ success: true, college: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/colleges/:code/logo - Remove a unit logo
router.delete('/:code/logo', requireAdmin, async (req, res, next) => {
  try {
    if (!req.user?.can_publish && !req.user?.can_manage_users) {
      return res.status(403).json({ error: 'Permission denied: Publishing or user management capability required' });
    }
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!CODE_RE.test(code) || (code !== 'ALL' && RESERVED_COLLEGE_CODES.includes(code))) {
      return res.status(400).json({ error: 'Invalid unit code' });
    }
    if (!canAccessCollege(req.user, code)) {
      return res.status(403).json({ error: 'You do not have access to remove this unit logo' });
    }
    const result = await query(
      `UPDATE org_units SET logo_url = NULL WHERE code = $1 RETURNING ${UNIT_COLUMNS}`,
      [code]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Unit not found' });
    }
    res.json({ success: true, college: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/colleges/:code - Edit a unit's name and group (Campus Admin).
// The code itself is the key users, displays and announcements reference, so it is not editable.
router.put('/:code', requireLeadAdmin, async (req, res, next) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    const name = String(req.body?.name || '').trim();
    const category = String(req.body?.category || '').trim();

    if (RESERVED_COLLEGE_CODES.includes(code)) {
      return res.status(400).json({ error: 'The campus-wide scope cannot be edited' });
    }
    if (name.length < 2 || name.length > 150) {
      return res.status(400).json({ error: 'Unit name must be 2–150 characters' });
    }
    if (!Object.hasOwn(CATEGORY_TO_TYPE, category)) {
      return res.status(400).json({ error: `Group must be one of: ${Object.keys(CATEGORY_TO_TYPE).join(', ')}` });
    }

    const result = await query(
      `UPDATE org_units SET name = $2, unit_type = $3
       WHERE code = $1 AND unit_type <> 'campus_wide'
       RETURNING ${UNIT_COLUMNS}`,
      [code, name, CATEGORY_TO_TYPE[category]]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Unit not found' });
    }
    res.json({ success: true, college: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/colleges/:code - Remove an unused unit (Campus Admin)
router.delete('/:code', requireLeadAdmin, async (req, res, next) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (RESERVED_COLLEGE_CODES.includes(code)) {
      return res.status(400).json({ error: 'The campus-wide scope cannot be removed' });
    }
    const result = await query('DELETE FROM org_units WHERE code = $1 RETURNING code', [code]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Unit not found' });
    }
    res.json({ success: true });
  } catch (err) {
    // Users, displays, announcements and organizations reference units
    if (err.code === '23503') {
      return res.status(409).json({ error: 'This unit is still in use and cannot be removed' });
    }
    next(err);
  }
});

export default router;
