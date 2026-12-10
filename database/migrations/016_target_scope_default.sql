-- Migration 016: Keep fresh and upgraded databases consistent with the
-- campus-wide default already established by migration 004.
ALTER TABLE announcements
  ALTER COLUMN target_scope SET DEFAULT 'ALL';
