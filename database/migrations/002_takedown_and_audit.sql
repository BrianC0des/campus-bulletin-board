-- Migration 002: Takedown Status and Moderation Audit Columns
-- Idempotent and backward-compatible

BEGIN;

-- 1. Expand display_status check constraint to include 'taken_down'
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS chk_display_status;
ALTER TABLE announcements ADD CONSTRAINT chk_display_status 
  CHECK (display_status IN ('pending', 'approved', 'rejected', 'taken_down'));

-- 2. Expand fb_status check constraint to include 'failed' and 'taken_down'
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS chk_fb_status;
ALTER TABLE announcements ADD CONSTRAINT chk_fb_status 
  CHECK (fb_status IN ('none', 'pending', 'draft_sent', 'published', 'rejected', 'failed', 'taken_down'));

-- 3. Add audit columns for takedowns, rejections, and peer requests
ALTER TABLE announcements 
  ADD COLUMN IF NOT EXISTS takedown_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS takedown_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS takedown_reason TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- 4. Update v_announcements view to expose takedown and audit attributes
DROP VIEW IF EXISTS v_announcements CASCADE;

CREATE VIEW v_announcements AS
SELECT 
    a.id,
    a.title,
    a.body,
    a.publish_status,
    a.display_status,
    a.fb_status,
    CASE 
        WHEN a.display_status = 'taken_down' THEN 'taken_down'
        WHEN a.display_status = 'rejected' THEN 'rejected'
        WHEN a.display_status = 'pending' THEN 'pending'
        WHEN a.publish_status = 'draft' THEN 'draft'
        WHEN a.publish_status = 'archived' THEN 'expired'
        WHEN CURRENT_TIMESTAMP < a.starts_at THEN 'scheduled'
        WHEN CURRENT_TIMESTAMP >= a.starts_at AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at) THEN 'active'
        ELSE 'expired'
    END AS status,
    a.starts_at,
    a.ends_at,
    a.target_scope,
    a.target_scope AS target_college,
    a.category,
    a.template_id,
    a.template_data,
    a.daily_start_time,
    a.daily_end_time,
    a.recurrence_days,
    a.playback_duration,
    a.priority,
    a.fb_post_id,
    a.fb_post_url,
    a.auto_match_displays,
    a.image_url,
    a.image_urls,
    a.media_urls,
    a.author_id,
    a.author_id AS created_by,
    u.full_name AS author_name,
    u.department AS author_department,
    u.position AS author_position,
    a.organization_id,
    so.code AS organization_code,
    so.name AS organization_name,
    so.adviser_id,
    so.adviser_name,
    so.adviser_email,
    a.endorsed_by,
    a.endorsed_at,
    a.takedown_by,
    a.takedown_at,
    a.takedown_reason,
    a.rejection_reason,
    a.created_at,
    a.updated_at,
    a.deleted_at
FROM announcements a
JOIN users u ON a.author_id = u.id
LEFT JOIN student_organizations so ON a.organization_id = so.id
WHERE a.deleted_at IS NULL;

-- 5. Performance Indexes on Foreign Keys and Filter Columns
CREATE INDEX IF NOT EXISTS idx_announcements_target_scope ON announcements(target_scope);
CREATE INDEX IF NOT EXISTS idx_announcements_author_id ON announcements(author_id);
CREATE INDEX IF NOT EXISTS idx_announcements_display_status ON announcements(display_status);
CREATE INDEX IF NOT EXISTS idx_displays_scope_code ON displays(scope_code);
CREATE INDEX IF NOT EXISTS idx_users_scope_code ON users(scope_code);

-- 6. Ensure v_display_screen_announcements strictly filters out taken_down notices
DROP VIEW IF EXISTS v_display_screen_announcements CASCADE;

CREATE VIEW v_display_screen_announcements AS
SELECT 
    ad.display_id,
    a.id AS announcement_id,
    a.title,
    a.body,
    a.media_urls,
    a.image_url,
    a.image_urls,
    a.starts_at,
    a.ends_at,
    a.target_scope,
    a.target_scope AS target_college,
    a.category,
    a.template_id,
    a.template_data,
    a.daily_start_time,
    a.daily_end_time,
    a.recurrence_days,
    a.playback_duration,
    a.priority,
    a.display_status,
    a.fb_status,
    a.fb_post_id,
    a.fb_post_url
FROM announcements a
JOIN announcement_displays ad ON a.id = ad.announcement_id
JOIN displays d ON ad.display_id = d.id
WHERE a.deleted_at IS NULL
  AND a.display_status = 'approved'
  AND CURRENT_TIMESTAMP >= a.starts_at
  AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at)
  AND d.is_paired = TRUE;

COMMIT;
