import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import pg from 'pg';

const { Client } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(backendDir, '..');
const legacySchema = fs.readFileSync(path.join(__dirname, 'fixtures/legacy_pre_3nf_schema.sql'), 'utf8');
const currentSchema = fs.readFileSync(path.join(repoDir, 'database/schema.sql'), 'utf8');
const adminUrl = process.env.PASKIL_MIGRATION_SAFETY_TEST_DATABASE_URL;

if (!adminUrl) {
  throw new Error('Set PASKIL_MIGRATION_SAFETY_TEST_DATABASE_URL to a disposable local PostgreSQL admin database (for example postgres://localhost/postgres). No default database is used.');
}

const adminParsed = new URL(adminUrl);
const adminDbName = decodeURIComponent(adminParsed.pathname.replace(/^\//, ''));
assert.ok(['localhost', '127.0.0.1', '::1'].includes(adminParsed.hostname), 'Migration safety tests are restricted to local PostgreSQL.');
assert.ok(['postgres', 'template1'].includes(adminDbName), 'Admin URL must target the local postgres or template1 maintenance database.');

const adminClient = new Client({ connectionString: adminUrl });
const createdDatabases = [];
let serial = 0;

function databaseUrl(databaseName) {
  const parsed = new URL(adminUrl);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

async function createDatabase(label, schemaSql) {
  const name = `paskil_migration_safety_${process.pid}_${++serial}_${label}`;
  await adminClient.query(`CREATE DATABASE "${name}"`);
  createdDatabases.push(name);
  const client = new Client({ connectionString: databaseUrl(name) });
  await client.connect();
  if (schemaSql) await client.query(schemaSql);
  return { name, client, url: databaseUrl(name) };
}

async function createLegacyDatabase(label) {
  return createDatabase(label, legacySchema);
}

async function closeDatabase(db) {
  if (db?.client) {
    await db.client.end();
    db.client = null;
  }
}

function runMigration(url) {
  const result = spawnSync(process.execPath, ['src/config/migrate.js'], {
    cwd: backendDir,
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: url, NODE_ENV: 'test' },
    maxBuffer: 8 * 1024 * 1024,
  });
  return { ...result, output: `${result.stdout || ''}\n${result.stderr || ''}` };
}

function runSeed(url) {
  return spawnSync(process.execPath, ['scripts/seed_clean_accounts.js'], {
    cwd: backendDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      DATABASE_URL: url,
      NODE_ENV: 'test',
      PASKIL_DEMO_SEED: 'true',
    },
    maxBuffer: 4 * 1024 * 1024,
  });
}

async function addCollege(client) {
  await client.query(
    "INSERT INTO colleges (code, name, category) VALUES ('CCS', 'College of Computing Studies', 'Academic Colleges'), ('REGISTRAR', 'University Registrar', 'Administrative Offices')"
  );
}

async function addAdmin(client, {
  id, email, role = 'admin', status = 'active', hash,
  college = 'ALL', allowedColleges = [],
}) {
  await client.query(
    `INSERT INTO administrator_profiles
       (id, email, password_hash, full_name, role, department, position, college, allowed_colleges, status)
     VALUES ($1, $2, $3, $4, $5, 'IT', 'Fixture role', $6, $7, $8)`,
    [id, email, hash, `Fixture ${role}`, role, college, allowedColleges, status]
  );
}

async function addAnnouncementAndAssignment(client, authorId, actorId, announcementId) {
  await client.query(
    `INSERT INTO displays (id, name, location, department, is_paired)
     VALUES ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Fixture display', 'Fixture location', 'CCS', TRUE)`
  );
  await client.query(
    `INSERT INTO announcements
       (id, title, body, publish_status, starts_at, ends_at, target_college, created_by)
     VALUES ($1, 'Fixture announcement', 'Keep attribution', 'published',
             NOW() - INTERVAL '1 day', NOW() + INTERVAL '1 day', 'CCS', $2)`,
    [announcementId, authorId]
  );
  await client.query(
    `INSERT INTO announcement_displays (announcement_id, display_id, assigned_by)
     VALUES ($1, 'cccccccc-cccc-cccc-cccc-cccccccccccc', $2)`,
    [announcementId, actorId]
  );
}

async function testNonDemoAndMultipleLeadPreservation() {
  const db = await createLegacyDatabase('multiple_leads');
  try {
    await addCollege(db.client);
    const lead1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const lead2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const regular = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
    const announcement = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    await addAdmin(db.client, { id: lead1, email: 'it.director@wmsu.edu.ph', role: 'lead_admin', hash: 'hash-lead-1' });
    await addAdmin(db.client, { id: lead2, email: 'campus.ops@wmsu.edu.ph', role: 'lead_admin', hash: 'hash-lead-2' });
    await addAdmin(db.client, {
      id: regular, email: 'registrar.admin@wmsu.edu.ph', status: 'disabled', hash: 'hash-regular',
      college: 'CCS', allowedColleges: ['CCS', 'COE'],
    });
    await addAnnouncementAndAssignment(db.client, lead1, regular, announcement);

    const migration = runMigration(db.url);
    assert.equal(migration.status, 0, migration.output);
    assert.match(migration.output, /2 active campus-wide administrator\(s\) found/);

    const users = (await db.client.query(
      'SELECT id, email, password_hash, status FROM users ORDER BY id'
    )).rows;
    assert.equal(users.length, 3);
    assert.deepEqual(users.map((u) => [u.id, u.email, u.password_hash, u.status]), [
      [lead1, 'it.director@wmsu.edu.ph', 'hash-lead-1', 'active'],
      [lead2, 'campus.ops@wmsu.edu.ph', 'hash-lead-2', 'active'],
      [regular, 'registrar.admin@wmsu.edu.ph', 'hash-regular', 'disabled'],
    ].sort((a, b) => a[0].localeCompare(b[0])));

    // Preserve the known explicit unit mapping; unknown values are tested as a migration failure below.
    const scopeRows = (await db.client.query(
      'SELECT id, scope_code, can_publish, can_manage_displays, can_manage_users, can_manage_facebook FROM users WHERE id = $1',
      [regular]
    )).rows;
    const migratedRegular = scopeRows[0];
    assert.equal(migratedRegular.scope_code, 'CCS');
    assert.equal(migratedRegular.can_publish, true);
    assert.equal(migratedRegular.can_manage_displays, true);
    assert.equal(migratedRegular.can_manage_facebook, true);
    assert.equal(migratedRegular.can_manage_users, false);

    const attribution = (await db.client.query(
      `SELECT a.author_id, ad.assigned_by
       FROM announcements a JOIN announcement_displays ad ON ad.announcement_id = a.id
       WHERE a.id = $1`,
      [announcement]
    )).rows[0];
    assert.equal(attribution.author_id, lead1);
    assert.equal(attribution.assigned_by, regular);

    const before = (await db.client.query(
      'SELECT id, email, password_hash, status FROM users ORDER BY id'
    )).rows;
    const beforeAttribution = (await db.client.query(
      `SELECT a.id, a.author_id, ad.assigned_by
       FROM announcements a JOIN announcement_displays ad ON ad.announcement_id = a.id
       WHERE a.id = $1`,
      [announcement]
    )).rows;
    const seed = runSeed(db.url);
    assert.notEqual(seed.status, 0, seed.stdout);
    assert.match(seed.stdout + seed.stderr, /Refusing destructive demo seed/);
    const after = (await db.client.query(
      'SELECT id, email, password_hash, status FROM users ORDER BY id'
    )).rows;
    const afterAttribution = (await db.client.query(
      `SELECT a.id, a.author_id, ad.assigned_by
       FROM announcements a JOIN announcement_displays ad ON ad.announcement_id = a.id
       WHERE a.id = $1`,
      [announcement]
    )).rows;
    assert.deepEqual(after, before, 'seed refusal must preserve all existing user rows');
    assert.deepEqual(afterAttribution, beforeAttribution, 'seed refusal must preserve announcement authors and assignment actors');
  } finally {
    await closeDatabase(db);
  }
}

async function testNoLegacyAdministratorsAndRerun() {
  const db = await createLegacyDatabase('no_admins');
  try {
    await addCollege(db.client);
    const first = runMigration(db.url);
    assert.equal(first.status, 0, first.output);
    assert.match(first.output, /Schema migration completed successfully/);
    assert.match(first.output, /Deployment readiness: NOT READY — no active campus-wide administrator exists/);

    const second = runMigration(db.url);
    assert.equal(second.status, 0, second.output);
    assert.match(second.output, /already applied .*skipping/);
    assert.match(second.output, /Schema migration completed successfully/);
    assert.doesNotMatch(second.output, /Migration failed|expected 1 admin@wmsu.edu.ph/);

    const ledger = await db.client.query('SELECT count(*) FROM schema_migrations');
    assert.equal(Number(ledger.rows[0].count), 13);
    const phase2Ledger = await db.client.query(
      "SELECT name FROM schema_migrations WHERE name = ANY($1::text[]) ORDER BY name",
      [['012_must_change_password.sql', '013_display_auth.sql']]
    );
    assert.deepEqual(phase2Ledger.rows.map((row) => row.name), [
      '012_must_change_password.sql', '013_display_auth.sql',
    ]);
    const users = await db.client.query('SELECT count(*) FROM users');
    assert.equal(Number(users.rows[0].count), 0);
  } finally {
    await closeDatabase(db);
  }
}

async function testRegularAdministratorsWithoutLead() {
  const db = await createLegacyDatabase('regular_only');
  try {
    await addCollege(db.client);
    await addAdmin(db.client, {
      id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
      email: 'unit.admin@wmsu.edu.ph',
      role: 'admin',
      hash: 'hash-unit-admin',
    });
    const result = runMigration(db.url);
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Deployment readiness: NOT READY — no active campus-wide administrator exists/);
    const user = (await db.client.query('SELECT email, can_manage_users, scope_code FROM users')).rows[0];
    assert.equal(user.email, 'unit.admin@wmsu.edu.ph');
    assert.equal(user.can_manage_users, false);
    assert.equal(user.scope_code, 'ALL');
  } finally {
    await closeDatabase(db);
  }
}

