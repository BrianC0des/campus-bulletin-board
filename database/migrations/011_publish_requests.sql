-- Migration 011: Cross-Unit Publish Requests (Fix 17.10)
-- Reuses announcement_scope_requests (created in 001) so there is a single table for inter-unit broadcast
-- requests. An author asks another unit's moderators (can_publish in that scope) to air an already-approved
-- announcement on that unit's displays. Statuses: pending | approved | declined.

ALTER TABLE announcement_scope_requests
    ADD COLUMN IF NOT EXISTS requested_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE announcement_scope_requests
    ADD COLUMN IF NOT EXISTS review_note TEXT;

CREATE INDEX IF NOT EXISTS idx_scope_requests_target ON announcement_scope_requests(target_scope, status);
CREATE INDEX IF NOT EXISTS idx_scope_requests_announcement ON announcement_scope_requests(announcement_id);

-- Set demo adviser email for student organizations
UPDATE student_organizations
SET adviser_email = 'bryansaavedrab272@gmail.com'
WHERE adviser_email IS NULL OR adviser_email LIKE '%@wmsu.edu.ph%';

