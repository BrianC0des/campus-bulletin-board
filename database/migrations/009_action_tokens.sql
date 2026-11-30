-- Migration 009: Faculty Adviser 1-Click Action Tokens
-- Cryptographic single-use tokens for email endorsement and moderation

CREATE TABLE IF NOT EXISTS action_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    action VARCHAR(20) NOT NULL CHECK (action IN ('approve', 'reject')),
    adviser_email VARCHAR(255) NOT NULL,
    adviser_id UUID REFERENCES users(id) ON DELETE SET NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_action_tokens_token_hash ON action_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_action_tokens_announcement_id ON action_tokens(announcement_id);