async function testFreshDemoInitializationStillWorks() {
  const db = await createDatabase('fresh_demo', currentSchema);
  try {
    const seed = runSeed(db.url);
    assert.equal(seed.status, 0, seed.stdout + seed.stderr);
    const accounts = await db.client.query('SELECT count(*) FROM users');
    assert.equal(Number(accounts.rows[0].count), 7);
    await db.client.query("DELETE FROM org_units WHERE code = 'USC'");

    const migration = runMigration(db.url);
    assert.equal(migration.status, 0, migration.output);
    assert.match(migration.output, /Schema migration completed successfully/);
    assert.match(migration.output, /Recorded structurally verified legacy migration 001_overhaul_3nf\.sql/);
    const seededScopes = await db.client.query('SELECT count(*) FROM org_units');
    assert.equal(Number(seededScopes.rows[0].count), 15, 'missing required org_units must be restored before migration inference');
    assert.match(migration.output, /1 active campus-wide administrator\(s\) found/);
  } finally {
    await closeDatabase(db);
  }
}

async function testDemoSeedRefusesCustomizedOrganizationData() {
  const db = await createDatabase('custom_org_seed_refusal', currentSchema);
  try {
    await db.client.query(
      "UPDATE student_organizations SET adviser_name = 'Institutional Adviser', adviser_email = 'adviser@institution.example' WHERE code = 'CSS'"
    );
    const before = (await db.client.query(
      "SELECT adviser_id, adviser_name, adviser_email FROM student_organizations WHERE code = 'CSS'"
    )).rows;
    const seed = runSeed(db.url);
    assert.notEqual(seed.status, 0);
    assert.match(seed.stdout + seed.stderr, /customized values/);
    const after = (await db.client.query(
      "SELECT adviser_id, adviser_name, adviser_email FROM student_organizations WHERE code = 'CSS'"
    )).rows;
    assert.deepEqual(after, before);
    const users = await db.client.query('SELECT count(*) FROM users');
    assert.equal(Number(users.rows[0].count), 0);
  } finally {
    await closeDatabase(db);
  }
}

