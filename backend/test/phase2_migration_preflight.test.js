import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const runner = readFileSync(new URL('../src/config/migrate.js', import.meta.url), 'utf8');
const migration001 = readFileSync(new URL('../../database/migrations/001_overhaul_3nf.sql', import.meta.url), 'utf8');
const migration015 = readFileSync(new URL('../../database/migrations/015_kiosk_approval_filter.sql', import.meta.url), 'utf8');
const migration016 = readFileSync(new URL('../../database/migrations/016_target_scope_default.sql', import.meta.url), 'utf8');

const migrationList = runner.match(/const migrations = \[([\s\S]*?)\n  \];/);
assert.ok(migrationList, 'Migration registry must be present');
const registered = [...migrationList[1].matchAll(/file:\s*'([^']+)'/g)].map((match) => match[1]);
const expected = [
  '001_overhaul_3nf.sql',
  '002_takedown_and_audit.sql',
  '003_audit_logs.sql',
  '004_retire_administrator_profiles.sql',
  '005_units_to_org_units.sql',
  '006_pairing_grace_window.sql',
  '007_drop_created_by.sql',
  '008_pairing_code_prev2.sql',
  '009_action_tokens.sql',
  '010_user_organization_link.sql',
  '011_publish_requests.sql',
  '012_must_change_password.sql',
  '013_display_auth.sql',
  '014_auth_sessions.sql',
  '015_kiosk_approval_filter.sql',
  '016_target_scope_default.sql',
  '017_video_announcements.sql',
];
assert.deepEqual(registered, expected, 'Migrations 001–017 must be registered in order exactly once');
for (const file of expected) {
  assert.equal(registered.filter((entry) => entry === file).length, 1, file + ' must be registered exactly once');
}

assert.match(migrationList[1], /file:\s*'012_must_change_password\.sql'[\s\S]*?sql:\s*'ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE'/);
assert.equal((runner.match(/file:\s*'012_must_change_password\.sql'/g) || []).length, 1);

for (const marker of [
  'migration001Complete',
  'migration002Complete',
  'migration012Complete',
  'migration013Complete',
  'migration014Complete',
  'migration015Complete',
  'hasKioskApprovedOnlyPredicate',
  'pg_advisory_lock',
  'pg_advisory_unlock',
  'Migration 001 appears partially applied',
  'Migration ledger mismatch',
  'auth_sessions',
  'hasApprovedOnlyPredicate',
  'structurallyCompleteMigrations',
  'Migration history is missing but the public schema already contains application relations',
  'Migration ledger is not a contiguous history',
  'Migration 004 is not recorded as applied',
  'Migration 005 is not recorded as applied',
  'FRESH_SCHEMA_BASELINE_VERSION = 17',
  'CREATE TABLE schema_baselines',
  'paskil-full-schema',
  'migrations.slice(0, baselineVersion)',
  'Initialized fresh database from database/schema.sql',
]) {
  assert.ok(runner.includes(marker), 'Migration runner must retain structural/partial-state protection: ' + marker);
}

const migrationLock = runner.indexOf('pg_advisory_lock');
const ledgerRead = runner.indexOf('const ledgerExistsRes');
assert.ok(migrationLock >= 0 && ledgerRead > migrationLock,
  'Concurrent migration runners must serialize before reading the migration ledger');
const preflightEnd = runner.indexOf('const structurallyCompleteMigrations');
const ledgerWrite = runner.indexOf('CREATE TABLE IF NOT EXISTS schema_migrations');
const bootstrapStart = runner.indexOf('const bootstrap = await client.query');
assert.ok(preflightEnd >= 0 && ledgerWrite > preflightEnd && bootstrapStart > ledgerWrite,
  'Ledger creation and bootstrap DDL/DML must occur after all partial-state checks');
assert.ok(runner.indexOf('Migration ledger mismatch') < ledgerWrite,
  'Ledger mismatch checks must precede ledger writes');
const missingLedgerGuard = runner.indexOf('if (applied.size === 0 && Number(publicRelations.rows[0].count) > 0)');
assert.ok(missingLedgerGuard >= 0 && missingLedgerGuard < ledgerWrite,
  'A populated schema without migration history must be rejected before ledger creation');
assert.ok(runner.indexOf('Migration ledger is not a contiguous history') < ledgerWrite,
  'A migration ledger with gaps must be rejected before ledger creation');
const approvedPredicateBlock = runner.slice(
  runner.indexOf('const hasApprovedOnlyPredicate'),
  runner.indexOf('const migration002Complete'),
);
assert.ok(approvedPredicateBlock.includes('&& !/') && approvedPredicateBlock.includes('publish_status'),
  'Approved-only view preflight must explicitly negate the published-status OR branch');
const acceptsApprovedOnly = (definition) => /display_status(?:::text)?\s*=\s*'approved'/i.test(definition)
  && !/\bor\b[\s\S]{0,160}\bpublish_status(?:::text)?\s*=\s*'published'/i.test(definition);
assert.equal(acceptsApprovedOnly("WHERE display_status = 'approved'"), true);
assert.equal(acceptsApprovedOnly("WHERE display_status::text = 'approved'::text"), true);
assert.equal(acceptsApprovedOnly("WHERE display_status = 'approved' OR publish_status = 'published'"), false);
assert.equal(acceptsApprovedOnly("WHERE display_status::text = 'approved'::text OR publish_status::text = 'published'::text"), false);
const kioskPredicateBlock = runner.slice(
  runner.indexOf('const hasKioskApprovedOnlyPredicate'),
  runner.indexOf('const migration015Complete'),
);
assert.ok(kioskPredicateBlock.includes('publish_status') && kioskPredicateBlock.includes('approved'),
  'Kiosk view preflight must reject the published-status fallback');
assert.match(migration015, /a\.display_status\s*=\s*'approved'/i);
assert.doesNotMatch(migration015, /OR\s+a\.publish_status\s*=\s*'published'/i);
assert.match(migration016, /ALTER TABLE announcements\s+ALTER COLUMN target_scope SET DEFAULT 'ALL'/i);
const freshSchema = readFileSync(new URL('../../database/schema.sql', import.meta.url), 'utf8');
assert.match(freshSchema, /target_scope VARCHAR\(30\) NOT NULL DEFAULT 'ALL'/i);
assert.match(freshSchema, /CREATE TABLE IF NOT EXISTS audit_logs/i);
assert.match(freshSchema, /CREATE TABLE IF NOT EXISTS action_tokens/i);
assert.match(freshSchema, /CREATE TABLE IF NOT EXISTS display_credentials/i);
assert.match(freshSchema, /CREATE VIEW v_kiosk_active_announcements/i);
assert.match(migration001, /Migration 001 cannot map administrator scopes/i);
assert.match(migration001, /Migration 001 cannot map display scopes/i);
assert.match(migration001, /Migration 001 cannot map announcement target scopes/i);
assert.match(migration001, /Migration 001 cannot preserve announcement authorship/i);

console.log('✓ Migration runner safety: ordered 001–016 registry, inline 012, fail-closed missing-ledger/gap checks, structural preflight, and approved-only display/kiosk predicates.');
