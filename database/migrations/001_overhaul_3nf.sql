-- ============================================================================
-- Migration 001: Safe 3NF Database Migration
-- Paskil Campus Signage System
-- ============================================================================

-- Step 1: Create org_units (Master Reference for 3NF Scoping)
CREATE TABLE IF NOT EXISTS org_units (
    code VARCHAR(30) PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    unit_type VARCHAR(50) NOT NULL CHECK (unit_type IN ('academic_college', 'administrative_office', 'student_governance', 'campus_wide')),
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

-- Merge existing colleges into org_units if colleges table exists
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'colleges') THEN
        INSERT INTO org_units (code, name, unit_type, created_at)
        SELECT 
            code,
            name,
            CASE 
                WHEN category = 'Administrative Offices' THEN 'administrative_office'
                WHEN category = 'Academic Colleges' THEN 'academic_college'
                ELSE 'academic_college'
            END,
            created_at
        FROM colleges
        ON CONFLICT (code) DO UPDATE SET
            name = EXCLUDED.name,
            unit_type = EXCLUDED.unit_type;
    END IF;
END $$;

-- Seed / ensure all mandatory organizational units exist
INSERT INTO org_units (code, name, unit_type) VALUES
    ('ALL', 'Campus-Wide Broadcast', 'campus_wide'),
    ('USC', 'University Student Council', 'student_governance'),
    ('CCS', 'College of Computing Studies', 'academic_college'),
    ('COE', 'College of Engineering', 'academic_college'),
    ('CLA', 'College of Liberal Arts', 'academic_college'),
    ('CBA', 'College of Business & Accountancy', 'academic_college'),
    ('CTE', 'College of Teacher Education', 'academic_college'),
    ('CN', 'College of Nursing', 'academic_college'),
    ('CA', 'College of Agriculture', 'academic_college'),
    ('CS', 'College of Science & Mathematics', 'academic_college'),
    ('CCJE', 'College of Criminal Justice Education', 'academic_college'),
    ('CSWCD', 'College of Social Work & Community Development', 'academic_college'),
    ('OSA', 'Office of Student Affairs', 'administrative_office'),
    ('REGISTRAR', 'University Registrar', 'administrative_office'),
    ('LIBRARY', 'Main Campus Library', 'administrative_office')
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name,
    unit_type = EXCLUDED.unit_type;


-- Step 2: Create users table (3NF User Accounts & Lean Boolean Capabilities)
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

-- Migrate seed accounts from administrator_profiles to users preserving hashes and ids
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'administrator_profiles') THEN
        INSERT INTO users (
            id,
            email,
            password_hash,
            full_name,
            department,
            position,
            scope_code,
            can_submit,
            can_publish,
            can_manage_displays,
            can_manage_users,
            can_manage_facebook,
            status,
            disabled_reason,
            created_at,
            updated_at
        )
        SELECT 
            p.id,
            p.email,
            p.password_hash,
            p.full_name,
            p.department,
            p.position,
            CASE 
                WHEN p.role = 'lead_admin' THEN 'ALL'
                WHEN p.college IS NULL OR p.college = '' OR p.college = 'Campus-Wide' THEN 'ALL'
                WHEN EXISTS (SELECT 1 FROM org_units o WHERE o.code = p.college) THEN p.college
                ELSE 'ALL'
            END AS scope_code,
            -- Capabilities
            true AS can_submit,
            true AS can_publish,
            true AS can_manage_displays,
            CASE WHEN p.role = 'lead_admin' THEN true ELSE false END AS can_manage_users,
            true AS can_manage_facebook,
            p.status,
            p.disabled_reason,
            p.created_at,
            p.updated_at
        FROM administrator_profiles p
        ON CONFLICT (id) DO UPDATE SET
            email = EXCLUDED.email,
            password_hash = EXCLUDED.password_hash,
            full_name = EXCLUDED.full_name,
            department = EXCLUDED.department,
            position = EXCLUDED.position,
            scope_code = EXCLUDED.scope_code,
            can_submit = EXCLUDED.can_submit,
            can_publish = EXCLUDED.can_publish,
            can_manage_displays = EXCLUDED.can_manage_displays,
            can_manage_users = EXCLUDED.can_manage_users,
            can_manage_facebook = EXCLUDED.can_manage_facebook,
            status = EXCLUDED.status,
            disabled_reason = EXCLUDED.disabled_reason,
            updated_at = EXCLUDED.updated_at;
    END IF;
END $$;


-- Step 3: Create student_organizations (3NF Entity for Student Bodies)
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

-- Seed initial student organizations
INSERT INTO student_organizations (code, name, scope_code, adviser_name, adviser_email)
VALUES 
    ('CSS', 'Computer Science Society', 'CCS', 'Prof. Adviser CCS', 'adviser.ccs@wmsu.edu.ph'),
    ('ACES', 'Association of Civil Engineering Students', 'COE', 'Prof. Adviser COE', 'adviser.coe@wmsu.edu.ph')