async function testOrphanedAuthorFailsSafely() {
  const db = await createLegacyDatabase('orphan_author');
  try {
    await addCollege(db.client);
    const lead = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const orphanAnnouncement = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    await addAdmin(db.client, { id: lead, email: 'director@wmsu.edu.ph', role: 'lead_admin', hash: 'hash-director' });
    await db.client.query('ALTER TABLE announcements DROP CONSTRAINT announcements_created_by_fkey');
    await db.client.query(
      `INSERT INTO announcements
         (id, title, body, publish_status, starts_at, ends_at, target_college, created_by)
       VALUES ($1, 'Orphan author', 'Must not be reassigned', 'published',
               NOW() - INTERVAL '1 day', NOW() + INTERVAL '1 day', 'CCS',
               'ffffffff-ffff-ffff-ffff-ffffffffffff')`,
      [orphanAnnouncement]
    );

    const result = runMigration(db.url);
    assert.notEqual(result.status, 0);
    assert.match(result.output, new RegExp(orphanAnnouncement));
    assert.match(result.output, /cannot preserve announcement authorship/i);
    const usersTable = await db.client.query("SELECT to_regclass('public.users') AS users_table");
    assert.equal(usersTable.rows[0].users_table, null, 'failed migration 001 must roll back its schema/data changes');
    const ledger = await db.client.query(
      "SELECT count(*) FROM schema_migrations WHERE name = '001_overhaul_3nf.sql'"
    );
    assert.equal(Number(ledger.rows[0].count), 0);
  } finally {
    await closeDatabase(db);
  }
}

