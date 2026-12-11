import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { pool } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../../backend/.env') });

const MIGRATION_ADVISORY_LOCK_KEY = 74199215015;
// Bump only when database/schema.sql contains the complete schema through that migration.
const FRESH_SCHEMA_BASELINE_VERSION = 17;

export async function runMigration() {
  console.log('🚀 Running Database Migrations...');
  
  const migrations = [
    { file: '001_overhaul_3nf.sql', name: 'Phase 1: 3NF Database Migration' },
    { file: '002_takedown_and_audit.sql', name: 'Phase 2: Takedown and Audit Migration' },
    { file: '003_audit_logs.sql', name: 'Phase 2: Operational Security & Audit Logging' },
    { file: '004_retire_administrator_profiles.sql', name: 'Phase 3: Retire Administrator Profiles & Decouple Announcements' },
    { file: '005_units_to_org_units.sql', name: 'Phase 3: Move Units to org_units' },
    { file: '006_pairing_grace_window.sql', name: 'Phase 3: Display Pairing Grace Window' },
    { file: '007_drop_created_by.sql', name: 'Phase 3: Drop Redundant created_by Column' },
    { file: '008_pairing_code_prev2.sql', name: 'Phase 3: Extend Pairing Grace Window to 3 Minutes' },
    { file: '009_action_tokens.sql', name: 'Phase 3b: Faculty Adviser 1-Click Action Tokens' },
    { file: '010_user_organization_link.sql', name: 'Phase 3b: Link Users to Student Organizations' },
    { file: '011_publish_requests.sql', name: 'Phase 3c: Cross-Unit Publish Requests' },
    {
      file: '012_must_change_password.sql',
      name: 'Phase 2: First-Login Password Enforcement',
      // Inline idempotent DDL for the first-login flag; mirrored in schema.sql.
      sql: 'ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE'
    },
    { file: '013_display_auth.sql', name: 'Phase 2: Per-Display Credential Authentication' },
    { file: '014_auth_sessions.sql', name: 'Phase 2: Persistent Authentication Sessions' },
    { file: '015_kiosk_approval_filter.sql', name: 'Phase 2: Enforce Approved-Only Kiosk Feed' },
    { file: '016_target_scope_default.sql', name: 'Ensure Campus-Wide Announcement Scope Default' },
    { file: '017_video_announcements.sql', name: 'Video Announcements (video_url + video_duration)' }
  ];

  const client = await pool.connect();
  let migrationLockAcquired = false;
  try {
    // Serialize concurrent migration processes before inspecting or mutating the ledger.
    await client.query('SELECT pg_advisory_lock($1::bigint)', [MIGRATION_ADVISORY_LOCK_KEY]);
    migrationLockAcquired = true;

    // A truly empty database is a fresh install, not a legacy upgrade. Apply
    // the authoritative full schema once and record that fact separately from
    // historical migration files (which did not individually run).
    const publicRelationsBeforeInit = await client.query(`
      SELECT count(*)::int AS count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
    `);
    const isFreshDatabase = Number(publicRelationsBeforeInit.rows[0].count) === 0;
    if (isFreshDatabase) {
      const schemaPath = path.resolve(__dirname, '../../../database/schema.sql');
      if (!fs.existsSync(schemaPath)) {
        throw new Error(`Fresh-install schema not found at: ${schemaPath}`);
      }
      await client.query('BEGIN');
      try {
        await client.query(fs.readFileSync(schemaPath, 'utf8'));
        await client.query(`CREATE TABLE schema_migrations (
          name TEXT PRIMARY KEY,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`);
        await client.query(`CREATE TABLE schema_baselines (
          baseline_name TEXT PRIMARY KEY,
          baseline_version INTEGER NOT NULL CHECK (baseline_version > 0),
          schema_file TEXT NOT NULL,
          applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )`);
        await client.query(
          'INSERT INTO schema_baselines (baseline_name, baseline_version, schema_file) VALUES ($1, $2, $3)',
          ['paskil-full-schema', FRESH_SCHEMA_BASELINE_VERSION, 'database/schema.sql']
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      console.log(`  Initialized fresh database from database/schema.sql (baseline ${FRESH_SCHEMA_BASELINE_VERSION}).`);
    }

    // Read the migration ledger and any truthful full-schema baseline. A
    // baseline covers its ordered migration prefix without pretending those
    // historical migration files were individually executed.
    const ledgerExistsRes = await client.query(
      "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS exists"
    );
    const ledgerExists = ledgerExistsRes.rows[0].exists;
    const ledgerRes = ledgerExists
      ? await client.query('SELECT name FROM schema_migrations')
      : { rows: [] };
    const applied = new Set(ledgerRes.rows.map((r) => r.name));
    const baselineExistsRes = await client.query(
      "SELECT to_regclass('public.schema_baselines') IS NOT NULL AS exists"
    );
    let baselineVersion = 0;
    if (baselineExistsRes.rows[0].exists) {
      const baselineRes = await client.query(
        "SELECT baseline_version FROM schema_baselines WHERE baseline_name = 'paskil-full-schema'"
      );
      if (baselineRes.rows.length > 1 || (baselineRes.rows.length === 1
          && (!Number.isInteger(Number(baselineRes.rows[0].baseline_version))
            || Number(baselineRes.rows[0].baseline_version) > migrations.length))) {
        throw new Error('The recorded full-schema baseline is invalid or newer than this migration registry. Refusing to continue.');
      }
      baselineVersion = Number(baselineRes.rows[0]?.baseline_version || 0);
      if (baselineVersion > 0) {
        for (const migration of migrations.slice(0, baselineVersion)) applied.add(migration.file);
      }
    }
    if (isFreshDatabase && baselineVersion !== FRESH_SCHEMA_BASELINE_VERSION) {
      throw new Error('Fresh schema initialization did not record the expected baseline version.');
    }

    // A ledger must represent an ordered migration prefix. A later migration
    // recorded after an earlier gap can cause the runner to replay destructive
    // historical SQL against an already-upgraded schema.
    const firstUnappliedIndex = migrations.findIndex((migration) => !applied.has(migration.file));
    if (firstUnappliedIndex >= 0) {
      const laterApplied = migrations.slice(firstUnappliedIndex + 1)
        .filter((migration) => applied.has(migration.file))
        .map((migration) => migration.file);
      if (laterApplied.length > 0) {
        throw new Error(`Migration ledger is not a contiguous history. ${migrations[firstUnappliedIndex].file} is missing but later migrations are recorded (${laterApplied.join(', ')}). Refusing to replay migrations; reconcile the ledger from a verified backup.`);
      }
    }

    // Without a ledger, only an actually empty public schema is safe to initialize.
    // Never infer historical execution from a populated schema: migrations 003–011
    // include operations that are not safe to replay against an upgraded database.
    const publicRelations = await client.query(`
      SELECT count(*)::int AS count
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
        AND c.relname <> 'schema_migrations'
    `);
    if (applied.size === 0 && Number(publicRelations.rows[0].count) > 0) {
      throw new Error('Migration history is missing but the public schema already contains application relations. Refusing to infer or replay migrations automatically. Restore a verified backup and perform an explicit migration-baseline reconciliation first.');
    }

    // Older installations predate the ledger. Infer completion from the actual
    // normalized schema, not from the existence of a generic table or one column.
    const structure = await client.query(`
      SELECT
        to_regclass('public.org_units') IS NOT NULL AS has_org_units,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'org_units' AND column_name = 'logo_url') AS org_units_logo,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'scope_code') AS users_scope,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'displays' AND column_name = 'scope_code') AS displays_scope,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'author_id') AS announcement_author,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'target_scope') AS announcement_scope,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'media_urls') AS announcement_media,
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'announcements' AND column_name = 'created_by') AS legacy_created_by,
        to_regclass('public.student_organizations') IS NOT NULL AS has_student_organizations,
        to_regclass('public.announcement_scope_requests') IS NOT NULL AS has_scope_requests,
        to_regclass('public.colleges') IS NOT NULL AS has_legacy_colleges,
        EXISTS (
          SELECT 1 FROM pg_constraint c
          WHERE c.conrelid = to_regclass('public.announcements')
            AND c.conname = 'announcements_author_id_fkey'
            AND c.confrelid = to_regclass('public.users')
        ) AS author_fk,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.users')
          AND conname = 'users_scope_code_fkey' AND confrelid = to_regclass('public.org_units')) AS user_scope_fk,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.displays')
          AND conname = 'displays_scope_code_fkey' AND confrelid = to_regclass('public.org_units')) AS display_scope_fk,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.announcements')
          AND conname = 'announcements_target_scope_fkey' AND confrelid = to_regclass('public.org_units')) AS announcement_scope_fk,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.student_organizations')
          AND conname = 'student_organizations_scope_code_fkey' AND confrelid = to_regclass('public.org_units')) AS student_org_scope_fk
    `);
    const normalized = structure.rows[0];
    const requiredScopeCount = normalized.has_org_units
      ? Number((await client.query(
          'SELECT count(*) AS count FROM org_units WHERE code = ANY($1::text[])',
          [['ALL', 'USC', 'CCS', 'COE', 'CLA', 'CBA', 'CTE', 'CN', 'CA', 'CS', 'CCJE', 'CSWCD', 'OSA', 'REGISTRAR', 'LIBRARY']]
        )).rows[0].count)
      : 0;
    const migration001Complete = normalized.has_org_units && normalized.org_units_logo && normalized.users_scope
      && normalized.displays_scope && normalized.announcement_author && normalized.announcement_scope
      && normalized.announcement_media && normalized.has_student_organizations
      && normalized.has_scope_requests && normalized.author_fk
      && normalized.user_scope_fk && normalized.display_scope_fk
      && normalized.announcement_scope_fk && normalized.student_org_scope_fk
      && requiredScopeCount === 15;
    if (normalized.has_org_units && !migration001Complete && !normalized.legacy_created_by) {
      throw new Error('Migration 001 appears partially applied (legacy announcements.created_by is already absent), but required normalized schema checks failed. Refusing to replay the migration automatically; reconcile the database from a backup.');
    }
    if (!applied.has('004_retire_administrator_profiles.sql')
        && normalized.has_org_units && normalized.announcement_author && !normalized.legacy_created_by) {
      throw new Error('Migration 004 is not recorded as applied, but announcements.created_by is absent. Migration 004 requires that legacy column and cannot be replayed safely. Reconcile migration history from a verified backup.');
    }
    if (!applied.has('005_units_to_org_units.sql')
        && normalized.org_units_logo && normalized.has_legacy_colleges) {
      throw new Error('Migration 005 is not recorded as applied, but both org_units.logo_url and the legacy colleges table exist. Its conflict update may overwrite organization values. Reconcile migration history and data before continuing.');
    }

    const moderationColumns = await client.query(`
      SELECT count(*) AS count FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'announcements'
        AND column_name = ANY($1::text[])
    `, [['takedown_by', 'takedown_at', 'takedown_reason', 'rejection_reason']]);
    const moderationConstraint = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = to_regclass('public.announcements')
          AND conname = 'chk_display_status'
          AND pg_get_constraintdef(oid) ILIKE '%taken_down%'
      ) AS complete
    `);
    const announcementViewColumns = await client.query(`
      SELECT count(*) AS count FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'v_announcements'
        AND column_name = ANY($1::text[])
    `, [[
      'id', 'title', 'body', 'publish_status', 'display_status', 'fb_status', 'status',
      'starts_at', 'ends_at', 'target_scope', 'target_college', 'category', 'template_id',
      'template_data', 'daily_start_time', 'daily_end_time', 'recurrence_days',
      'playback_duration', 'priority', 'fb_post_id', 'fb_post_url', 'auto_match_displays',
      'image_url', 'image_urls', 'media_urls', 'author_id', 'created_by', 'author_name',
      'author_department', 'author_position', 'organization_id', 'organization_code',
      'organization_name', 'adviser_id', 'adviser_name', 'adviser_email', 'endorsed_by',
      'endorsed_at', 'takedown_by', 'takedown_at', 'takedown_reason',
      'rejection_reason', 'created_at', 'updated_at', 'deleted_at'
    ]]);
    const displayView = await client.query(`
      SELECT pg_get_viewdef(to_regclass('public.v_display_screen_announcements'), true) AS definition,
             pg_get_viewdef(to_regclass('public.v_kiosk_active_announcements'), true) AS kiosk_definition,
             EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'v_display_screen_announcements'
                 AND column_name = 'display_status'
             ) AS has_display_status
    `);
    const displayViewDefinition = displayView.rows[0].definition || '';
    // Require the approved predicate and reject the permissive published-status OR.
    const hasApprovedOnlyPredicate = /display_status(?:::text)?\s*=\s*'approved'/i.test(displayViewDefinition)
      && !/\bor\b[\s\S]{0,160}\bpublish_status(?:::text)?\s*=\s*'published'/i.test(displayViewDefinition);
    const migration002Complete = migration001Complete
      && Number(moderationColumns.rows[0].count) === 4
      && moderationConstraint.rows[0].complete
      && Number(announcementViewColumns.rows[0].count) === 45
      && displayView.rows[0].has_display_status
      && hasApprovedOnlyPredicate;

    const passwordFlag = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'users'
          AND column_name = 'must_change_password'
          AND is_nullable = 'NO' AND column_default ILIKE '%false%'
      ) AS complete
    `);
    const reEnrollmentColumns = await client.query(`
      SELECT count(*) AS count FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'displays'
        AND column_name = ANY($1::text[])
    `, [['re_enrollment_code_hash', 're_enrollment_expires_at', 're_enrollment_created_by']]);
    const credentialColumns = await client.query(`
      SELECT count(*) AS count FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'display_credentials'
        AND column_name = ANY($1::text[])
    `, [['id', 'display_id', 'credential_hash', 'status', 'created_at', 'activated_at', 'revoked_at', 'last_used_at']]);
    const credentialIndexes = await client.query(`
      SELECT count(*) AS count FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'display_credentials'
        AND indexname = ANY($1::text[])
    `, [['uq_display_credentials_one_active', 'uq_display_credentials_one_pending', 'idx_display_credentials_display_status']]);
    const credentialConstraints = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.displays')
          AND conname = 'displays_re_enrollment_created_by_fkey' AND confrelid = to_regclass('public.users')) AS re_enrollment_fk,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.display_credentials')
          AND conname = 'display_credentials_display_id_fkey' AND confrelid = to_regclass('public.displays')) AS display_fk,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.display_credentials')
          AND conname = 'display_credentials_credential_hash_key') AS hash_unique,
        EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('public.display_credentials')
          AND conname = 'display_credentials_status_check') AS status_check
    `);
    const authSessionColumns = await client.query(`
      SELECT count(*) AS count FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'auth_sessions'
        AND column_name = ANY($1::text[])
    `, [['jti', 'user_id', 'expires_at', 'created_at', 'revoked_at']]);
    const authSessionIndexes = await client.query(`
      SELECT count(*) AS count FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'auth_sessions'
        AND indexname = 'idx_auth_sessions_user_active'
    `);
    const authSessionConstraints = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = to_regclass('public.auth_sessions')
          AND conname = 'auth_sessions_user_id_fkey'
          AND confrelid = to_regclass('public.users')
      ) AS user_fk
    `);
    const migration012Complete = passwordFlag.rows[0].complete;
    const migration013Complete = Number(reEnrollmentColumns.rows[0].count) === 3
      && Number(credentialColumns.rows[0].count) === 8
      && Number(credentialIndexes.rows[0].count) === 3
      && credentialConstraints.rows[0].re_enrollment_fk
      && credentialConstraints.rows[0].display_fk
      && credentialConstraints.rows[0].hash_unique
      && credentialConstraints.rows[0].status_check;
    const migration014Complete = Number(authSessionColumns.rows[0].count) === 5
      && Number(authSessionIndexes.rows[0].count) === 1
      && authSessionConstraints.rows[0].user_fk;
    const kioskViewDefinition = displayView.rows[0].kiosk_definition || '';
    const hasKioskApprovedOnlyPredicate = /display_status(?:::text)?\s*=\s*'approved'/i.test(kioskViewDefinition)
      && !/\bor\b[\s\S]{0,160}\bpublish_status(?:::text)?\s*=\s*'published'/i.test(kioskViewDefinition);
    const migration015Complete = hasKioskApprovedOnlyPredicate;

    const structurallyCompleteMigrations = [
      ['001_overhaul_3nf.sql', migration001Complete],
      ['002_takedown_and_audit.sql', migration002Complete],
      ['012_must_change_password.sql', migration012Complete],
      ['013_display_auth.sql', migration013Complete],
      ['014_auth_sessions.sql', migration014Complete],
      ['015_kiosk_approval_filter.sql', migration015Complete]
    ];
    for (const [file, complete] of structurallyCompleteMigrations) {
      if (applied.has(file) && !complete) {
        throw new Error(`Migration ledger mismatch: ${file} is recorded as applied, but its required schema objects are incomplete. Reconcile the database from a backup before retrying.`);
      }
    }

    // Historical 001/002 migrations expect two columns/tables that were previously
    // created by dbService startup. Bootstrap them here so legacy upgrades do not
    // depend on starting the application. Fresh installs use database/schema.sql.
    // Preflight has now rejected every known unsafe partial/ledger state.
    // Only now create/update the ledger and perform bootstrap writes.
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    for (const [file, complete] of structurallyCompleteMigrations) {
      if (complete && !applied.has(file)) {
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [file]);
        applied.add(file);
        console.log(`  Recorded structurally verified legacy migration ${file}.`);
      }
    }

    const bootstrap = await client.query(`
      SELECT
        to_regclass('public.announcements') IS NOT NULL AS has_announcements,
        to_regclass('public.college_facebook_pages') IS NOT NULL AS has_facebook_pages,
        to_regclass('public.users') IS NOT NULL AS has_users,
        to_regclass('public.colleges') IS NOT NULL AS has_legacy_colleges,
        to_regclass('public.org_units') IS NOT NULL AS has_org_units
    `);
    const state = bootstrap.rows[0];

    if (state.has_org_units) {
      // Repair missing reference rows without creating org_units ahead of migration 001.
      // If the table is absent, migration 001 owns its creation and initial seed.
      await client.query('ALTER TABLE org_units ADD COLUMN IF NOT EXISTS logo_url TEXT');
      await client.query(`
        INSERT INTO org_units (code, name, unit_type) VALUES
          ('ALL', 'Campus-Wide Broadcast', 'campus_wide'),
          ('USC', 'University Student Council', 'student_governance'),
          ('CCS', 'College of Computing Studies', 'academic_college'),
          ('COE', 'College of Engineering', 'academic_college'),
          ('CLA', 'College of Liberal Arts', 'academic_college'),
          ('CBA', 'College of Business & Accountancy', 'academic_college'),
          ('CTE', 'College of Teacher Education', 'academic_college'),
          ('CN', 'College of Nursing', 'academic_college'),
          ('CA', 'College of Agriculture', 'academic_college'),
          ('CS', 'College of Science & Mathematics', 'academic_college'),
          ('CCJE', 'College of Criminal Justice Education', 'academic_college'),
          ('CSWCD', 'College of Social Work & Community Development', 'academic_college'),
          ('OSA', 'Office of Student Affairs', 'administrative_office'),
          ('REGISTRAR', 'University Registrar', 'administrative_office'),
          ('LIBRARY', 'Main Campus Library', 'administrative_office')
        ON CONFLICT (code) DO NOTHING
      `);
    }
    if (state.has_announcements) {
      await client.query('ALTER TABLE announcements ADD COLUMN IF NOT EXISTS auto_match_displays BOOLEAN NOT NULL DEFAULT FALSE');
    }
    if (state.has_legacy_colleges) {
      await client.query('ALTER TABLE colleges ADD COLUMN IF NOT EXISTS logo_url TEXT');
    }
    if (!state.has_facebook_pages) {
      // New runtime schema only targets the current account model. Legacy account
      // relationships remain isolated to their historical migration scripts.
      const updatedByReference = state.has_users
        ? ' REFERENCES users(id) ON DELETE SET NULL'
        : '';
      await client.query(`
        CREATE TABLE college_facebook_pages (
          college_code VARCHAR(60) PRIMARY KEY,
          page_id VARCHAR(120) NOT NULL,
          page_name VARCHAR(255) NOT NULL,
          page_access_token TEXT NOT NULL,
          updated_by UUID${updatedByReference},
          updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        )
      `);
    }


    for (const m of migrations) {
      if (applied.has(m.file)) {
        console.log(`  ⏭  ${m.name} already applied (${m.file}), skipping.`);
        continue;
      }
      const migrationPath = path.resolve(__dirname, `../../../database/migrations/${m.file}`);
      if (!m.sql && !fs.existsSync(migrationPath)) {
        throw new Error(`Migration file not found at: ${migrationPath}`);
      }
      console.log(`  Executing ${m.name} (${m.file})...`);
      const sql = m.sql || fs.readFileSync(migrationPath, 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [m.file]);
      console.log(`  ✅ ${m.name} applied successfully.`);
    }

    // Run verification assertions
    console.log('🔍 Running Database Verification Assertions...');

    // Schema verification is independent from account provisioning. A deployment
    // may have a valid schema while still requiring an institution-approved admin.
    // Assertion 1: mandatory organizational reference data exists.
    const orgRes = await client.query('SELECT count(*) AS count FROM org_units');
    const orgCount = parseInt(orgRes.rows[0].count, 10);
    console.log(`  Assertion 1 (org_units count): ${orgCount} (expected: >= 10)`);
    if (orgCount < 10) {
      throw new Error(`Assertion failed: expected >= 10 org_units, got ${orgCount}`);
    }
    const requiredOrgUnits = await client.query(
      'SELECT count(*) AS count FROM org_units WHERE code = ANY($1::text[])',
      [['ALL', 'USC', 'CCS', 'COE', 'CLA', 'CBA', 'CTE', 'CN', 'CA', 'CS', 'CCJE', 'CSWCD', 'OSA', 'REGISTRAR', 'LIBRARY']]
    );
    if (Number(requiredOrgUnits.rows[0].count) !== 15) {
      throw new Error(`Assertion failed: expected all 15 required org_units, found ${requiredOrgUnits.rows[0].count}`);
    }

    // Assertion 2: The campus-wide scope default must match fresh-install schema.
    const targetScopeDefault = await client.query(`
      SELECT column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'announcements'
        AND column_name = 'target_scope'
    `);
    if (!String(targetScopeDefault.rows[0]?.column_default || '').includes("'ALL'")) {
      throw new Error("Assertion failed: announcements.target_scope must default to 'ALL'. Apply migration 016_target_scope_default.sql.");
    }

    // Assertion 3: Verify takedown_by and takedown_at columns in announcements
    const colsRes = await client.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'announcements' AND column_name IN ('takedown_by', 'takedown_at', 'takedown_reason', 'rejection_reason')"
    );
    console.log(`  Assertion 3 (takedown & audit columns found): ${colsRes.rows.length} (expected: 4)`);
    if (colsRes.rows.length !== 4) {
      throw new Error(`Assertion failed: expected 4 takedown audit columns, found ${colsRes.rows.length}`);
    }

    // Assertion 4: Verify display_status constraint allows 'taken_down'
    const chkRes = await client.query(
      "SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE conname = 'chk_display_status'"
    );
    const def = chkRes.rows[0]?.pg_get_constraintdef || '';
    console.log(`  Assertion 4 (chk_display_status constraint): ${def}`);
    if (!def.includes('taken_down')) {
      throw new Error("Assertion failed: chk_display_status constraint does not include 'taken_down'");
    }

    // Assertion 5: Verify views
    const vAnnRes = await client.query('SELECT count(*) AS count FROM v_announcements');
    console.log(`  Assertion 5 (v_announcements count): ${vAnnRes.rows[0].count}`);

    const vDispRes = await client.query('SELECT count(*) AS count FROM v_display_screen_announcements');
    console.log(`  Assertion 6 (v_display_screen_announcements count): ${vDispRes.rows[0].count}`);
    const viewShape = await client.query(`
      SELECT count(*) AS count FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'v_announcements'
        AND column_name = ANY($1::text[])
    `, [[
      'id', 'title', 'body', 'publish_status', 'display_status', 'fb_status', 'status',
      'starts_at', 'ends_at', 'target_scope', 'target_college', 'category', 'template_id',
      'template_data', 'daily_start_time', 'daily_end_time', 'recurrence_days',
      'playback_duration', 'priority', 'fb_post_id', 'fb_post_url', 'auto_match_displays',
      'image_url', 'image_urls', 'media_urls', 'author_id', 'created_by', 'author_name',
      'author_department', 'author_position', 'organization_id', 'organization_code',
      'organization_name', 'adviser_id', 'adviser_name', 'adviser_email', 'endorsed_by',
      'endorsed_at', 'takedown_by', 'takedown_at', 'takedown_reason',
      'rejection_reason', 'created_at', 'updated_at', 'deleted_at'
    ]]);
    const verifiedDisplayViewDefinition = (await client.query(
      "SELECT pg_get_viewdef('public.v_display_screen_announcements'::regclass, true) AS definition"
    )).rows[0].definition || '';
    if (Number(viewShape.rows[0].count) !== 45
        || !/display_status(?:::text)?\s*=\s*'approved'/i.test(verifiedDisplayViewDefinition)
        || /\bor\b[\s\S]{0,160}\bpublish_status\s*=\s*'published'/i.test(verifiedDisplayViewDefinition)) {
      throw new Error('Assertion failed: announcement views do not match the API contract or approved-only display lifecycle.');
    }

    // Assertion 7: Verify audit_logs table exists
    const auditRes = await client.query("SELECT to_regclass('public.audit_logs') IS NOT NULL AS exists");
    console.log(`  Assertion 7 (audit_logs table exists): ${auditRes.rows[0].exists}`);
    if (!auditRes.rows[0].exists) {
      throw new Error('Assertion failed: audit_logs table was not created');
    }

    // Assertion 8: Verify the redundant announcements.created_by column is gone and
    // author_id is the sole, FK-enforced author reference (migration 007)
    const colRes = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'announcements' AND column_name = 'created_by'
    `);
    console.log(`  Assertion 8 (announcements.created_by dropped): ${colRes.rows.length === 0}`);
    if (colRes.rows.length > 0) {
      throw new Error('Assertion failed: announcements.created_by still exists, expected it dropped by migration 007');
    }
    const authorFkRes = await client.query(`
      SELECT confrelid::regclass::text AS ref_table
      FROM pg_constraint
      WHERE conname = 'announcements_author_id_fkey'
    `);
    const authorRefTable = authorFkRes.rows[0]?.ref_table;
    console.log(`  Assertion 8b (announcements.author_id references): ${authorRefTable} (expected: users)`);
    if (authorRefTable !== 'users') {
      throw new Error(`Assertion failed: announcements_author_id_fkey points to ${authorRefTable}, expected 'users'`);
    }

    // Assertion 9: Verify action_tokens table exists for Phase 3b
    const tokenRes = await client.query("SELECT to_regclass('public.action_tokens') IS NOT NULL AS exists");
    console.log(`  Assertion 9 (action_tokens table exists): ${tokenRes.rows[0].exists}`);
    if (!tokenRes.rows[0].exists) {
      throw new Error('Assertion failed: action_tokens table was not created');
    }

    // Assertion 10: Verify users.organization_id column exists
    const orgColRes = await client.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'users' AND column_name = 'organization_id'
    `);
    console.log(`  Assertion 10 (users.organization_id exists): ${orgColRes.rows.length === 1}`);
    if (orgColRes.rows.length !== 1) {
      throw new Error('Assertion failed: users.organization_id column was not created');
    }

    console.log('✨ Schema migration completed successfully; all structural assertions passed.');

    const adminRes = await client.query(`
      SELECT count(*) AS count
      FROM users
      WHERE status = 'active'
        AND scope_code = 'ALL'
        AND can_manage_users = TRUE
    `);
    const activeCampusAdminCount = Number.parseInt(adminRes.rows[0].count, 10);

    if (activeCampusAdminCount === 0) {
      console.warn('⚠️  Deployment readiness: NOT READY — no active campus-wide administrator exists. Provision an authorized administrator through the approved institutional process; no accounts or permissions were changed.');
    } else {
      console.log(`✅ Deployment readiness: READY — ${activeCampusAdminCount} active campus-wide administrator(s) found.`);
    }

    return {
      schemaMigrated: true,
      deploymentReady: activeCampusAdminCount > 0,
      activeCampusAdminCount
    };
  } catch (err) {
    console.error('❌ Schema migration or structural verification failed:', err);
    throw err;
  } finally {
    if (migrationLockAcquired) {
      await client.query('SELECT pg_advisory_unlock($1::bigint)', [MIGRATION_ADVISORY_LOCK_KEY]).catch(() => {});
    }
    client.release();
  }
}

// If executed directly via node backend/src/config/migrate.js
const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isDirectExecution) {
  runMigration()
    .then(async () => {
      await pool.end();
      process.exit(0);
    })
    .catch(async () => {
      await pool.end();
      process.exit(1);
    });
}
