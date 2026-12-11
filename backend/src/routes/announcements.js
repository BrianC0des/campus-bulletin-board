import express from 'express';
import { query } from '../config/db.js';
import {
  requireAuth,
  requireCanSubmit,
  requireCanPublish,
  requireCanManageFacebook,
  requireAdmin
} from '../middleware/auth.js';
import { allowedScopes, canAccessScope, normalizeScope, scopeSqlValues, allowedColleges, canAccessCollege, normalizeCollege } from '../utils/scope.js';
import { upload } from '../middleware/upload.js';
import { saveAnnouncementWithDisplays, updateAnnouncementWithDisplays } from '../services/dbService.js';
import {
  buildDefaultFbMessage,
  publishToFacebookPage,
  getFacebookStatus,
  verifyAndSaveFacebookConfig,
  disconnectFacebookConfig,
} from '../services/facebookService.js';
import { createActionToken, validateActionToken } from '../services/tokenService.js';
import { applyAdviserDecision, applyPublishRequestDecision } from '../services/announcementReviewService.js';
import { escapeHtml, safeImageUrl, safeImageUrls, normalizeDateTime, formatVideoDuration } from '../utils/announcementText.js';
import { sendAdviserActionEmail, devMailbox, clearDevMailbox } from '../services/emailService.js';

