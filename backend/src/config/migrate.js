import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { pool } from './db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, '../../../backend/.env') });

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
    { file: '012_must_change_password.sql', name: 'Fix 18.7: Forced First-Login Password Change' }
  ];

  const client = await pool.connect();
  try {
    // Ledger: each migration file runs exactly once. Re-running 001 overwrites users from the legacy table.
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    const ledgerRes = await client.query('SELECT name FROM schema_migrations');
    if (ledgerRes.rows.length === 0) {
      // Database migrated before the ledger existed: record what is already in place
      const state = await client.query(
        `SELECT to_regclass('public.users') IS NOT NULL AS m001,
                EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_name = 'announcements' AND column_name = 'takedown_by') AS m002`
      );
      for (const [file, done] of [
        ['001_overhaul_3nf.sql', state.rows[0].m001],
        ['002_takedown_and_audit.sql', state.rows[0].m002]
      ]) {
        if (done) {
          await client.query('INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [file]);
          ledgerRes.rows.push({ name: file });
        }
      }
    }
    const applied = new Set(ledgerRes.rows.map((r) => r.name));

    for (const m of migrations) {
      if (applied.has(m.file)) {
        console.log(`  ⏭  ${m.name} already applied (${m.file}), skipping.`);
        continue;
      }
      const migrationPath = path.resolve(__dirname, `../../../database/migrations/${m.file}`);
      if (!fs.existsSync(migrationPath)) {
        throw new Error(`Migration file not found at: ${migrationPath}`);
      }
      console.log(`  Executing ${m.name} (${m.file})...`);
      const sql = fs.readFileSync(migrationPath, 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT DO NOTHING', [m.file]);
      console.log(`  ✅ ${m.name} applied successfully.`);
    }

    // Run verification assertions
    console.log('🔍 Running Database Verification Assertions...');

    // Assertion 1: admin@wmsu.edu.ph exists in users
    const adminRes = await client.query("SELECT count(*) AS count FROM users WHERE email = 'admin@wmsu.edu.ph'");
    const adminCount = parseInt(adminRes.rows[0].count, 10);
    console.log(`  Assertion 1 (admin@wmsu.edu.ph count): ${adminCount} (expected: 1)`);
    if (adminCount !== 1) {
      throw new Error(`Assertion failed: expected 1 admin@wmsu.edu.ph user, got ${adminCount}`);
    }

    // Assertion 2: org_units count >= 10
    const orgRes = await client.query('SELECT count(*) AS count FROM org_units');
    const orgCount = parseInt(orgRes.rows[0].count, 10);
    console.log(`  Assertion 2 (org_units count): ${orgCount} (expected: >= 10)`);
    if (orgCount < 10) {
      throw new Error(`Assertion failed: expected >= 10 org_units, got ${orgCount}`);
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

    console.log('✨ All migration assertions passed successfully!');
    return true;
  } catch (err) {
    console.error('❌ Migration failed:', err);
    throw err;
  } finally {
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
