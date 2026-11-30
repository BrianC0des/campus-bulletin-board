-- Units now live only in org_units. Add the logo column and carry over anything kept in the
-- legacy colleges table. That table is left in place as a backup; the app no longer reads it.
ALTER TABLE org_units ADD COLUMN IF NOT EXISTS logo_url TEXT;

DO $$
BEGIN
  IF to_regclass('public.colleges') IS NOT NULL THEN
    INSERT INTO org_units (code, name, unit_type, logo_url, created_at)
    SELECT code, name,
           CASE category
             WHEN 'Administrative Offices' THEN 'administrative_office'
             WHEN 'Student Governance' THEN 'student_governance'
             ELSE 'academic_college'
           END,
           logo_url, created_at
    FROM colleges
    WHERE UPPER(code) <> 'ALL'
    ON CONFLICT (code) DO UPDATE SET
      name = EXCLUDED.name,
      logo_url = COALESCE(EXCLUDED.logo_url, org_units.logo_url);
  END IF;
END $$;