ON CONFLICT (code) DO NOTHING;


-- Step 4: Update displays table (Add scope_code & paired_by)
ALTER TABLE displays ADD COLUMN IF NOT EXISTS scope_code VARCHAR(30) REFERENCES org_units(code) ON UPDATE CASCADE;
ALTER TABLE displays ADD COLUMN IF NOT EXISTS paired_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Migrate data from department column to scope_code
UPDATE displays 
SET scope_code = CASE 
    WHEN department IS NULL OR department = '' OR department = 'Campus-Wide' THEN 'ALL'
    WHEN department IN (SELECT code FROM org_units) THEN department
    ELSE 'ALL'
END
WHERE scope_code IS NULL;

ALTER TABLE displays ALTER COLUMN scope_code SET NOT NULL;


-- Step 5: Update announcements table
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS author_id UUID REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES student_organizations(id) ON DELETE SET NULL;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS target_scope VARCHAR(30) REFERENCES org_units(code) ON UPDATE CASCADE;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS media_urls TEXT[] DEFAULT '{}';
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS display_status VARCHAR(20) DEFAULT 'pending';
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS fb_status VARCHAR(20) DEFAULT 'none';
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS endorsed_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE announcements ADD COLUMN IF NOT EXISTS endorsed_at TIMESTAMPTZ;

-- Migrate announcements created_by -> author_id
UPDATE announcements 
SET author_id = created_by 
WHERE author_id IS NULL AND created_by IS NOT NULL;

-- If any author_id is still null, fallback to the lead admin
UPDATE announcements 
SET author_id = (SELECT id FROM users WHERE email = 'admin@wmsu.edu.ph' LIMIT 1)
WHERE author_id IS NULL;

ALTER TABLE announcements ALTER COLUMN author_id SET NOT NULL;

-- Migrate target_college -> target_scope
UPDATE announcements 
SET target_scope = CASE 
    WHEN target_college IS NULL OR target_college = '' OR target_college = 'Campus-Wide' THEN 'ALL'
    WHEN target_college IN (SELECT code FROM org_units) THEN target_college
    ELSE 'ALL'
END
WHERE target_scope IS NULL;

ALTER TABLE announcements ALTER COLUMN target_scope SET NOT NULL;

-- Migrate image_url & image_urls -> media_urls
UPDATE announcements
SET media_urls = CASE
    WHEN image_urls IS NOT NULL AND array_length(image_urls, 1) > 0 THEN image_urls
    WHEN image_url IS NOT NULL AND image_url <> '' THEN ARRAY[image_url]
    ELSE '{}'::TEXT[]
END
WHERE media_urls IS NULL OR media_urls = '{}';

-- Migrate publish_status -> display_status
UPDATE announcements
SET display_status = CASE
    WHEN publish_status = 'published' THEN 'approved'
    WHEN publish_status = 'archived' THEN 'rejected'
    ELSE 'pending'
END
WHERE display_status IS NULL OR display_status = 'pending';

-- Migrate fb_post_id -> fb_status
UPDATE announcements
SET fb_status = CASE
    WHEN fb_post_id IS NOT NULL AND fb_post_id <> '' THEN 'published'
    ELSE 'none'
END
WHERE fb_status IS NULL OR fb_status = 'none';

-- Add check constraints for display_status and fb_status
ALTER TABLE announcements DROP CONSTRAINT IF EXISTS chk_display_status;
ALTER TABLE announcements ADD CONSTRAINT chk_display_status CHECK (display_status IN ('pending', 'approved', 'rejected'));

ALTER TABLE announcements DROP CONSTRAINT IF EXISTS chk_fb_status;
ALTER TABLE announcements ADD CONSTRAINT chk_fb_status CHECK (fb_status IN ('none', 'pending', 'draft_sent', 'published', 'rejected'));


-- Step 6: Create announcement_scope_requests (Inter-Scope Peer Broadcast Requests)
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


-- Step 7: Update foreign keys on associative & existing tables to reference users
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'announcement_displays_assigned_by_fkey'
    ) THEN
        ALTER TABLE announcement_displays DROP CONSTRAINT announcement_displays_assigned_by_fkey;
    END IF;
    ALTER TABLE announcement_displays ADD CONSTRAINT announcement_displays_assigned_by_fkey 
        FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL;
END $$;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'college_facebook_pages_updated_by_fkey'
    ) THEN
        ALTER TABLE college_facebook_pages DROP CONSTRAINT college_facebook_pages_updated_by_fkey;
    END IF;
    ALTER TABLE college_facebook_pages ADD CONSTRAINT college_facebook_pages_updated_by_fkey 
        FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
END $$;


-- Step 8: Update Views (v_announcements and v_display_screen_announcements)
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
        WHEN a.display_status = 'pending' THEN 'pending'
        WHEN a.display_status = 'rejected' THEN 'rejected'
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
