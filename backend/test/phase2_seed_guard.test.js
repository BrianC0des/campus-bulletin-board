import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertDevelopmentSeedOptIn } from '../scripts/seed_clean_accounts.js';

const keys = [
  'NODE_ENV',
  'ALLOW_CLEAN_ACCOUNT_SEED',
  'DATABASE_URL',
  'SEED_DEFAULT_PASSWORD',
  'DEPLOYMENT_ENV',
  'APP_ENV',
  'K_SERVICE',
  'K_REVISION',
  'VERCEL',
  'VERCEL_ENV',
  'NETLIFY',
  'CF_PAGES',
  'AWS_LAMBDA_FUNCTION_NAME',
  'AWS_EXECUTION_ENV',
  'DYNO',
  'FLY_APP_NAME',
  'RAILWAY_ENVIRONMENT',
  'RENDER',
  'HEROKU_APP_NAME',
];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

function restoreEnvironment() {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
}

try {
  process.env.NODE_ENV = 'production';
  process.env.ALLOW_CLEAN_ACCOUNT_SEED = 'true';
  assert.throws(() => assertDevelopmentSeedOptIn(), /development-only/,
    'Production must never be eligible for clean account provisioning');

  process.env.NODE_ENV = 'development';
  delete process.env.ALLOW_CLEAN_ACCOUNT_SEED;
  assert.throws(() => assertDevelopmentSeedOptIn(), /explicitly opt in/,
    'Development mode alone must not authorize clean account provisioning');

  process.env.ALLOW_CLEAN_ACCOUNT_SEED = 'true';
  process.env.DATABASE_URL = 'postgres://devchan@db.example.com:5432/paskil_dev';
  assert.throws(() => assertDevelopmentSeedOptIn(), /local PostgreSQL/,
    'Remote database hosts must be rejected');

  process.env.DATABASE_URL = 'postgres://devchan@localhost:5432/campus_bulletin';
  assert.throws(() => assertDevelopmentSeedOptIn(), /dev\/development\/local name/,
    'A database without an explicit development name must be rejected');

  process.env.DATABASE_URL = 'postgres://devchan@localhost:5432/paskil_dev';
  delete process.env.SEED_DEFAULT_PASSWORD;
  assert.throws(() => assertDevelopmentSeedOptIn(), /must be explicitly provided/,
    'A known or implicit administrator password must never be used');
  process.env.SEED_DEFAULT_PASSWORD = 'local-only-test-password';
  assert.equal(assertDevelopmentSeedOptIn(), 'paskil_dev');

  delete process.env.DATABASE_URL;
  assert.throws(() => assertDevelopmentSeedOptIn(), /DATABASE_URL must explicitly identify/,
    'The seed script must never fall back to campus_bulletin or another implicit database');
  process.env.DATABASE_URL = 'postgres://devchan@localhost:5432/paskil_dev';

  process.env.VERCEL = '1';
  assert.throws(() => assertDevelopmentSeedOptIn(), /hosted or deployed/,
    'Hosted deployment markers must override all seed opt-ins');

  delete process.env.VERCEL;
  process.env.DEPLOYMENT_ENV = 'campus';
  process.env.APP_ENV = 'production';
  assert.throws(() => assertDevelopmentSeedOptIn(), /hosted or deployed/,
    'APP_ENV=production must not be hidden by DEPLOYMENT_ENV=campus');
  process.env.DEPLOYMENT_ENV = 'production';
  process.env.APP_ENV = 'development';
  assert.throws(() => assertDevelopmentSeedOptIn(), /hosted or deployed/,
    'DEPLOYMENT_ENV=production must not be hidden by APP_ENV=development');

  const seedSource = readFileSync(new URL('../scripts/seed_clean_accounts.js', import.meta.url), 'utf8');
  assert.doesNotMatch(seedSource, /UPDATE\\s+announcements|SET\\s+author_id/i,
    'Development account provisioning must never reassign announcement authorship');
  assert.doesNotMatch(seedSource, /admin123|11111111-1111-1111-1111-111111111111/,
    'Seeded administrator credentials and IDs must not use known defaults');
  assert.equal(seedSource.includes('src/config/db.js'), false,
    "The seed script must not inherit the application's campus_bulletin database fallback");

  const migrationSource = readFileSync(new URL('../../database/migrations/001_overhaul_3nf.sql', import.meta.url), 'utf8');
  assert.equal(migrationSource.includes('SET author_id = (SELECT id FROM users WHERE email'), false,
    'Legacy migration must not attribute orphaned announcements to the lead administrator');
  assert.match(migrationSource, /cannot preserve announcement authorship/i,
    'Unresolved authorship must abort migration rather than invent an author');

  console.log('✓ Seed guards: explicit DB/password, deployed runtime, remote target, and authorship safety fail closed.');
} finally {
  restoreEnvironment();
}
