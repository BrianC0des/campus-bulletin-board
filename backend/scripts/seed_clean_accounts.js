import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { hasDeploymentMarker } from '../src/utils/runtimeGuards.js';

const { Pool } = pg;

const DEVELOPMENT_DATABASE_NAME = /(?:^|[_-])(?:dev|development|local)(?:[_-]|$)/i;
const LOCAL_DATABASE_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

export function assertDevelopmentSeedOptIn() {
  if (hasDeploymentMarker()) {
    throw new Error('seed_clean_accounts.js is disabled on hosted or deployed environments.');
  }
  if (process.env.NODE_ENV !== 'development') {
    throw new Error('seed_clean_accounts.js is development-only; NODE_ENV must be development.');
  }
  if (process.env.ALLOW_CLEAN_ACCOUNT_SEED !== 'true') {
    throw new Error('Set ALLOW_CLEAN_ACCOUNT_SEED=true to explicitly opt in to development account provisioning.');
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('Refusing to seed: DATABASE_URL must explicitly identify a disposable local development database.');
  }
  let databaseUrl;
  try {
    databaseUrl = new URL(connectionString);
  } catch {
    throw new Error('Refusing to seed: DATABASE_URL is not a valid PostgreSQL URL.');
  }

  const databaseName = decodeURIComponent(databaseUrl.pathname.slice(1));
  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol) ||
      !LOCAL_DATABASE_HOSTS.has(databaseUrl.hostname) ||
      !DEVELOPMENT_DATABASE_NAME.test(databaseName)) {
    throw new Error('Refusing to seed: target must be a local PostgreSQL database with a dev/development/local name.');
  }

  const password = process.env.SEED_DEFAULT_PASSWORD;
  if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') < 16 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('SEED_DEFAULT_PASSWORD must be explicitly provided and contain 16 to 72 bytes.');
  }

  return databaseName;
}