function renderActionStatusHtml({ success, title, message }) {
  const accentColor = success ? '#16a34a' : '#dc2626';
  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(title)} • Paskil</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background: #f4f1e8; margin: 0; padding: 24px; color: #101827; }
    .card { max-width: 500px; margin: 60px auto; background: #ffffff; border-radius: 14px; border: 1px solid #d4d1c7; padding: 32px 28px; box-shadow: 0 12px 40px rgba(0,0,0,0.08); text-align: center; }
    .badge { display: inline-block; width: 48px; height: 48px; border-radius: 50%; background: ${accentColor}; color: #ffffff; line-height: 48px; font-size: 24px; margin-bottom: 16px; }
    .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #64748b; margin-bottom: 6px; }
    h2 { margin: 0 0 12px; font-size: 20px; color: #0f172a; }
    p { font-size: 13px; line-height: 1.5; color: #64748b; margin: 0 0 24px; }
    .btn { display: inline-block; padding: 10px 24px; background: #101827; color: #ffffff; text-decoration: none; border-radius: 6px; font-size: 12px; font-weight: 700; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${success ? '✓' : '✕'}</div>
    <div class="eyebrow">PASKIL • DIGITAL SIGNAGE NETWORK</div>
    <h2>${escapeHtml(title)}</h2>
    <p>${escapeHtml(message)}</p>
    <p style="margin:0">You can close this tab now. No PASKIL account is needed.</p>
  </div>
</body>
</html>
  `.trim();
}

const router = express.Router();

// Accept multiple files under 'images' (up to 10), a single legacy 'image' file and one 'video'
const uploadImages = upload.fields([
  { name: 'images', maxCount: 10 },
  { name: 'image', maxCount: 1 },
  { name: 'video', maxCount: 1 },
]);

const MAX_IMAGES = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DISPLAY_IDS = 200;
const VALID_COLLEGES = [
  'ALL', 'CAMPUS-WIDE', 'CCS', 'COE', 'CN', 'CLA', 'CTE', 'CBA',
  'CA', 'CFES', 'CHE', 'CJ', 'CCJE', 'CM', 'CPADS', 'CS', 'CSPEAR', 'CSWCD', 'COL',
  'OSA', 'REGISTRAR', 'LIBRARY',
];
const TEMPLATE_IDS = [
  'general_split',
  'image_only',
  'event_spotlight',
  'emergency_banner',
  'deadline_callout',
  'achievement_spotlight',
  'weekly_digest',
  'video',
];
const MAX_VIDEO_SECONDS = 600;
const PUBLISH_STATUSES = ['draft', 'published'];
const PRIORITIES = ['normal', 'priority', 'emergency'];
const MAX_TEMPLATE_DATA_BYTES = 20000;

// Uploaded file URLs: prefer the URLs set by the upload middleware (R2 or local),
// falling back to the legacy /uploads/<filename> mapping
function uploadedUrls(req) {
  if (Array.isArray(req.files?.uploadedUrls)) return req.files.uploadedUrls;
  const files = [...(req.files?.images || []), ...(req.files?.image || [])];
  return files.map((f) => f.url || `/uploads/${f.filename}`);
}

// URL of a video uploaded with this request (set by the upload middleware), or null
function uploadedVideoUrl(req) {
  return req.files?.uploadedVideoUrl || null;
}

// Video length reported by the browser (seconds). Returns undefined when absent, null when invalid.
function parseVideoDuration(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(n, MAX_VIDEO_SECONDS);
}

// image_urls may arrive as a JSON string, an array, or be absent (undefined)
function parseJsonArray(value) {
  if (value === undefined || value === null || value === '') return undefined;
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function parseImageUrls(value) {
  const list = parseJsonArray(value);
  return list ? list.filter((u) => typeof u === 'string') : undefined;
}

function parseCollege(value) {
  if (value === undefined) return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return 'ALL';
  const upper = trimmed.toUpperCase();
  if (upper === 'ALL' || upper === 'CAMPUS-WIDE') return 'ALL';
  if (VALID_COLLEGES.includes(upper)) return upper;
  if (/^[A-Za-z0-9 &.,/_-]{1,60}$/.test(trimmed)) return trimmed;
  return null;
}

// --- College scoping -------------------------------------------------------

// Lead admins see & manage everything; College Admins are strictly scoped to their assigned college(s)
// without overlapping Campus-Wide ('ALL') or other colleges' announcements. The shared helpers live in
// utils/scope.js; 'ALL' / 'Campus-Wide' is only in scope when allowed_colleges explicitly contains it.

// Everyone with admin access may read campus-wide announcements; otherwise the college must be in scope.
function canReadAnnouncement(user, targetCollege) {
  const allowed = allowedColleges(user);
  const target = normalizeCollege(targetCollege);
  return !allowed || target === 'ALL' || allowed.includes(target);
}

// Multi-tenant visibility (Fix 17.8 / 17.9). Appends bind values to `params` and returns a SQL predicate over
// the `a` alias of v_announcements. A user sees:
//   a) their own announcements and those of their student organization (any status, drafts included),
//   b) live (status 'active') announcements for their own unit or Campus-Wide,
//   c) with can_publish: non-draft announcements in their own unit (pending ones awaiting moderation) plus
//      non-draft announcements with a cross-unit publish request addressed to their unit.
// Drafts and other organizations' pending/rejected notices are never exposed to anyone else.
function announcementVisibilitySql(user, params) {
  const bind = (value, type) => {
    params.push(value);
    return `$${params.length}::${type}`;
  };
  const notDraft = "a.publish_status <> 'draft'";
  const scopeExpr = "UPPER(COALESCE(a.target_scope, 'ALL'))";
  const uid = bind(user.id, 'uuid');
  const ownership = user.organization_id
    ? `(a.author_id = ${uid} OR a.organization_id = ${bind(user.organization_id, 'uuid')})`
    : `a.author_id = ${uid}`;

  // Campus-wide moderators oversee every unit
  if (user.can_publish && user.scope_code === 'ALL') {
    return `(${ownership} OR ${notDraft})`;
  }

  const scope = bind(normalizeScope(user.scope_code), 'text');
  const clauses = [
    ownership,
    `(${scopeExpr} IN (${scope}, 'ALL') AND a.publish_status = 'published' AND a.display_status = 'approved')`
  ];
  if (user.can_publish) {
    clauses.push(`(${scopeExpr} = ${scope} AND ${notDraft})`);
    clauses.push(
      `(${notDraft} AND EXISTS (SELECT 1 FROM announcement_scope_requests pr WHERE pr.announcement_id = a.id AND pr.target_scope = ${scope}))`
    );
  }
  return `(${clauses.join(' OR ')})`;
}

// --- Field validation ------------------------------------------------------

const isBlank = (v) => v === undefined || v === null || v === '' || v === 'null';
const isTrue = (v) => v === true || v === 'true' || v === '1' || v === 1;

// Recursively copy a plain JSON value, dropping anything that is not string/number/boolean/null/array/object
function sanitizeJson(value, depth = 0) {
  if (depth > 6) return null;
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.slice(0, 2000);
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeJson(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, v] of Object.entries(value).slice(0, 50)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      out[key.slice(0, 100)] = sanitizeJson(v, depth + 1);
    }
    return out;
  }
  return null;
}

function parseTime(value) {
  if (isBlank(value)) return { value: null };
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(String(value).trim());
  if (!match) return { error: true };
  return { value: `${match[1].padStart(2, '0')}:${match[2]}:${match[3] || '00'}` };
}

// Validate the template / scheduling fields. Absent fields stay `undefined` (= unchanged on update).
function parseAnnouncementFields(src) {
  const data = {};

  if (src.category !== undefined) {
    const category = String(src.category).trim().toLowerCase() || 'general';
    if (!/^[a-z0-9_-]{1,30}$/.test(category)) return { error: 'Invalid category' };
    data.category = category;
  }

  if (src.template_id !== undefined) {
    const templateId = String(src.template_id).trim() || 'general_split';
    if (!TEMPLATE_IDS.includes(templateId)) return { error: 'Invalid template_id' };
    data.template_id = templateId;
  }

  if (src.template_data !== undefined) {
    let raw = src.template_data;
    if (typeof raw === 'string') {
      if (raw.length > MAX_TEMPLATE_DATA_BYTES) return { error: 'template_data is too large' };
      try {
        raw = raw.trim() === '' ? {} : JSON.parse(raw);
      } catch {
        return { error: 'template_data must be valid JSON' };
      }
    }
    if (raw === null) raw = {};
    if (typeof raw !== 'object' || Array.isArray(raw)) return { error: 'template_data must be a JSON object' };
    const clean = sanitizeJson(raw);
    if (JSON.stringify(clean).length > MAX_TEMPLATE_DATA_BYTES) return { error: 'template_data is too large' };
    data.template_data = clean;
  }

  if (src.publish_status !== undefined) {
    if (!PUBLISH_STATUSES.includes(src.publish_status)) {
      return { error: "publish_status must be 'draft' or 'published'" };
    }
    data.publish_status = src.publish_status;
  }

  if (src.priority !== undefined) {
    const priority = String(src.priority).trim().toLowerCase() || 'normal';
    if (!PRIORITIES.includes(priority)) return { error: "priority must be 'normal', 'priority' or 'emergency'" };
    data.priority = priority;
  }

  if (src.starts_at !== undefined && !isBlank(src.starts_at)) {
    data.starts_at = normalizeDateTime(src.starts_at);
    if (!data.starts_at) return { error: 'Invalid starts_at' };
  }

  // Indefinite announcements have no end date
  if (isTrue(src.indefinite) || src.ends_at === null || src.ends_at === 'null') {
    data.ends_at = null;
  } else if (src.ends_at !== undefined && src.ends_at !== '') {
    data.ends_at = normalizeDateTime(src.ends_at);
    if (!data.ends_at) return { error: 'Invalid ends_at' };
  }

  for (const key of ['daily_start_time', 'daily_end_time']) {
    if (src[key] !== undefined) {
      const parsed = parseTime(src[key]);
      if (parsed.error) return { error: `${key} must be HH:MM` };
      data[key] = parsed.value;
    }
  }

  if (src.recurrence_days !== undefined) {
    if (isBlank(src.recurrence_days)) {
      data.recurrence_days = null;
    } else {
      const list = parseJsonArray(src.recurrence_days);
      if (!list) return { error: 'recurrence_days must be an array of 0..6' };
      const days = [...new Set(list.map(Number))];
      if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
        return { error: 'recurrence_days must only contain integers 0..6' };
      }
      data.recurrence_days = days.length > 0 ? days.sort((a, b) => a - b) : null;
    }
  }

  if (src.playback_duration !== undefined) {
    if (isBlank(src.playback_duration)) {
      data.playback_duration = null;
    } else {
      const seconds = Number(src.playback_duration);
      if (!Number.isInteger(seconds) || seconds < 3 || seconds > 300) {
        return { error: 'playback_duration must be an integer between 3 and 300 seconds' };
      }
      data.playback_duration = seconds;
    }
  }

  if (src.auto_match_displays !== undefined) {
    data.auto_match_displays = isTrue(src.auto_match_displays);
  }

  const start = data.starts_at;
  if (start && data.ends_at && Date.parse(data.ends_at) <= Date.parse(start)) {
    return { error: 'ends_at must be after starts_at' };
  }

  return { data };
}

// Parse display_ids. Returns { ids } (undefined = field absent/blank, leave links untouched) or { error }.
// Malformed input is rejected rather than treated as an empty list, which would wipe existing assignments.
function parseDisplayIds(value) {
  if (value === undefined || value === null || value === '') return { ids: undefined };
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return { error: 'display_ids must be a valid JSON array of display UUIDs' };
    }
  }
  if (!Array.isArray(parsed)) return { error: 'display_ids must be an array of display UUIDs' };
  if (parsed.length > MAX_DISPLAY_IDS) return { error: `display_ids may contain at most ${MAX_DISPLAY_IDS} entries` };
  if (!parsed.every((id) => typeof id === 'string' && UUID_RE.test(id))) {
    return { error: 'display_ids must only contain valid display UUIDs' };
  }
  return { ids: [...new Set(parsed.map((id) => id.toLowerCase()))] };
}

// Non-lead admins may only assign announcements to displays inside their assigned college scope.
// displayIds must already be validated by parseDisplayIds.
async function filterDisplayIdsForUser(user, displayIds) {
  const allowed = scopeSqlValues(user);
  if (!allowed || !Array.isArray(displayIds) || displayIds.length === 0) return displayIds;
  const result = await query(
    `SELECT id FROM displays
     WHERE id = ANY($1::uuid[]) AND UPPER(COALESCE(department, 'Campus-Wide')) = ANY($2)`,
    [displayIds, allowed]
  );
  return result.rows.map((r) => r.id);
}

// Final display set for an update. A scoped admin only controls links inside their own scope, so links to
// out-of-scope displays already on the announcement are carried over untouched; lead admins replace everything.
async function resolveDisplayLinksForUpdate(user, announcementId, requestedIds) {
  if (requestedIds === undefined) return undefined;
  const inScope = await filterDisplayIdsForUser(user, requestedIds);
  if (!allowedColleges(user)) return inScope;

  const existing = await query(
    `SELECT ad.display_id AS id, COALESCE(d.department, 'Campus-Wide') AS department
     FROM announcement_displays ad
     JOIN displays d ON d.id = ad.display_id
     WHERE ad.announcement_id = $1`,
    [announcementId]
  );
  const preserved = existing.rows.filter((r) => !canAccessCollege(user, r.department)).map((r) => r.id);
  return [...new Set([...preserved, ...inScope])];
}

// --- Facebook Page scope --------------------------------------------------

// Facebook Page credentials live in college_facebook_pages, one row per college; 'ALL' is the Campus-Wide
// official Page, configurable only by lead admins. Returns { college } or { status, error }.
function resolveFacebookScope(user, requested) {
  // Lead admin = user-management capability at Campus-Wide scope (3NF capability check, no legacy role string)
  const isLead = Boolean(user?.can_manage_users) && user?.scope_code === 'ALL';
  const raw = String(requested ?? '').trim();

  let college;
  if (!raw) {
    // No explicit target: lead admins default to Campus-Wide, college admins to their first assigned college
    college = isLead ? 'ALL' : (allowedColleges(user) || []).find((c) => c !== 'ALL');
    if (!college) {
      return { status: 403, error: 'No unit is assigned to your account' };
    }
  } else {
    const parsed = parseCollege(raw);
    if (!parsed) {
      return { status: 400, error: 'Invalid unit' };
    }
    college = normalizeCollege(parsed);
  }

  if (isLead) {
    if (college !== 'ALL') {
      return { status: 403, error: 'Campus Admins only manage the Campus-Wide Facebook Page' };
    }
    return { college: 'ALL' };
  }

  if (college === 'ALL') {
    return { status: 403, error: 'Only Campus Admins can manage the Campus-Wide Facebook Page' };
  }
  if (!canAccessCollege(user, college)) {
    return { status: 403, error: 'You do not have access to this unit' };
  }
  return { college };
}

// GET /api/announcements/facebook/status?college=... - Check whether the college's Facebook Page is connected
router.get('/facebook/status', requireAuth, requireCanManageFacebook, async (req, res, next) => {
  try {
    const scope = resolveFacebookScope(req.user, req.query.college);
    if (scope.error) return res.status(scope.status).json({ error: scope.error });
    res.json(await getFacebookStatus(scope.college));
  } catch (err) {
    next(err);
  }
});

// POST /api/announcements/facebook/config - Verify and save a college's FB Page ID & Access Token
router.post('/facebook/config', requireAuth, requireCanManageFacebook, async (req, res, next) => {
  try {
    const { page_id, access_token, college } = req.body || {};
    const scope = resolveFacebookScope(req.user, college);
    if (scope.error) return res.status(scope.status).json({ error: scope.error });
    const saved = await verifyAndSaveFacebookConfig({
      collegeCode: scope.college,
      pageId: page_id,
      accessToken: access_token,
      updatedBy: req.user.id,
    });
    res.json({ success: true, ...saved });
  } catch (err) {
    res.status(400).json({ error: err.message || 'Could not verify Facebook Page credentials' });
  }
});

async function findAnnouncement(id) {
  const result = await query(
    `SELECT id, title, author_id, organization_id, display_status, publish_status,
            target_scope, target_college, image_url, image_urls, starts_at, ends_at,
            template_id, video_url
     FROM announcements WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );
  return result.rows[0];
}

async function dispatchAdviserActionLinks({ announcement, organizationId, author, baseUrl }) {
  if (!organizationId || announcement?.display_status !== 'pending' || announcement?.publish_status === 'draft') return;
  try {
    const orgRes = await query(
      'SELECT name, adviser_email, adviser_name, adviser_id FROM student_organizations WHERE id = $1',
      [organizationId]
    );
    const org = orgRes.rows[0];
    const effectiveAdviserEmail = process.env.DEMO_ADVISER_EMAIL || org?.adviser_email;
    if (!org || !effectiveAdviserEmail) return;

    const { rawToken: approveToken } = await createActionToken({
      announcementId: announcement.id,
      action: 'approve',
      adviserEmail: effectiveAdviserEmail,
      adviserId: org.adviser_id,
    });
    const { rawToken: rejectToken } = await createActionToken({
      announcementId: announcement.id,
      action: 'reject',
      adviserEmail: effectiveAdviserEmail,
      adviserId: org.adviser_id,
    });
    await sendAdviserActionEmail({
      announcement,
      organization: org,
      author,
      adviserEmail: effectiveAdviserEmail,
      approveToken,
      rejectToken,
      baseUrl,
    });
  } catch (emailErr) {
    console.error('Failed to dispatch faculty adviser email:', emailErr);
  }
}

// DELETE /api/announcements/facebook/config?college=... - Disconnect a college's Facebook Page (back to demo mode)
router.delete('/facebook/config', requireAuth, requireCanManageFacebook, async (req, res, next) => {
  try {
    const scope = resolveFacebookScope(req.user, req.query.college ?? req.body?.college);
    if (scope.error) return res.status(scope.status).json({ error: scope.error });
    res.json(await disconnectFacebookConfig(scope.college));
  } catch (err) {
    next(err);
  }
});

// GET /api/announcements - List announcements with 3NF status and assigned screens
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const params = [];
    const where = `WHERE ${announcementVisibilitySql(req.user, params)}`;

    const result = await query(
      `SELECT
         a.id, a.title, a.body, a.publish_status, a.display_status, a.fb_status, a.status,
         a.starts_at, a.ends_at, a.target_scope, a.target_college, a.category,
         a.template_id, a.template_data, a.daily_start_time, a.daily_end_time,
         a.recurrence_days, a.playback_duration, a.priority, a.fb_post_id, a.fb_post_url,
         a.auto_match_displays, a.image_url, a.image_urls, a.media_urls, a.video_url, a.video_duration,
         a.author_id, a.author_name, a.author_department, a.author_position,
         a.organization_id, a.organization_code, a.organization_name,
         a.adviser_id, a.adviser_name, a.adviser_email,
         a.endorsed_by, a.endorsed_at, a.takedown_by, a.takedown_at,
         a.takedown_reason, a.rejection_reason, a.created_at, a.updated_at,
         COALESCE(
           (SELECT json_agg(json_build_object('id', d.id, 'name', d.name))
            FROM announcement_displays ad
            JOIN displays d ON ad.display_id = d.id
            WHERE ad.announcement_id = a.id),
           '[]'
         ) AS assigned_displays
       FROM v_announcements a
       ${where}
       ORDER BY a.created_at DESC`,
      params
    );
    res.json({ announcements: result.rows });
  } catch (err) {
    next(err);
  }
});

