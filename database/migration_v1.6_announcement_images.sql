-- ============================================================================
-- Migration: v1.6 Multi-Image Announcement Support (HISTORICAL REFERENCE)
-- Notice: The active production database stores image_urls directly on the
-- announcements table as a TEXT[] array (see database/schema.sql).
-- This migration file is preserved for historical reference and should NOT be run
-- against databases running schema.sql.
-- ============================================================================

-- 1. Create normalized announcement_images table
CREATE TABLE IF NOT EXISTS announcement_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    image_url TEXT NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- 2. Index for fast ordered lookups per announcement
CREATE INDEX IF NOT EXISTS idx_announcement_images_announcement_id_sort
    ON announcement_images(announcement_id, sort_order ASC);

-- 3. Backfill existing legacy image_url values into announcement_images
INSERT INTO announcement_images (announcement_id, image_url, sort_order, created_at, updated_at)
SELECT 
    a.id,
    a.image_url,
    0,
    a.created_at,
    a.updated_at
FROM announcements a
WHERE a.image_url IS NOT NULL 
  AND a.image_url <> ''
  AND NOT EXISTS (
      SELECT 1 FROM announcement_images ai WHERE ai.announcement_id = a.id
  );

-- 4. Update view v_announcements with aggregated image_urls array
CREATE OR REPLACE VIEW v_announcements AS
SELECT 
    a.id,
    a.title,
    a.body,
    a.publish_status,
    CASE 
        WHEN a.publish_status = 'draft' THEN 'draft'
        WHEN a.publish_status = 'archived' THEN 'expired'
        WHEN CURRENT_TIMESTAMP < a.starts_at THEN 'scheduled'
        WHEN CURRENT_TIMESTAMP >= a.starts_at AND CURRENT_TIMESTAMP < a.ends_at THEN 'active'
        ELSE 'expired'
    END AS status,
    a.starts_at,
    a.ends_at,
    a.image_url,
    COALESCE(
        (
            SELECT json_agg(ai.image_url ORDER BY ai.sort_order ASC)
            FROM announcement_images ai
            WHERE ai.announcement_id = a.id
        ),
        CASE 
            WHEN a.image_url IS NOT NULL AND a.image_url <> '' THEN json_build_array(a.image_url)
            ELSE '[]'::json
        END
    ) AS image_urls,
    a.created_by,
    p.email AS author_email,
    a.created_at,
    a.deleted_at
FROM announcements a
JOIN administrator_profiles p ON a.created_by = p.id
WHERE a.deleted_at IS NULL;

-- 5. Update view v_kiosk_active_announcements with aggregated image_urls array
CREATE OR REPLACE VIEW v_kiosk_active_announcements AS
SELECT 
    ad.display_id,
    a.id AS announcement_id,
    a.title,
    a.body,
    a.image_url,
    COALESCE(
        (
            SELECT json_agg(ai.image_url ORDER BY ai.sort_order ASC)
            FROM announcement_images ai
            WHERE ai.announcement_id = a.id
        ),
        CASE 
            WHEN a.image_url IS NOT NULL AND a.image_url <> '' THEN json_build_array(a.image_url)
            ELSE '[]'::json
        END
    ) AS image_urls,
    a.starts_at,
    a.ends_at
FROM announcements a
JOIN announcement_displays ad ON a.id = ad.announcement_id
JOIN displays d ON ad.display_id = d.id
WHERE a.deleted_at IS NULL
  AND a.publish_status = 'published'
  AND CURRENT_TIMESTAMP >= a.starts_at
  AND CURRENT_TIMESTAMP < a.ends_at
  AND d.is_paired = TRUE;
