import assert from 'node:assert/strict';
import { parseTrustedProxyCidrs } from '../src/utils/trustedProxy.js';
import { createRateLimiter } from '../src/middleware/rateLimit.js';

const keys = ['NODE_ENV', 'PASKIL_ENABLE_TEST_MODE', 'APP_ENV', 'DEPLOYMENT_ENV', 'VERCEL_ENV', 'VERCEL'];
const original = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
function restore() {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
}
function response() {
  return {
    code: 200,
    headers: {},
    set(name, value) { this.headers[name] = value; return this; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}
function exercise(limiter) {
  let nextCalls = 0;
  const req = { ip: '198.51.100.10', socket: { remoteAddress: '127.0.0.1' } };
  const first = response();
  limiter(req, first, () => { nextCalls += 1; });
  const second = response();
  limiter(req, second, () => { nextCalls += 1; });
  return { nextCalls, second };
}

try {
  assert.equal(parseTrustedProxyCidrs(''), false, 'Proxy trust must default to disabled');
  assert.deepEqual(parseTrustedProxyCidrs('127.0.0.1,10.20.0.0/16,2001:db8::/32'),
    ['127.0.0.1', '10.20.0.0/16', '2001:db8::/32']);
  assert.throws(() => parseTrustedProxyCidrs('true'), /invalid IP address/);
  assert.throws(() => parseTrustedProxyCidrs('*'), /invalid IP address/);
  assert.throws(() => parseTrustedProxyCidrs('127.0.0.1/33'), /out-of-range/);
  assert.throws(() => parseTrustedProxyCidrs('0.0.0.0/0'), /out-of-range/);
  assert.throws(() => parseTrustedProxyCidrs('::/0'), /out-of-range/);
  assert.throws(() => parseTrustedProxyCidrs('10.0.0.1/not-a-prefix'), /invalid CIDR prefix/);

  process.env.NODE_ENV = 'test';
  delete process.env.PASKIL_ENABLE_TEST_MODE;
  delete process.env.APP_ENV;
  delete process.env.DEPLOYMENT_ENV;
  delete process.env.VERCEL_ENV;
  delete process.env.VERCEL;
  const limiter = createRateLimiter({ windowMs: 60_000, max: 1 });
  const noOptIn = exercise(limiter);
  assert.equal(noOptIn.nextCalls, 1, 'NODE_ENV=test alone must not bypass rate limits');
  assert.equal(noOptIn.second.code, 429);

  process.env.PASKIL_ENABLE_TEST_MODE = 'true';
  const explicitTest = exercise(createRateLimiter({ windowMs: 60_000, max: 1 }));
  assert.equal(explicitTest.nextCalls, 2, 'An explicitly opted-in isolated test may bypass the limiter');

  process.env.APP_ENV = 'production';
  process.env.DEPLOYMENT_ENV = 'campus';
  const productionLike = exercise(createRateLimiter({ windowMs: 60_000, max: 1 }));
  assert.equal(productionLike.nextCalls, 1, 'Production-like runtime metadata must override test opt-in');
  assert.equal(productionLike.second.code, 429);
} finally {
  restore();
}

console.log('✓ Rate limiting/proxy: strict test bypass and explicit, validated proxy CIDRs.');
