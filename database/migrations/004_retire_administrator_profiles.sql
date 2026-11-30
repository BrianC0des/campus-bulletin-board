-- ============================================================================
-- Migration 004: Retire administrator_profiles Dependency & Align Announcements
-- Decouples announcements from administrator_profiles completely.
-- Points created_by to users(id) and ensures author_id and target_scope
-- default cleanly.
-- ============================================================================

-- 1. Drop legacy foreign key to administrator_profiles
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_created_by_fkey;

-- 2. Drop NOT NULL on legacy created_by so 3NF author_id is primary
ALTER TABLE announcements ALTER COLUMN created_by DROP NOT NULL;

-- 3. Link created_by as foreign key to 3NF users table
ALTER TABLE announcements 
  ADD CONSTRAINT announcements_created_by_fkey 
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;

-- 4. Ensure target_scope has clean default
ALTER TABLE announcements ALTER COLUMN target_scope SET DEFAULT 'ALL';

-- 5. Refresh v_announcements and v_display_screen_announcements
CREATE OR REPLACE VIEW v_announcements AS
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