// --- Cross-unit publish requests (Fix 17.10) ---------------------------------
// Authors are confined to their own unit. To air an approved notice on another unit's (or Campus-Wide) displays
// they file a request; moderators (can_publish) of the TARGET unit approve or reject it. Approval assigns the
// notice to that unit's paired displays.

const PUBLISH_REQUEST_SELECT = `
  SELECT pr.id, pr.announcement_id, pr.target_scope, pr.status, pr.review_note, pr.reviewed_at, pr.created_at,
         a.title AS announcement_title, a.target_scope AS home_scope, a.organization_name,
         ru.full_name AS requested_by_name, rv.full_name AS reviewed_by_name
  FROM announcement_scope_requests pr
  JOIN v_announcements a ON a.id = pr.announcement_id
  LEFT JOIN users ru ON ru.id = pr.requested_by
  LEFT JOIN users rv ON rv.id = pr.reviewed_by`;

// GET /api/announcements/publish-requests - { incoming: requests awaiting my unit, outgoing: requests I or my org filed }
router.get('/publish-requests', requireAuth, async (req, res, next) => {
  try {
    let incoming = [];
    if (req.user.can_publish) {
      const params = [];
      let scopeFilter = '';
      if (req.user.scope_code !== 'ALL') {
        params.push(normalizeScope(req.user.scope_code));
        scopeFilter = `WHERE pr.target_scope = $${params.length}::text`;
      }
      incoming = (await query(
        `${PUBLISH_REQUEST_SELECT} ${scopeFilter} ORDER BY (pr.status = 'pending') DESC, pr.created_at DESC LIMIT 100`,
        params
      )).rows;
    }

    const outParams = [req.user.id];
    let ownerFilter = 'pr.requested_by = $1::uuid';
    if (req.user.organization_id) {
      outParams.push(req.user.organization_id);
      ownerFilter += ` OR a.organization_id = $${outParams.length}::uuid`;
    }
    const outgoing = (await query(
      `${PUBLISH_REQUEST_SELECT} WHERE ${ownerFilter} ORDER BY pr.created_at DESC LIMIT 100`,
      outParams
    )).rows;

    res.json({ incoming, outgoing });
  } catch (err) {
    next(err);
  }
});

