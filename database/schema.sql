-- Campus Bulletin Board Digital Signage System
-- PostgreSQL schema (v1.6 - Normalized Multi-Image Support)

-- TABLE: administrator_profiles
-- Campus staff accounts authenticated via institutional email & password
CREATE TABLE IF NOT EXISTS administrator_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password VARCHAR(255) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    role VARCHAR(50) DEFAULT 'admin' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: displays
-- Physical smart TV displays mounted across campus buildings
CREATE TABLE IF NOT EXISTS displays (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pairing_code VARCHAR(10) UNIQUE,
    name VARCHAR(100),
    location VARCHAR(200),
    is_paired BOOLEAN DEFAULT FALSE NOT NULL,
    paired_at TIMESTAMPTZ,
    is_online BOOLEAN DEFAULT FALSE NOT NULL,
    last_seen_at TIMESTAMPTZ,
    rotation_seconds INT DEFAULT 10 NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: announcements
-- Scheduled bulletin notices with start/end windows and soft-delete
-- Note: 'image_url' is preserved for backward compatibility and stores the primary/first image
CREATE TABLE IF NOT EXISTS announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255) NOT NULL,
    body TEXT NOT NULL,
    publish_status VARCHAR(20) DEFAULT 'draft' NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    image_url TEXT,
    created_by UUID NOT NULL REFERENCES administrator_profiles(id) ON DELETE RESTRICT,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,

    -- Table Constraints
    CONSTRAINT chk_publish_status CHECK (publish_status IN ('draft', 'published', 'archived')),
    CONSTRAINT chk_schedule_order CHECK (ends_at > starts_at)
);

-- TABLE: announcement_images
-- Normalized multiple images table preserving sort order
CREATE TABLE IF NOT EXISTS announcement_images (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    image_url TEXT NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_announcement_images_announcement_id_sort 
    ON announcement_images(announcement_id, sort_order ASC);

-- TABLE: announcement_displays
-- Many-to-Many association mapping notices to specific TV screens
CREATE TABLE IF NOT EXISTS announcement_displays (
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    display_id UUID NOT NULL REFERENCES displays(id) ON DELETE CASCADE,
    assigned_by UUID REFERENCES administrator_profiles(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,

    PRIMARY KEY (announcement_id, display_id)
);

-- VIEW: v_announcements
-- Pre-calculated feed view with dynamic lifecycle status, soft-delete filter, and aggregated image_urls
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

-- VIEW: v_kiosk_active_announcements
-- Real-time active slide feed consumed by wall-mounted TV screens with ordered image_urls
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
