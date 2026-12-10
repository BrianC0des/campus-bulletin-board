-- Migration 013: Per-display bearer authentication and controlled re-enrollment.
-- Device-generated secrets are never stored; credential_hash is SHA-256(secret).

ALTER TABLE displays
  ADD COLUMN IF NOT EXISTS re_enrollment_code_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS re_enrollment_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS re_enrollment_created_by UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.displays'::regclass
      AND conname = 'displays_re_enrollment_created_by_fkey'
  ) THEN
    ALTER TABLE displays
      ADD CONSTRAINT displays_re_enrollment_created_by_fkey
      FOREIGN KEY (re_enrollment_created_by) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS display_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  display_id UUID NOT NULL REFERENCES displays(id) ON DELETE CASCADE,
  credential_hash CHAR(64) NOT NULL UNIQUE,
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  activated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.display_credentials'::regclass
      AND conname = 'display_credentials_display_id_fkey'
  ) THEN
    ALTER TABLE display_credentials
      ADD CONSTRAINT display_credentials_display_id_fkey
      FOREIGN KEY (display_id) REFERENCES displays(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.display_credentials'::regclass
      AND conname = 'display_credentials_credential_hash_key'
  ) THEN
    ALTER TABLE display_credentials
      ADD CONSTRAINT display_credentials_credential_hash_key UNIQUE (credential_hash);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.display_credentials'::regclass
      AND conname = 'display_credentials_status_check'
  ) THEN
    ALTER TABLE display_credentials
      ADD CONSTRAINT display_credentials_status_check
      CHECK (status IN ('pending', 'active', 'revoked'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_display_credentials_one_active
  ON display_credentials(display_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS uq_display_credentials_one_pending
  ON display_credentials(display_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_display_credentials_display_status
  ON display_credentials(display_id, status);