// POST /api/announcements/:id/publish-requests - Ask another unit to air one of my approved announcements
router.post('/:id/publish-requests', requireAuth, async (req, res, next) => {
  try {
    if (!req.user?.can_submit && !req.user?.can_publish) {
      return res.status(403).json({ error: 'Permission denied: Submit or publish capability required' });
    }
    if (!UUID_RE.test(req.params.id)) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    const existing = await findAnnouncement(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    const isAuthor = existing.author_id === req.user.id;
    const isOrgMember = Boolean(existing.organization_id) && existing.organization_id === req.user.organization_id;
    const isUnitModerator = req.user.can_publish && canAccessCollege(req.user, existing.target_college);
    if (!isAuthor && !isOrgMember && !isUnitModerator) {
      return res.status(403).json({ error: 'Permission denied: Cannot request publishing for this announcement' });
    }
    if (req.user.scope_code === 'ALL') {
      return res.status(400).json({ error: 'Campus-wide accounts can publish to any unit directly' });
    }
    if (existing.publish_status !== 'published' || existing.display_status !== 'approved') {
      return res.status(409).json({ error: 'Only approved, published announcements can be sent to another unit' });
    }
    if (existing.ends_at && new Date(existing.ends_at) <= new Date()) {
      return res.status(409).json({ error: 'Expired announcements cannot be sent to another unit' });
    }

    const parsedTarget = parseCollege(req.body?.target_scope ?? req.body?.target_college);
    if (!parsedTarget) {
      return res.status(400).json({ error: 'A valid target unit is required' });
    }
    const target = normalizeCollege(parsedTarget);
    if (target === normalizeCollege(existing.target_college)) {
      return res.status(400).json({ error: 'The announcement already targets that unit' });
    }
    const unit = await query('SELECT code FROM org_units WHERE code = $1', [target]);
    if (unit.rows.length === 0) {
      return res.status(400).json({ error: `Unknown unit '${target}'` });
    }

    // A declined request may be re-filed; pending or approved ones are final until reviewed
    const saved = await query(
      `INSERT INTO announcement_scope_requests (announcement_id, target_scope, requested_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (announcement_id, target_scope) DO UPDATE
         SET status = 'pending', requested_by = EXCLUDED.requested_by, review_note = NULL,
             reviewed_by = NULL, reviewed_at = NULL, created_at = CURRENT_TIMESTAMP
         WHERE announcement_scope_requests.status = 'declined'
       RETURNING id, announcement_id, target_scope, status, created_at`,
      [existing.id, target, req.user.id]
    );
    if (saved.rows.length === 0) {
      return res.status(409).json({ error: 'A request for this unit already exists' });
    }

    await query(
      `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip_address)
       VALUES ($1, 'publish_request_created', 'announcement', $2, $3, $4)`,
      [req.user.id, existing.id, JSON.stringify({ target_scope: target }), req.ip]
    );

    res.status(201).json({ success: true, request: saved.rows[0] });
  } catch (err) {
    next(err);
  }
});

// Shared approve/reject handler: only can_publish moderators of the target unit may review.
function reviewPublishRequest(decision) {
  return async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.requestId)) {
        return res.status(404).json({ error: 'Publish request not found' });
      }
      const found = await query(
        `SELECT pr.id, pr.announcement_id, pr.target_scope, pr.status,
                a.display_status, a.publish_status
         FROM announcement_scope_requests pr
         JOIN announcements a ON a.id = pr.announcement_id AND a.deleted_at IS NULL
         WHERE pr.id = $1`,
        [req.params.requestId]
      );
      const request = found.rows[0];
      if (!request) {
        return res.status(404).json({ error: 'Publish request not found' });
      }
      if (!canAccessScope(req.user, request.target_scope)) {
        return res.status(403).json({ error: 'Only moderators of the target unit can review this request' });
      }
      if (request.status !== 'pending') {
        return res.status(409).json({ error: `Request was already ${request.status}` });
      }

      const note = String(req.body?.reason || req.body?.review_note || '').trim().slice(0, 500) || null;
      const result = await applyPublishRequestDecision({
        requestId: request.id,
        decision,
        reviewerId: req.user.id,
        note,
        ipAddress: req.ip,
      });
      if (!result.request) {
        return res.status(result.status || 409).json({ error: result.error || 'Request could not be reviewed' });
      }

      res.json({ success: true, request: result.request });
    } catch (err) {
      next(err);
    }
  };
}

