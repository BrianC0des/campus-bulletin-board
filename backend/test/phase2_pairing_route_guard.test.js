import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pairingRoute = readFileSync(new URL('../src/routes/pairing.js', import.meta.url), 'utf8');
const statusRoutes = pairingRoute.match(/router\.get\(['"]\/status['"]/g) || [];

assert.equal(statusRoutes.length, 1, 'There must be exactly one pairing-status route');
assert.match(
  pairingRoute,
  /router\.get\('\/status',\s*pairingStatusRateLimit,\s*requireDisplayEnrollmentCredential/,
  'Pairing status must be rate-limited and require a pending or active display credential',
);
assert.doesNotMatch(
  pairingRoute,
  /display_id:\s*displayId|const cleanCode\s*=\s*String\(code\)/,
  'A public display ID or pairing code must not authorize status polling',
);

console.log('✓ Pairing status: display credential required; public ID/code polling is disabled.');
