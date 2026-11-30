-- Migration 006: Add previous_pairing_code to displays to support 60-second hands-free TV code rotation with rollover grace window
ALTER TABLE displays ADD COLUMN IF NOT EXISTS previous_pairing_code VARCHAR(16);