router.patch('/publish-requests/:requestId/approve', requireAuth, requireCanPublish, reviewPublishRequest('approved'));
router.patch('/publish-requests/:requestId/reject', requireAuth, requireCanPublish, reviewPublishRequest('declined'));

// GET /api/announcements/action - Bot-safe faculty adviser token endorsement preview
router.get('/action', async (req, res, next) => {
  try {
    const { token } = req.query;
    if (!token) {
      return res.status(400).send(renderActionStatusHtml({
        success: false,
        title: 'Action Token Missing',
        message: 'No action token was provided in the link. Please use the complete link from your faculty endorsement email.',
      }));
    }

    const check = await validateActionToken(token);
    if (check.valid && check.record.display_status !== 'pending') {
      check.valid = false;
      check.error = 'This announcement is no longer awaiting endorsement';
    }
    if (!check.valid) {
      if (req.headers.accept?.includes('application/json') || req.query.format === 'json') {
        return res.status(400).json({ error: check.error });
      }
      return res.status(400).send(renderActionStatusHtml({
        success: false,
        title: 'Action Token Invalid',
        message: check.error || 'The link is invalid or has expired.',
      }));
    }

    const { record } = check;
    const isApprove = record.action === 'approve';
    const previewImages = safeImageUrls(record.image_urls, record.image_url)
      .map((url, index) => `<img src="${escapeHtml(url)}" alt="Announcement image ${index + 1}" style="max-width: 100%; height: auto; border-radius: 6px; border: 1px solid #cbd5e1; display: block; margin-top: 8px;" />`)
      .join('');

    if (req.headers.accept?.includes('application/json') || req.query.format === 'json') {
      return res.json({ valid: true, action: record.action, record });
    }

    // Render bot-safe confirmation screen
    res.send(`
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${isApprove ? 'Confirm Approval' : 'Confirm Rejection'} • Paskil</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background: #f4f1e8; margin: 0; padding: 24px; color: #101827; }
    .card { max-width: 540px; margin: 40px auto; background: #ffffff; border-radius: 14px; border: 1px solid #d4d1c7; padding: 28px; box-shadow: 0 12px 40px rgba(0,0,0,0.08); }
    .eyebrow { font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #64748b; margin-bottom: 6px; }
    h2 { margin: 0 0 12px; font-size: 22px; color: #0f172a; }
    .notice-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; margin: 18px 0; }
    .btn { display: inline-block; width: 100%; padding: 14px; border: none; border-radius: 8px; font-size: 14px; font-weight: 700; cursor: pointer; text-align: center; box-sizing: border-box; }
    .btn-approve { background: #16a34a; color: #ffffff; }
    .btn-reject { background: #dc2626; color: #ffffff; }
    .note { font-size: 12px; color: #64748b; margin-top: 14px; text-align: center; }
  </style>
</head>
<body>
  <div class="card">
    <div class="eyebrow">FACULTY ADVISER ENDORSEMENT</div>
    <h2>${isApprove ? 'Approve Notice & Broadcast Live' : 'Reject Notice'}</h2>
    <p style="font-size: 13px; color: #64748b; margin: 0 0 16px;">
      You are reviewing this student announcement as the designated Faculty Adviser for <strong>${escapeHtml(record.organization_name || 'Student Organization')}</strong>.
    </p>

    <div class="notice-box">
      <div style="font-size: 15px; font-weight: 700; color: #0f172a; margin-bottom: 6px;">${escapeHtml(record.announcement_title)}</div>
      <div style="font-size: 12px; color: #64748b; margin-bottom: 8px;">Submitted by: ${escapeHtml(record.author_name)} • Scope: ${escapeHtml(record.target_scope || 'Campus-Wide')}</div>
      ${record.announcement_body ? `<p style="font-size: 13px; color: #334155; margin: 0 0 8px; line-height: 1.4;">${escapeHtml(record.announcement_body)}</p>` : ''}
      ${safeImageUrl(record.video_url) ? `<video src="${escapeHtml(safeImageUrl(record.video_url))}" controls playsinline preload="metadata" style="width: 100%; max-height: 360px; background: #101827; border-radius: 6px; display: block; margin-top: 8px;"></video>
      <div style="font-size: 11px; color: #64748b; margin-top: 4px;">Video${formatVideoDuration(record.video_duration) ? ` • ${formatVideoDuration(record.video_duration)}` : ''} • plays muted on campus screens</div>` : ''}
      ${safeImageUrl(record.video_url) ? '' : previewImages}
    </div>

    <form method="POST" action="/api/announcements/action">
      <input type="hidden" name="token" value="${escapeHtml(token)}">
      <button type="submit" class="btn ${isApprove ? 'btn-approve' : 'btn-reject'}">
        ${isApprove ? 'Confirm & Broadcast to Screens' : 'Confirm Rejection'}
      </button>
    </form>
    <div class="note">This single-use action cannot be undone once confirmed.</div>
  </div>
</body>
</html>
    `);
  } catch (err) {
    next(err);
  }
});