async function seedCleanAccounts() {
  const expectedDatabase = assertDevelopmentSeedOptIn();
  console.log('--- Provisioning development-only institutional accounts ---');

  const accounts = [
    {
      id: randomUUID(),
      email: 'admin@wmsu.edu.ph',
      full_name: 'Lead Campus Administrator',
      scope_code: 'ALL',
      can_submit: true,
      can_publish: true,
      can_manage_displays: true,
      can_manage_users: true,
      can_manage_facebook: true,
      status: 'active',
      department: 'Campus-Wide',
      position: 'Head Systems Administrator',
    },
    {
      id: randomUUID(),
      email: 'ccs.admin@wmsu.edu.ph',
      full_name: 'CCS Scope Coordinator',
      scope_code: 'CCS',
      can_submit: true,
      can_publish: true,
      can_manage_displays: true,
      can_manage_users: true,
      can_manage_facebook: true,
      status: 'active',
      department: 'CCS',
      position: 'College Coordinator',
    },
    {
      id: randomUUID(),
      email: 'coe.admin@wmsu.edu.ph',
      full_name: 'COE Scope Coordinator',
      scope_code: 'COE',
      can_submit: true,
      can_publish: true,
      can_manage_displays: true,
      can_manage_users: true,
      can_manage_facebook: false,
      status: 'active',
      department: 'COE',
      position: 'College Coordinator',
    },
    {
      id: randomUUID(),
      email: 'adviser.ccs@wmsu.edu.ph',
      full_name: 'Prof. Manuel Roxas (CSS Adviser)',
      scope_code: 'CCS',
      can_submit: true,
      can_publish: true,
      can_manage_displays: false,
      can_manage_users: false,
      can_manage_facebook: false,
      status: 'active',
      department: 'CCS',
      position: 'Faculty Adviser on Record',
    },
    {
      id: randomUUID(),
      email: 'css.officer@wmsu.edu.ph',
      full_name: 'Computer Science Society President',
      scope_code: 'CCS',
      can_submit: true,
      can_publish: false,
      can_manage_displays: false,
      can_manage_users: false,
      can_manage_facebook: false,
      status: 'active',
      department: 'CCS',
      position: 'Student Organization Officer',
    },
    {
      id: randomUUID(),
      email: 'tech.assistant@wmsu.edu.ph',
      full_name: 'Display Hardware Assistant',
      scope_code: 'ALL',
      can_submit: false,
      can_publish: false,
      can_manage_displays: true,
      can_manage_users: false,
      can_manage_facebook: false,
      status: 'active',
      department: 'Campus-Wide',
      position: 'AV Hardware Technician',
    },
    {
      id: randomUUID(),
      email: 'applicant@wmsu.edu.ph',
      full_name: 'Dr. Maria Santos (New Faculty)',
      scope_code: 'CCS',
      can_submit: true,
      can_publish: false,
      can_manage_displays: false,
      can_manage_users: false,
      can_manage_facebook: false,
      status: 'pending',
      department: 'CCS',
      position: 'Instructor',
    },
  ];

  const passwordHash = await bcrypt.hash(process.env.SEED_DEFAULT_PASSWORD, 10);
  // Construct a pool only after the explicit target guard; never inherit db.js's campus_bulletin fallback.
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 2000 });
  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const target = await client.query(`
      SELECT
        current_database() AS database_name,
        host(inet_server_addr()) AS server_address
    `);
    const state = target.rows[0];

    // These checks only establish that the configured endpoint and PostgreSQL's
    // reported server address look local. SSH tunnels, port forwarding, and proxies
    // can make a remote database appear to be loopback; this is not proof of locality.
    if (state.database_name !== expectedDatabase ||
        !state.server_address || !new Set(['127.0.0.1', '::1']).has(state.server_address)) {
      throw new Error('Refusing to seed: connected PostgreSQL server/database does not match the explicitly configured local-looking development target.');
    }

    const tablePresence = await client.query(`
      SELECT
        to_regclass('public.users') IS NOT NULL AS has_users,
        to_regclass('public.announcements') IS NOT NULL AS has_announcements,
        to_regclass('public.displays') IS NOT NULL AS has_displays,
        to_regclass('public.display_credentials') IS NOT NULL AS has_display_credentials,
        to_regclass('public.administrator_profiles') IS NOT NULL AS has_legacy_profiles,
        to_regclass('public.schema_migrations') IS NOT NULL AS has_migration_ledger,
        to_regclass('public.student_organizations') IS NOT NULL AS has_student_organizations
    `);
    const tables = tablePresence.rows[0];
    if (!tables.has_users || !tables.has_announcements || !tables.has_displays) {
      throw new Error('Refusing to seed: required users, announcements, or displays tables are missing. Initialize the disposable development schema first.');
    }

    const populatedTables = [];
    const countTargets = [
      ['users', 'has_users'],
      ['announcements', 'has_announcements'],
      ['displays', 'has_displays'],
      ['display_credentials', 'has_display_credentials'],
      ['administrator_profiles', 'has_legacy_profiles'],
      ['schema_migrations', 'has_migration_ledger'],
    ];
    for (const [tableName, presenceKey] of countTargets) {
      if (!tables[presenceKey]) continue;
      const countResult = await client.query(`SELECT count(*)::int AS count FROM ${tableName}`);
      const count = Number(countResult.rows[0].count);
      if (count > 0) populatedTables.push([tableName, count]);
    }

    if (populatedTables.length > 0) {
      throw new Error(`Refusing to seed a database with existing account, content, legacy, or migration data. Non-empty tables: ${populatedTables.map(([name, count]) => `${name}=${count}`).join(', ')}. Existing users and announcement authorship are never deleted or rewritten.`);
    }

    if (tables.has_student_organizations) {
      const cssOrg = (await client.query(
        "SELECT adviser_id, adviser_name, adviser_email FROM student_organizations WHERE code = 'CSS'"
      )).rows[0];
      if (cssOrg && (
        cssOrg.adviser_id !== null ||
        cssOrg.adviser_name !== 'Prof. Adviser CCS' ||
        cssOrg.adviser_email !== 'adviser.ccs@wmsu.edu.ph'
      )) {
        throw new Error('Refusing to seed: the CSS adviser record has customized values. Existing organization/adviser data must not be overwritten.');
      }
    }

    for (const account of accounts) {
      await client.query(
        `INSERT INTO users (
           id, email, password_hash, full_name, department, position, scope_code,
           can_submit, can_publish, can_manage_displays, can_manage_users,
           can_manage_facebook, must_change_password, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, TRUE, $13)`,
        [
          account.id,
          account.email,
          passwordHash,
          account.full_name,
          account.department,
          account.position,
          account.scope_code,
          account.can_submit,
          account.can_publish,
          account.can_manage_displays,
          account.can_manage_users,
          account.can_manage_facebook,
          account.status,
        ],
      );
    }

    await client.query('COMMIT');
    console.log(`Provisioned ${accounts.length} development accounts. Every account must change its password at first login.`);
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Development account provisioning refused or failed:', err.message);
    throw err;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  seedCleanAccounts().catch(() => process.exit(1));
}