async function testUnresolvedScopesFailSafely() {
  const cases = [
    {
      label: 'unknown_admin_scope',
      expected: /cannot map administrator scopes/i,
      setup: async (client) => addAdmin(client, {
        id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
        email: 'unknown.scope@wmsu.edu.ph',
        college: 'UNLISTED_UNIT',
        hash: 'hash-unknown',
      }),
    },
    {
      label: 'unknown_display_scope',
      expected: /cannot map display scopes/i,
      setup: async (client) => client.query(
        `INSERT INTO displays (id, name, location, department, is_paired)
         VALUES ('cccccccc-cccc-cccc-cccc-cccccccccccc', 'Unknown scope display', 'Fixture', 'UNLISTED_UNIT', TRUE)`
      ),
    },
    {
      label: 'unknown_announcement_scope',
      expected: /cannot map announcement target scopes/i,
      setup: async (client) => client.query(
        `INSERT INTO announcements
           (id, title, publish_status, starts_at, ends_at, target_college, created_by)
         VALUES ('dddddddd-dddd-dddd-dddd-dddddddddddd', 'Unknown target', 'published',
                 NOW() - INTERVAL '1 day', NOW() + INTERVAL '1 day', 'UNLISTED_UNIT',
                 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')`
      ),
    },
  ];

  for (const scenario of cases) {
    const db = await createLegacyDatabase(scenario.label);
    try {
      await addCollege(db.client);
      await addAdmin(db.client, {
        id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        email: 'director@wmsu.edu.ph',
        role: 'lead_admin',
        hash: 'hash-director',
      });
      await scenario.setup(db.client);
      const result = runMigration(db.url);
      assert.notEqual(result.status, 0, result.output);
      assert.match(result.output, scenario.expected);
    } finally {
      await closeDatabase(db);
    }
  }
}

async function main() {
  await adminClient.connect();
  try {
    await testNonDemoAndMultipleLeadPreservation();
    await testNoLegacyAdministratorsAndRerun();
    await testRegularAdministratorsWithoutLead();
    await testFreshDemoInitializationStillWorks();
    await testDemoSeedRefusesCustomizedOrganizationData();
    await testOrphanedAuthorFailsSafely();
    await testUnresolvedScopesFailSafely();
    console.log('PASS migration safety integration tests (9 scenarios; unresolved scopes and authorship preservation included)');
  } finally {
    for (const name of createdDatabases.reverse()) {
      await adminClient.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
    await adminClient.end();
  }
}

main().catch(async (error) => {
  console.error(error);
  try {
    for (const name of createdDatabases.reverse()) {
      await adminClient.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    }
    await adminClient.end();
  } catch {}
  process.exitCode = 1;
});
