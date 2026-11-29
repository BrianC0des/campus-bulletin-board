-- Campus Bulletin Board Digital Signage System
-- PostgreSQL schema (v1.6)

-- TABLE: administrator_profiles
-- Campus staff accounts authenticated via institutional email & password
CREATE TABLE IF NOT EXISTS administrator_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    role VARCHAR(50) DEFAULT 'admin' NOT NULL,
    department VARCHAR(100),
    position VARCHAR(100),
    college VARCHAR(60) DEFAULT 'ALL',
    allowed_colleges TEXT[] DEFAULT '{}',
    status VARCHAR(20) DEFAULT 'active' NOT NULL,
    disabled_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,

    -- Constraints
    CONSTRAINT chk_admin_role CHECK (role IN ('lead_admin', 'admin')),
    CONSTRAINT chk_admin_status CHECK (status IN ('active', 'disabled', 'pending'))
);

-- TABLE: colleges
-- Dynamic campus colleges, departments, and administrative offices
CREATE TABLE IF NOT EXISTS colleges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(30) UNIQUE NOT NULL,
    name VARCHAR(150) NOT NULL,
    category VARCHAR(50) DEFAULT 'Academic Colleges' NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: displays
-- Physical smart TV displays mounted across campus buildings
CREATE TABLE IF NOT EXISTS displays (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pairing_code VARCHAR(10) UNIQUE,
    name VARCHAR(100),
    location VARCHAR(200),
    department TEXT DEFAULT 'Campus-Wide',
    rotation_speed INTEGER DEFAULT 10 NOT NULL,
    orientation VARCHAR(16) DEFAULT 'landscape' CHECK (orientation IN ('landscape','portrait')),
    layout_mode VARCHAR(20) DEFAULT 'carousel' CHECK (layout_mode IN ('carousel','split_2','grid_4')),
    is_paired BOOLEAN DEFAULT FALSE NOT NULL,
    paired_at TIMESTAMPTZ,
    is_online BOOLEAN DEFAULT FALSE NOT NULL,
    last_seen_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: announcements
-- Scheduled bulletin notices with start/end windows and soft-delete
CREATE TABLE IF NOT EXISTS announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(255),
    body TEXT,
    publish_status VARCHAR(20) DEFAULT 'draft' NOT NULL,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ,
    image_url TEXT,
    image_urls TEXT[] DEFAULT '{}',
    target_college VARCHAR(60) DEFAULT 'ALL',
    category VARCHAR(30) DEFAULT 'general',
    template_id VARCHAR(40) DEFAULT 'general_split',
    template_data JSONB DEFAULT '{}'::jsonb,
    daily_start_time TIME,
    daily_end_time TIME,
    recurrence_days SMALLINT[],
    playback_duration INTEGER,
    priority VARCHAR(20) DEFAULT 'normal' CHECK (priority IN ('normal','priority','emergency')),
    fb_post_id TEXT,
    fb_post_url TEXT,
    auto_match_displays BOOLEAN DEFAULT FALSE NOT NULL,
    created_by UUID NOT NULL REFERENCES administrator_profiles(id) ON DELETE RESTRICT,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,

    -- Table Constraints
    CONSTRAINT chk_publish_status CHECK (publish_status IN ('draft', 'published', 'archived')),
    CONSTRAINT chk_schedule_order CHECK (ends_at IS NULL OR ends_at > starts_at)
);

-- TABLE: college_facebook_pages
-- Per-college Facebook Page Graph API credentials ('ALL' = Campus-Wide)
CREATE TABLE IF NOT EXISTS college_facebook_pages (
    college_code VARCHAR(60) PRIMARY KEY,
    page_id VARCHAR(120) NOT NULL,
    page_name VARCHAR(255) NOT NULL,
    page_access_token TEXT NOT NULL,
    updated_by UUID REFERENCES administrator_profiles(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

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
-- Pre-calculated feed view with dynamic lifecycle status & soft-delete filter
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
        WHEN CURRENT_TIMESTAMP >= a.starts_at AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at) THEN 'active'
        ELSE 'expired'
    END AS status,
    a.starts_at,
    a.ends_at,
    a.image_url,
    a.created_by,
    p.full_name AS author_name,
    p.department AS author_department,
    p.position AS author_position,
    a.created_at,
    a.deleted_at,
    a.target_college,
    a.image_urls,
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
    a.auto_match_displays
FROM announcements a
JOIN administrator_profiles p ON a.created_by = p.id
WHERE a.deleted_at IS NULL;

-- VIEW: v_display_screen_announcements
-- Real-time active slide feed consumed by wall-mounted display screens
CREATE OR REPLACE VIEW v_display_screen_announcements AS
SELECT 
    ad.display_id,
    a.id AS announcement_id,
    a.title,
    a.body,
    a.image_url,
    a.starts_at,
    a.ends_at,
    a.image_urls,
    a.target_college,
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
    a.auto_match_displays
FROM announcements a
JOIN announcement_displays ad ON a.id = ad.announcement_id
JOIN displays d ON ad.display_id = d.id
WHERE a.deleted_at IS NULL
  AND a.publish_status = 'published'
  AND CURRENT_TIMESTAMP >= a.starts_at
  AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at)
  AND d.is_paired = TRUE;

