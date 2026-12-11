-- Migration 017: Video announcements.
-- Adds an optional uploaded video (MP4/WebM) and its length to announcements, and exposes
-- both columns through the feed views. Views are dropped and recreated (not replaced) because
-- upgraded databases may hold older column orders that CREATE OR REPLACE VIEW cannot change.
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS video_url TEXT;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS video_duration INTEGER;
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS chk_video_duration;
ALTER TABLE announcements ADD CONSTRAINT chk_video_duration
  CHECK (video_duration IS NULL OR video_duration BETWEEN 1 AND 600);

DROP VIEW IF EXISTS v_announcements;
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
    a.media_urls,
    a.image_url,
    a.image_urls,
    a.author_id,
    a.author_id AS created_by,
    u.full_name AS author_name,
    u.department AS author_department,
    u.position AS author_position,
    a.organization_id,
    so.name AS organization_name,
    so.code AS organization_code,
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
    a.endorsed_by,
    a.endorsed_at,
    a.takedown_by,
    a.takedown_at,
    a.takedown_reason,
    a.rejection_reason,
    so.adviser_id,
    so.adviser_name,
    so.adviser_email,
    a.created_at,
    a.updated_at,
    a.deleted_at,
    a.video_url,
    a.video_duration
FROM announcements a
JOIN users u ON a.author_id = u.id
LEFT JOIN student_organizations so ON a.organization_id = so.id
WHERE a.deleted_at IS NULL;

DROP VIEW IF EXISTS v_display_screen_announcements;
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
    a.fb_post_url,
    a.video_url,
    a.video_duration
FROM announcements a
JOIN announcement_displays ad ON a.id = ad.announcement_id
JOIN displays d ON ad.display_id = d.id
WHERE a.deleted_at IS NULL
  AND a.display_status = 'approved'
  AND CURRENT_TIMESTAMP >= a.starts_at
  AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at)
  AND d.is_paired = TRUE;
