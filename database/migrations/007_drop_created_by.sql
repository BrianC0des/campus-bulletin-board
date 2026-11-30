-- ============================================================================
-- Migration 007: Drop redundant announcements.created_by
-- author_id (3NF, NOT NULL, FK -> users) has been the real author column
-- since migration 001/004. created_by was kept as a "backward-compatible
-- legacy" duplicate (see schema.sql) that every insert wrote the same value
-- into and three permission checks in announcements.js OR'd against for no
-- reason. Nothing writes it anymore (dbService.js, seed_clean_accounts.js
-- updated in this change) and nothing needs to read it: v_announcements
-- still exposes a `created_by` column, now computed as `author_id AS
-- created_by`, so any API consumer reading response.created_by is unaffected.
-- DROP COLUMN takes its FK constraint (announcements_created_by_fkey) with it.
-- ============================================================================

ALTER TABLE announcements DROP COLUMN IF EXISTS created_by;
