-- Campus Bulletin Board Digital Signage System
-- Normalized PostgreSQL Schema (3NF Architecture - v2.0)

-- TABLE: org_units
-- Master organizational units (Colleges, Offices, Student Councils, Campus-Wide)
CREATE TABLE IF NOT EXISTS org_units (
    code VARCHAR(30) PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    unit_type VARCHAR(50) NOT NULL CHECK (unit_type IN ('academic_college', 'administrative_office', 'student_governance', 'campus_wide')),
    logo_url TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: users
-- Campus accounts with 5 lean boolean capabilities and scoped tenancy
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255),
    full_name VARCHAR(150) NOT NULL,
    id_number VARCHAR(50),
    department VARCHAR(100),
    position VARCHAR(100),
    scope_code VARCHAR(30) NOT NULL REFERENCES org_units(code) ON UPDATE CASCADE,
    
    -- Lean Boolean Capabilities
    can_submit BOOLEAN DEFAULT true NOT NULL,
    can_publish BOOLEAN DEFAULT false NOT NULL,
    can_manage_displays BOOLEAN DEFAULT false NOT NULL,
    can_manage_users BOOLEAN DEFAULT false NOT NULL,
    can_manage_facebook BOOLEAN DEFAULT false NOT NULL,
    
    status VARCHAR(20) DEFAULT 'pending' NOT NULL 
        CHECK (status IN ('active', 'pending', 'disabled')),
    disabled_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: student_organizations
-- Registered student bodies with faculty adviser sign-off
CREATE TABLE IF NOT EXISTS student_organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(30) UNIQUE NOT NULL,
    name VARCHAR(150) NOT NULL,
    scope_code VARCHAR(30) NOT NULL REFERENCES org_units(code) ON UPDATE CASCADE,
    adviser_id UUID REFERENCES users(id) ON DELETE SET NULL,
    adviser_name VARCHAR(150) NOT NULL,
    adviser_email VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: displays
-- Physical smart TV displays mounted across campus buildings
CREATE TABLE IF NOT EXISTS displays (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pairing_code VARCHAR(10) UNIQUE,
    previous_pairing_code VARCHAR(16),
    name VARCHAR(100),
    location VARCHAR(200),
    scope_code VARCHAR(30) NOT NULL REFERENCES org_units(code) ON UPDATE CASCADE,
    department TEXT DEFAULT 'Campus-Wide',
    rotation_speed INTEGER DEFAULT 10 NOT NULL,
    orientation VARCHAR(16) DEFAULT 'landscape' CHECK (orientation IN ('landscape','portrait')),
    layout_mode VARCHAR(20) DEFAULT 'carousel' CHECK (layout_mode IN ('carousel','split_2','grid_4')),
    is_paired BOOLEAN DEFAULT FALSE NOT NULL,
    paired_at TIMESTAMPTZ,
    is_online BOOLEAN DEFAULT FALSE NOT NULL,
    last_seen_at TIMESTAMPTZ,
    paired_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- TABLE: announcements
-- Scheduled bulletin notices with decoupled broadcast tracks and 3NF authorship
CREATE TABLE IF NOT EXISTS announcements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    organization_id UUID REFERENCES student_organizations(id) ON DELETE SET NULL,
    target_scope VARCHAR(30) NOT NULL REFERENCES org_units(code) ON UPDATE CASCADE,
    
    title VARCHAR(255),
    body TEXT,
    category VARCHAR(30) DEFAULT 'general',
    template_id VARCHAR(40) DEFAULT 'general_split',
    template_data JSONB DEFAULT '{}'::jsonb,
    media_urls TEXT[] DEFAULT '{}',
    
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ,
    daily_start_time TIME,
    daily_end_time TIME,
    recurrence_days SMALLINT[],
    playback_duration INTEGER,
    priority VARCHAR(20) DEFAULT 'normal' CHECK (priority IN ('normal','priority','emergency')),
    
    -- Decoupled Dual-Track Approvals
    display_status VARCHAR(20) DEFAULT 'pending' 
        CHECK (display_status IN ('pending', 'approved', 'rejected', 'taken_down')),
    fb_status VARCHAR(20) DEFAULT 'none' 
        CHECK (fb_status IN ('none', 'pending', 'draft_sent', 'published', 'rejected', 'failed', 'taken_down')),
    
    fb_post_id TEXT,
    fb_post_url TEXT,
    
    endorsed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    endorsed_at TIMESTAMPTZ,
    takedown_by UUID REFERENCES users(id) ON DELETE SET NULL,
    takedown_at TIMESTAMPTZ,
    takedown_reason TEXT,
    rejection_reason TEXT,
    
    -- Backward-compatible legacy columns
    created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
    publish_status VARCHAR(20) DEFAULT 'draft',
    target_college VARCHAR(60) DEFAULT 'ALL',
    image_url TEXT,
    image_urls TEXT[] DEFAULT '{}',
    auto_match_displays BOOLEAN DEFAULT FALSE,

    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,

    -- Constraints
    CONSTRAINT chk_schedule_order CHECK (ends_at IS NULL OR ends_at > starts_at)
);

-- TABLE: announcement_scope_requests
-- Inter-college / inter-scope peer broadcast requests with unit-level approvals
CREATE TABLE IF NOT EXISTS announcement_scope_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    target_scope VARCHAR(30) NOT NULL REFERENCES org_units(code) ON UPDATE CASCADE,
    status VARCHAR(20) DEFAULT 'pending' NOT NULL 
        CHECK (status IN ('pending', 'approved', 'declined')),
    reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,
    UNIQUE(announcement_id, target_scope)
);

-- TABLE: announcement_displays
-- Many-to-Many association mapping notices to specific physical TV screens
CREATE TABLE IF NOT EXISTS announcement_displays (
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    display_id UUID NOT NULL REFERENCES displays(id) ON DELETE CASCADE,
    assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL,

    PRIMARY KEY (announcement_id, display_id)
);

-- TABLE: college_facebook_pages
-- Multi-page Facebook credentials per college scope and university-wide
CREATE TABLE IF NOT EXISTS college_facebook_pages (
    college_code VARCHAR(60) PRIMARY KEY,
    page_id VARCHAR(120) NOT NULL,
    page_name VARCHAR(255) NOT NULL,
    page_access_token TEXT NOT NULL,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- VIEW: v_announcements
-- Pre-calculated feed view with dynamic lifecycle status & soft-delete filter
DROP VIEW IF EXISTS v_display_screen_announcements CASCADE;
DROP VIEW IF EXISTS v_announcements CASCADE;
DROP VIEW IF EXISTS v_kiosk_active_announcements CASCADE;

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
    a.endorsed_by,
    a.endorsed_at,
    a.created_at,
    a.updated_at,
    a.deleted_at
FROM announcements a
JOIN users u ON a.author_id = u.id
LEFT JOIN student_organizations so ON a.organization_id = so.id
WHERE a.deleted_at IS NULL;

-- VIEW: v_display_screen_announcements
-- Real-time active slide feed consumed by wall-mounted display screens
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
  AND (a.display_status = 'approved' OR a.publish_status = 'published')
  AND CURRENT_TIMESTAMP >= a.starts_at
  AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at)
  AND d.is_paired = TRUE;

-- VIEW: v_kiosk_active_announcements
CREATE VIEW v_kiosk_active_announcements AS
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
  AND (a.display_status = 'approved' OR a.publish_status = 'published')
  AND CURRENT_TIMESTAMP >= a.starts_at
  AND (a.ends_at IS NULL OR CURRENT_TIMESTAMP < a.ends_at)
  AND d.is_paired = TRUE;
