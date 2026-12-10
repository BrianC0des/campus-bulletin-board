import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

function invoke(limiter, ip) {
  let passed = 0;
  const response = {
    statusCode: 200,
    set() {},
    status(code) { this.statusCode = code; return this; },
    json() { return this; },
  };
  limiter({ ip }, response, () => { passed += 1; });
  return { passed, statusCode: response.statusCode };
}

process.env.NODE_ENV = 'test';
delete process.env.PASKIL_ENABLE_TEST_MODE;
delete process.env.DEPLOYMENT_ENV;
delete process.env.APP_ENV;
for (const key of ['K_SERVICE', 'K_REVISION', 'VERCEL', 'AWS_LAMBDA_FUNCTION_NAME',
  'AWS_EXECUTION_ENV', 'DYNO', 'FLY_APP_NAME', 'RAILWAY_ENVIRONMENT', 'RENDER', 'HEROKU_APP_NAME']) {
  delete process.env[key];
}

const guarded = createRateLimiter({ windowMs: 60_000, max: 1 });
assert.deepEqual(invoke(guarded, 'nodev-test'), { passed: 1, statusCode: 200 });
assert.deepEqual(invoke(guarded, 'nodev-test'), { passed: 0, statusCode: 429 },
  'NODE_ENV=test alone must not bypass the limiter');

process.env.PASKIL_ENABLE_TEST_MODE = 'true';
const explicit = createRateLimiter({ windowMs: 60_000, max: 1 });
assert.deepEqual(invoke(explicit, 'explicit-test'), { passed: 1, statusCode: 200 });
assert.deepEqual(invoke(explicit, 'explicit-test'), { passed: 1, statusCode: 200 },
  'Explicit non-deployed test runtime may bypass the limiter');

process.env.RENDER = 'true';
const deployed = createRateLimiter({ windowMs: 60_000, max: 1 });
assert.deepEqual(invoke(deployed, 'deployed-test'), { passed: 1, statusCode: 200 });
assert.deepEqual(invoke(deployed, 'deployed-test'), { passed: 0, statusCode: 429 },
  'Deployment markers must disable the test bypass');
console.log('PASS: rate-limit bypass requires explicit non-deployed test runtime');
