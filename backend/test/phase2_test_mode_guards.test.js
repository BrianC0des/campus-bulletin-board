import assert from 'node:assert/strict';
import {
  assertAuthConfig,
  isDevMailboxEnabled,
  isExplicitTestRuntime,
  resolveUserId,
} from '../src/middleware/auth.js';

const managedKeys = [
  'NODE_ENV',
  'PASKIL_ENABLE_TEST_MODE',
  'PASKIL_ENABLE_DEV_MAILBOX',
  'AUTH_SECRET',
  'DEPLOYMENT_ENV',
  'APP_ENV',
  'VERCEL_ENV',
  'K_SERVICE',
  'K_REVISION',
  'VERCEL',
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
const original = Object.fromEntries(managedKeys.map((key) => [key, process.env[key]]));

function restoreEnvironment() {
  for (const key of managedKeys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
}

try {
  process.env.NODE_ENV = 'test';
  process.env.AUTH_SECRET = '';
  delete process.env.PASKIL_ENABLE_TEST_MODE;
  assert.equal(isExplicitTestRuntime(), false, 'NODE_ENV=test alone must not enable test mode');
  assert.equal(resolveUserId({ headers: { 'x-user-id': '11111111-1111-1111-1111-111111111111' } }), null,
    'Caller-supplied x-user-id must be ignored without explicit test-mode opt-in');
  assert.equal(isDevMailboxEnabled(), false, 'The test mailbox must remain disabled without explicit test-mode opt-in');
  assert.throws(() => assertAuthConfig(), /AUTH_SECRET must be set/,
    'A process accidentally deployed with NODE_ENV=test must still require a real signing secret');

  process.env.PASKIL_ENABLE_TEST_MODE = 'true';
  assert.equal(isExplicitTestRuntime(), true, 'The explicit test-mode opt-in enables isolated tests');
  assert.equal(resolveUserId({ headers: { 'x-user-id': '11111111-1111-1111-1111-111111111111' } }),
    '11111111-1111-1111-1111-111111111111');

  process.env.VERCEL = '1';
  assert.equal(isExplicitTestRuntime(), false, 'Known hosted deployment markers must disable test mode');
  assert.equal(resolveUserId({ headers: { 'x-user-id': '11111111-1111-1111-1111-111111111111' } }), null);
  assert.equal(isDevMailboxEnabled(), false, 'Known hosted deployment markers must disable the test mailbox');
  delete process.env.VERCEL;

  process.env.APP_ENV = 'production';
  process.env.DEPLOYMENT_ENV = 'campus';
  assert.equal(isExplicitTestRuntime(), false,
    'APP_ENV=production must block test identity even when DEPLOYMENT_ENV contains a non-production label');
  assert.equal(resolveUserId({ headers: { 'x-user-id': '11111111-1111-1111-1111-111111111111' } }), null);
  process.env.APP_ENV = 'test';
  process.env.DEPLOYMENT_ENV = 'production';
  assert.equal(isExplicitTestRuntime(), false,
    'DEPLOYMENT_ENV=production must block test identity even when APP_ENV contains a non-production label');
  process.env.DEPLOYMENT_ENV = '';
  process.env.VERCEL_ENV = 'preview';
  assert.equal(isExplicitTestRuntime(), false, 'Preview deployments must never enable test identity');
  delete process.env.VERCEL_ENV;
  delete process.env.APP_ENV;
  delete process.env.DEPLOYMENT_ENV;

  process.env.NODE_ENV = 'development';
  delete process.env.PASKIL_ENABLE_DEV_MAILBOX;
  assert.equal(isDevMailboxEnabled(), false, 'Development NODE_ENV alone must not expose the mailbox');
  process.env.PASKIL_ENABLE_DEV_MAILBOX = 'true';
  assert.equal(isDevMailboxEnabled(), true, 'Local development mailbox requires its explicit opt-in');
  process.env.DEPLOYMENT_ENV = 'production';
  assert.equal(isDevMailboxEnabled(), false, 'Production deployment metadata must override local development opt-in');

  console.log('✓ Test-mode guards: NODE_ENV alone, hosted deployment markers, x-user-id, and mailbox exposure are fail-closed.');
} finally {
  restoreEnvironment();
}