// POST /api/announcements/action - Consume token and execute state transition
router.post('/action', async (req, res, next) => {
  try {
    const rawToken = req.body?.token || req.query?.token;
    if (!rawToken) {
      return res.status(400).json({ error: 'Action token is required' });
    }

    const check = await applyAdviserDecision(rawToken, req.ip);
    if (!check.valid) {
      if (req.headers.accept?.includes('application/json') || req.body?.format === 'json') {
        return res.status(400).json({ error: check.error });
      }
      return res.status(400).send(renderActionStatusHtml({
        success: false,
        title: 'Action Failed',
        message: check.error,
      }));
    }

    const { record } = check;
    const isApprove = record.action === 'approve';

    if (req.headers.accept?.includes('application/json') || req.body?.format === 'json') {
      return res.json({
        success: true,
        action: record.action,
        announcement_id: record.announcement_id,
        adviser_email: record.adviser_email,
        message: isApprove
          ? 'Announcement has been endorsed and approved for screen broadcast.'
          : 'Announcement has been rejected.',
      });
    }

    res.send(renderActionStatusHtml({
      success: true,
      title: isApprove ? 'Notice Approved & Broadcast Live' : 'Notice Rejected',
      message: isApprove
        ? `"${record.announcement_title}" has been endorsed by ${record.adviser_email} and scheduled for display.`
        : `"${record.announcement_title}" has been rejected.`,
    }));
  } catch (err) {
    next(err);
  }
});

