-- Migration 012: Forced first-login password change for admin-created accounts (Fix 18.7)
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
