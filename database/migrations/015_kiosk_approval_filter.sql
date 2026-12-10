-- Migration 015: Keep the legacy kiosk feed aligned with the approved-only display feed.
-- Migration 001 created a published-status fallback that could expose pending notices.
CREATE OR REPLACE VIEW v_kiosk_active_announcements AS
SELECT
    ad.display_id,
    a.id AS announcement_id,
    a.title,
    a.body,
    a.media_urls,
    a.image_url,
    a.starts_at,
    a.ends_at,
    a.target_scope,
    a.priority
FROM announcements a
JOIN announcement_displays ad ON a.id = ad.announcement_id
JOIN displays d ON ad.display_id = d.id
WHERE a.deleted_at IS NULL
  AND a.display_status = 'approved'
  AND CURRENT_TIMESTAMP >= a.starts_at
  AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at)
  AND d.is_paired = TRUE;