// GET /api/announcements/:id - Get single announcement
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    // Same visibility rules as the list; hidden announcements look identical to missing ones
    const params = [req.params.id];
    const visible = announcementVisibilitySql(req.user, params);
    const result = await query(`SELECT a.* FROM v_announcements a WHERE a.id = $1::uuid AND ${visible}`, params);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    res.json({ announcement: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/announcements - Create new announcement with capability checking and scope targeting
router.post('/', requireAuth, requireCanSubmit, uploadImages, async (req, res, next) => {
  try {
    const { title, body, organization_id } = req.body;
    const uploaded = uploadedUrls(req);
    const imageUrls = (uploaded.length > 0 ? uploaded : (parseImageUrls(req.body.image_urls) || [])).slice(0, MAX_IMAGES);
    const imageUrl = imageUrls[0] || req.body.image_url || null;
    // Only the Video template carries a video
    const videoUrl = String(req.body.template_id || '').trim() === 'video' ? uploadedVideoUrl(req) : null;
    const videoDuration = videoUrl ? (parseVideoDuration(req.body.video_duration) ?? null) : null;

    // Scope check: Scope Coordinators and Students default to their scope; Lead Admins can specify any scope
    let targetScope = req.body.target_scope || req.body.target_college;
    if (req.user.scope_code !== 'ALL') {
      targetScope = req.user.scope_code;
    } else {
      targetScope = normalizeScope(targetScope || 'ALL');
    }

    const parsed = parseAnnouncementFields(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    const fields = parsed.data;

    // Invariant: Submitters without can_publish cannot elevate notice priority
    if (!req.user.can_publish) {
      fields.priority = 'normal';
    }

    if (fields.template_id === 'video' && !videoUrl) {
      return res.status(400).json({ error: 'Upload a video (MP4 or WebM) for a video announcement.' });
    }
    const resolvedTitle = (title && title.trim()) || (videoUrl ? 'Video Announcement' : imageUrl ? 'Graphic Poster' : '');
    if (!resolvedTitle && !body && !imageUrl && !videoUrl) {
      return res.status(400).json({ error: 'Please provide a title, content, or upload an image or video.' });
    }

    const parsedDisplayIds = parseDisplayIds(req.body.display_ids);
    if (parsedDisplayIds.error) {
      return res.status(400).json({ error: parsedDisplayIds.error });
    }
    const displayIds = await filterDisplayIdsForUser(req.user, parsedDisplayIds.ids || []);

    const startsAt = fields.starts_at || new Date().toISOString();
    const endsAt = fields.ends_at === undefined
      ? new Date(Math.max(Date.parse(startsAt), Date.now()) + 7 * 86400000).toISOString()
      : fields.ends_at;
    if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      return res.status(400).json({ error: 'ends_at must be after starts_at' });
    }

    // Dual-track moderation:
    // If author has can_publish = true, display_status is 'approved' (unless drafted).
    // If author lacks can_publish (student officer), display_status is 'pending' review!
    const isDraft = fields.publish_status === 'draft' || req.body.is_draft === 'true' || req.body.is_draft === true;
    const initialDisplayStatus = isDraft
      ? 'pending'
      : (req.user.can_publish ? 'approved' : 'pending');

    let resolvedOrgId = null;
    const candidateOrgId = organization_id || req.user?.organization_id;
    if (candidateOrgId) {
      const orgCheck = await query('SELECT id, scope_code FROM student_organizations WHERE id = $1', [candidateOrgId]);
      if (orgCheck.rows.length === 0) {
        return res.status(400).json({ error: 'Invalid organization_id' });
      }
      if (req.user.scope_code !== 'ALL' && orgCheck.rows[0].scope_code !== req.user.scope_code) {
        return res.status(403).json({ error: 'Cannot post on behalf of an organization outside your scope' });
      }
      resolvedOrgId = orgCheck.rows[0].id;
    }

    const announcement = await saveAnnouncementWithDisplays(
      {
        ...fields,
        title: resolvedTitle || 'Campus Notice',
        body: body ? body.trim() : null,
        starts_at: startsAt,
        ends_at: endsAt,
        image_url: imageUrl,
        image_urls: imageUrls,
        video_url: videoUrl,
        video_duration: videoDuration,
        target_scope: targetScope,
        target_college: targetScope,
        author_id: req.user.id,
        organization_id: resolvedOrgId,
        display_status: initialDisplayStatus,
        publish_status: isDraft ? 'draft' : 'published',
      },
      displayIds,
      req.user.id
    );

    // Drafts are not sent to advisers. Published student notices awaiting review get one-click links.
    if (!isDraft && resolvedOrgId && announcement.display_status === 'pending') {
      await dispatchAdviserActionLinks({
        announcement,
        organizationId: resolvedOrgId,
        author: req.user,
        baseUrl: `${req.protocol}://${req.get('host')}`,
      });
    }

    res.status(201).json({ success: true, announcement });
  } catch (err) {
    next(err);
  }
});

// PUT /api/announcements/:id - Update existing announcement
router.put('/:id', requireAuth, requireCanSubmit, uploadImages, async (req, res, next) => {
  try {
    const existing = await findAnnouncement(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }

    const isAuthor = existing.author_id === req.user.id;
    const canPublishInScope = req.user.can_publish && canAccessCollege(req.user, existing.target_college);

    if (!isAuthor && !canPublishInScope) {
      return res.status(403).json({ error: 'Permission denied: Cannot edit this announcement' });
    }

    // Invariant: Submitters cannot edit or resurrect taken-down announcements
    if (!req.user.can_publish && existing.display_status === 'taken_down') {
      return res.status(403).json({ error: 'Taken-down announcements cannot be edited by submitters.' });
    }

    const { title, body } = req.body;
    const uploaded = uploadedUrls(req);

    let imageUrls;
    const retained = parseImageUrls(req.body.retained_image_urls);
    if (req.body.retained_image_urls !== undefined && retained !== undefined) {
      const owned = new Set([...(existing.image_urls || []), existing.image_url].filter(Boolean));
      const kept = retained.filter((u) => owned.has(u));
      imageUrls = [...new Set([...kept, ...uploaded])].slice(0, MAX_IMAGES);
    } else if (uploaded.length > 0) {
      imageUrls = uploaded.slice(0, MAX_IMAGES);
    } else {
      imageUrls = parseImageUrls(req.body.image_urls);
    }
    const imageUrl = imageUrls !== undefined ? (imageUrls[0] || null) : req.body.image_url;

    // Video: a new upload replaces the old one; remove_video=true clears it; otherwise unchanged.
    const newVideoUrl = uploadedVideoUrl(req);
    const removeVideo = req.body.remove_video === 'true' || req.body.remove_video === true;
    let videoUrl;
    let videoDuration;
    if (newVideoUrl) {
      videoUrl = newVideoUrl;
      videoDuration = parseVideoDuration(req.body.video_duration) ?? null;
    } else if (removeVideo) {
      videoUrl = null;
      videoDuration = null;
    }

    const targetCollege = parseCollege(req.body.target_college || req.body.target_scope);
    if (targetCollege === null) {
      return res.status(400).json({ error: 'Invalid target unit' });
    }
    if (targetCollege !== undefined && !canAccessCollege(req.user, targetCollege)) {
      return res.status(403).json({ error: 'You can only post to your own unit or campus-wide' });
    }

    const parsed = parseAnnouncementFields(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }
    const fields = parsed.data;
    const effectiveTemplate = fields.template_id ?? existing.template_id;
    // Switching to another template drops the video so it is not emailed or posted by mistake
    if (effectiveTemplate !== 'video' && existing.video_url && videoUrl === undefined) {
      videoUrl = null;
      videoDuration = null;
    }
    const effectiveVideo = videoUrl !== undefined ? videoUrl : existing.video_url;
    if (effectiveTemplate === 'video' && !effectiveVideo) {
      return res.status(400).json({ error: 'Upload a video (MP4 or WebM) for a video announcement.' });
    }
    const effectiveStartsAt = fields.starts_at ?? existing.starts_at;
    const effectiveEndsAt = fields.ends_at !== undefined ? fields.ends_at : existing.ends_at;
    if (effectiveStartsAt && effectiveEndsAt && Date.parse(effectiveEndsAt) <= Date.parse(effectiveStartsAt)) {
      return res.status(400).json({ error: 'ends_at must be after starts_at' });
    }

    // Invariant: Submitters without can_publish cannot elevate notice priority
    if (!req.user.can_publish) {
      fields.priority = 'normal';
    }

    const resolvedTitle = title === undefined
      ? undefined
      : ((title && title.trim()) || (imageUrl ? 'Graphic Poster' : 'Campus Notice'));
    const resolvedBody = body === undefined ? undefined : (body ? body.trim() : null);

    const parsedDisplayIds = parseDisplayIds(req.body.display_ids);
    if (parsedDisplayIds.error) {
      return res.status(400).json({ error: parsedDisplayIds.error });
    }
    const displayIds = await resolveDisplayLinksForUpdate(req.user, req.params.id, parsedDisplayIds.ids);

    const isOwner = existing.author_id === req.user.id;
    const isNowPublishing = fields.publish_status === 'published';

    const updatePayload = {
      ...fields,
      title: resolvedTitle,
      body: resolvedBody,
      image_url: imageUrl,
      image_urls: imageUrls,
      video_url: videoUrl,
      video_duration: videoDuration,
      target_scope: targetCollege,
      target_college: targetCollege,
    };

    if (!req.user.can_publish) {
      // Invariant: If a submitter edits an approved or rejected post, it MUST return to pending review
      if (existing.display_status === 'approved' || existing.display_status === 'rejected') {
        updatePayload.display_status = 'pending';
        updatePayload.endorsed_by = null;
        updatePayload.endorsed_at = null;
        updatePayload.rejection_reason = null;
      }
    } else if (isOwner && isNowPublishing && existing.display_status === 'pending') {
      // Publisher explicitly publishing their own draft
      updatePayload.display_status = 'approved';
      updatePayload.endorsed_by = req.user.id;
      updatePayload.endorsed_at = new Date().toISOString();
    }

    const resultingDisplayStatus = updatePayload.display_status ?? existing.display_status;
    const resultingPublishStatus = updatePayload.publish_status ?? existing.publish_status;
    const shouldInvalidateActionLinks = Boolean(
      existing.organization_id &&
      (existing.display_status === 'pending' || resultingDisplayStatus === 'pending') &&
      (existing.publish_status === 'published' || resultingPublishStatus === 'published')
    );
    const shouldRefreshAdviserLinks = Boolean(
      existing.organization_id &&
      resultingDisplayStatus === 'pending' &&
      resultingPublishStatus === 'published'
    );

    const announcement = await updateAnnouncementWithDisplays(
      req.params.id,
      updatePayload,
      displayIds,
      req.user.id,
      { revokeActionTokens: shouldInvalidateActionLinks }
    );

    if (shouldRefreshAdviserLinks) {
      await dispatchAdviserActionLinks({
        announcement,
        organizationId: existing.organization_id,
        author: req.user,
        baseUrl: `${req.protocol}://${req.get('host')}`,
      });
    }

    res.json({ success: true, announcement });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/announcements/:id/approve - Approve announcement for display (requireCanPublish)
router.patch('/:id/approve', requireAuth, requireCanPublish, async (req, res, next) => {
  try {
    const existing = await findAnnouncement(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    if (!canAccessCollege(req.user, existing.target_college)) {
      return res.status(403).json({ error: 'Cannot approve announcement outside your scope' });
    }
    if (existing.publish_status === 'draft') {
      return res.status(409).json({ error: 'Drafts must be published before review' });
    }

    const updated = await updateAnnouncementWithDisplays(
      req.params.id,
      {
        display_status: 'approved',
        endorsed_by: req.user.id,
        endorsed_at: new Date().toISOString()
      },
      undefined,
      req.user.id,
      { revokeActionTokens: true }
    );

    res.json({ success: true, announcement: updated });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/announcements/:id/takedown - Emergency takedown / revoke from displays (requireCanPublish)
router.patch('/:id/takedown', requireAuth, requireCanPublish, async (req, res, next) => {
  try {
    const existing = await findAnnouncement(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    if (!canAccessCollege(req.user, existing.target_college)) {
      return res.status(403).json({ error: 'Cannot take down announcement outside your scope' });
    }

    const takedown_reason = String(req.body?.reason || req.body?.takedown_reason || 'Administrative takedown').trim().slice(0, 500);

    const updated = await updateAnnouncementWithDisplays(
      req.params.id,
      {
        display_status: 'taken_down',
        takedown_by: req.user.id,
        takedown_at: new Date().toISOString(),
        takedown_reason
      },
      undefined,
      req.user.id,
      { revokeActionTokens: true }
    );

    res.json({ success: true, announcement: updated });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/announcements/:id/reject - Reject pending announcement (requireCanPublish)
router.patch('/:id/reject', requireAuth, requireCanPublish, async (req, res, next) => {
  try {
    const existing = await findAnnouncement(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    if (!canAccessCollege(req.user, existing.target_college)) {
      return res.status(403).json({ error: 'Cannot reject announcement outside your scope' });
    }

    if (existing.publish_status === 'draft') {
      return res.status(409).json({ error: 'Drafts must be published before review' });
    }

    const rejection_reason = String(req.body?.reason || req.body?.rejection_reason || 'Rejected by administrator').trim().slice(0, 500);

    const updated = await updateAnnouncementWithDisplays(
      req.params.id,
      {
        display_status: 'rejected',
        rejection_reason
      },
      undefined,
      req.user.id,
      { revokeActionTokens: true }
    );

    res.json({ success: true, announcement: updated });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/announcements/:id/priority - Lightweight 1-click priority toggle
router.patch('/:id/priority', requireAuth, requireCanPublish, async (req, res, next) => {
  try {
    const existing = await findAnnouncement(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    if (!canAccessCollege(req.user, existing.target_college)) {
      return res.status(403).json({ error: 'You do not have access to this announcement' });
    }

    const priority = String(req.body?.priority ?? '').trim().toLowerCase();
    if (!PRIORITIES.includes(priority)) {
      return res.status(400).json({ error: "priority must be 'normal', 'priority' or 'emergency'" });
    }

    const announcement = await updateAnnouncementWithDisplays(
      req.params.id,
      { priority },
      undefined,
      req.user.id
    );

    res.json({ success: true, announcement });
  } catch (err) {
    next(err);
  }
});

// POST /api/announcements/:id/facebook - Confirm & publish announcement to its college's Facebook Page
router.post('/:id/facebook', requireAuth, requireCanManageFacebook, async (req, res, next) => {
  try {
    const result = await query('SELECT * FROM v_announcements WHERE id = $1', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    const ann = result.rows[0];
    const targetCollege = normalizeCollege(ann.target_college);
    if (req.user.scope_code === 'ALL') {
      if (targetCollege !== 'ALL') {
        return res.status(403).json({ error: 'Unit-scoped notices are bulletin-board only for Campus Admins' });
      }
    } else if (targetCollege === 'ALL' || !canAccessCollege(req.user, ann.target_college)) {
      return res.status(403).json({ error: 'You do not have access to publish this announcement to Facebook' });
    }
    if (ann.publish_status === 'draft' || ann.status === 'draft') {
      return res.status(400).json({ error: 'Draft announcements cannot be shared to Facebook. Publish the announcement first.' });
    }
    if (ann.display_status !== 'approved') {
      return res.status(400).json({ error: 'Only approved announcements can be shared to Facebook.' });
    }
    if (ann.status === 'expired') {
      return res.status(400).json({ error: 'Expired announcements cannot be shared to Facebook.' });
    }

    const customMessage = typeof req.body?.custom_message === 'string'
      ? req.body.custom_message.trim()
      : buildDefaultFbMessage(ann);
    const orientation = req.body?.orientation === 'portrait' ? 'portrait' : 'landscape';
    const imageUrls = Array.isArray(ann.image_urls) && ann.image_urls.length > 0
      ? ann.image_urls
      : ann.image_url
        ? [ann.image_url]
        : [];

    const published = await publishToFacebookPage({
      collegeCode: normalizeCollege(ann.target_college),
      message: customMessage,
      imageUrls,
      videoUrl: ann.template_id === 'video' ? ann.video_url : null,
      generatedImageBase64: req.body?.generated_image_base64 || null,
      orientation,
      published: req.body?.published !== false && req.body?.visibility !== 'draft',
      includeMedia: req.body?.include_media !== false,
    });

    // Demo mode (no Page connected for this college): never persist simulated sim_* IDs
    if (published.simulated) {
      return res.json({
        success: true,
        fb_post_id: null,
        fb_post_url: null,
        simulated: true,
        orientation: published.orientation,
        announcement: ann,
      });
    }

    const updated = await query(
      `UPDATE announcements
       SET fb_post_id = $1, fb_post_url = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND deleted_at IS NULL
       RETURNING *`,
      [published.fb_post_id, published.fb_post_url, req.params.id]
    );

    res.json({
      success: true,
      fb_post_id: published.fb_post_id,
      fb_post_url: published.fb_post_url,
      simulated: published.simulated,
      orientation: published.orientation,
      announcement: updated.rows[0] || ann,
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/announcements/:id - Soft-delete announcement
router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    const existing = await findAnnouncement(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Announcement not found' });
    }
    const isAuthor = existing.author_id === req.user.id;
    const canPublishInScope = req.user.can_publish && canAccessCollege(req.user, existing.target_college);

    if (!isAuthor && !canPublishInScope) {
      return res.status(403).json({ error: 'Permission denied: Cannot delete this announcement' });
    }
    await query('UPDATE announcements SET deleted_at = CURRENT_TIMESTAMP WHERE id = $1', [req.params.id]);
    res.json({ success: true, message: 'Announcement deleted' });
  } catch (err) {
    next(err);
  }
});

export default router;
