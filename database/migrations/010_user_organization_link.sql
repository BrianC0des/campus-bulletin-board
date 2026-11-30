-- Migration 010: Link Users to Student Organizations
-- Enables direct attribution of student authors to their accredited student body and adviser

ALTER TABLE users ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES student_organizations(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_organization_id ON users(organization_id);
