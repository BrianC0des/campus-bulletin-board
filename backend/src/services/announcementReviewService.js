// Review decisions whose writes must succeed or fail together.
import crypto from 'crypto';
import { pool } from '../config/db.js';

async function inTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Faculty adviser email decision: token use, status change and audit entry are one transaction.
 * The announcement row is locked first, so the approve and reject links cannot both win.
 * Returns { valid: true, record } or { valid: false, error }.
 */
export async function applyAdviserDecision(rawToken, ipAddress) {
  if (!rawToken || typeof rawToken !== 'string') {
    return { valid: false, error: 'Token is missing or invalid' };
  }
  const tokenHash = crypto.createHash('sha256').update(rawToken.trim()).digest('hex');

  return inTransaction(async (client) => {
    const found = await client.query(
      'SELECT announcement_id FROM action_tokens WHERE token_hash = $1',
      [tokenHash]
    );
    if (found.rows.length === 0) return { valid: false, error: 'Action token not found or invalid' };
    const announcementId = found.rows[0].announcement_id;

    const locked = await client.query(
      'SELECT title, display_status, publish_status, deleted_at FROM announcements WHERE id = $1 FOR UPDATE',
      [announcementId]
    );
    const announcement = locked.rows[0];

    // Re-read under the lock: a concurrent decision may have just used it
    const token = (await client.query(
      'SELECT action, adviser_email, adviser_id, expires_at, used_at FROM action_tokens WHERE token_hash = $1',
      [tokenHash]
    )).rows[0];
    if (!token) return { valid: false, error: 'Action token not found or invalid' };
    if (token.used_at) return { valid: false, error: 'This action token has already been used' };
    if (new Date() > new Date(token.expires_at)) return { valid: false, error: 'This action token has expired' };

    if (!announcement || announcement.deleted_at
        || announcement.publish_status !== 'published' || announcement.display_status !== 'pending') {
      return { valid: false, error: 'This announcement is no longer awaiting endorsement' };
    }

    let adviserId = token.adviser_id;
    if (!adviserId) {
      const user = await client.query('SELECT id FROM users WHERE email = $1', [token.adviser_email]);
      adviserId = user.rows[0]?.id || null;
    }

    const approve = token.action === 'approve';
    if (approve) {
      await client.query(
        `UPDATE announcements
         SET display_status = 'approved', endorsed_by = $1, endorsed_at = CURRENT_TIMESTAMP,
             rejection_reason = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [adviserId, announcementId]
      );
    } else {
      await client.query(
        `UPDATE announcements
         SET display_status = 'rejected',
             rejection_reason = 'Notice rejected by faculty adviser via email endorsement',
             endorsed_by = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [adviserId, announcementId]
      );
    }

    // One decision closes every outstanding link for this announcement
    await client.query(
      'UPDATE action_tokens SET used_at = CURRENT_TIMESTAMP WHERE announcement_id = $1 AND used_at IS NULL',
      [announcementId]
    );

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip_address)
       VALUES ($1, $2, 'announcement', $3, $4, $5)`,
      [
        adviserId,
        approve ? 'announcement_approved_by_email' : 'announcement_rejected_by_email',
        announcementId,
        JSON.stringify({ adviser_email: token.adviser_email }),
        ipAddress,
      ]
    );

    return {
      valid: true,
      record: {
        action: token.action,
        announcement_id: announcementId,
        adviser_email: token.adviser_email,
        announcement_title: announcement.title,
      },
    };
  });
}

/**
 * Cross-unit publish request review: status, display assignments and audit entry are one transaction.
 * Returns { request } or { status, error }.
 */
export async function applyPublishRequestDecision({ requestId, decision, reviewerId, note, ipAddress }) {
  const approve = decision === 'approved';

  return inTransaction(async (client) => {
    const found = await client.query(
      `SELECT pr.id, pr.announcement_id, pr.target_scope, pr.status, a.display_status, a.publish_status
       FROM announcement_scope_requests pr
       JOIN announcements a ON a.id = pr.announcement_id AND a.deleted_at IS NULL
       WHERE pr.id = $1
       FOR UPDATE`,
      [requestId]
    );
    const request = found.rows[0];
    if (!request) return { status: 404, error: 'Publish request not found' };
    if (request.status !== 'pending') return { status: 409, error: `Request was already ${request.status}` };
    if (approve && (request.publish_status !== 'published' || request.display_status !== 'approved')) {
      return { status: 409, error: 'The announcement is no longer approved for broadcast' };
    }

    const updated = await client.query(
      `UPDATE announcement_scope_requests
       SET status = $1, reviewed_by = $2, reviewed_at = CURRENT_TIMESTAMP, review_note = $3
       WHERE id = $4
       RETURNING id, announcement_id, target_scope, status, review_note, reviewed_at`,
      [decision, reviewerId, note, request.id]
    );

    if (approve) {
      const targetValues = request.target_scope === 'ALL' ? ['CAMPUS-WIDE', 'ALL'] : [request.target_scope];
      await client.query(
        `INSERT INTO announcement_displays (announcement_id, display_id, assigned_by)
         SELECT $1, d.id, $3 FROM displays d
         WHERE d.is_paired = TRUE AND UPPER(COALESCE(d.department, 'Campus-Wide')) = ANY($2::text[])
         ON CONFLICT DO NOTHING`,
        [request.announcement_id, targetValues, reviewerId]
      );
    }

    await client.query(
      `INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip_address)
       VALUES ($1, $2, 'announcement', $3, $4, $5)`,
      [
        reviewerId,
        approve ? 'publish_request_approved' : 'publish_request_rejected',
        request.announcement_id,
        JSON.stringify({ target_scope: request.target_scope }),
        ipAddress,
      ]
    );

    return { request: updated.rows[0] };
  });
}
