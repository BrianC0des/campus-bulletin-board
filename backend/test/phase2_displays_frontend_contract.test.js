// Verifies the backend contract the Displays page depends on: pairing, invalid/expired/reused codes,
// list shape, heartbeat/last-seen/online window, re-pairing, one-time re-enrollment, revocation, and assignment preservation.
// Writes fixtures, so it refuses to run anywhere except a loopback database named paskil_test_*.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import bcrypt from 'bcryptjs';
import { query, pool } from '../src/config/db.js';
import { signAuthToken } from '../src/middleware/auth.js';
import displayRoutes from '../src/routes/displays.js';
import pairingRoutes from '../src/routes/pairing.js';
import { errorHandler } from '../src/middleware/errors.js';

const app = express();
app.use(express.json());
app.use('/api/displays', displayRoutes);
app.use('/api/pairing', pairingRoutes);
app.use(errorHandler);

const secret = () => crypto.randomBytes(32).toString('base64url');
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const RE_ENROLL_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;

async function verifyDisposableDatabase() {
  const configured = new URL(process.env.DATABASE_URL || '');
  const name = decodeURIComponent(configured.pathname.replace(/^\//, ''));
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(configured.hostname), 'test database must use loopback');
  assert.match(name, /^paskil_test_[a-z0-9_]+$/i, 'test database name must start with paskil_test_');
  const result = await pool.query('SELECT current_database() AS name');
  assert.equal(result.rows[0].name, name);
}

async function runTests() {
  await verifyDisposableDatabase();

  const suffix = Date.now();
  const createdDisplayIds = [];
  let managerId;
  let announcementId;

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const call = async (method, path, { auth, body } = {}) => {
    const headers = {};
    if (auth) headers.Authorization = auth;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let parsed = null;
    try { parsed = await response.json(); } catch { /* empty body */ }
    return { status: response.status, body: parsed };
  };

  try {
    const passwordHash = await bcrypt.hash('DisplayContractPass123!', 10);
    const manager = await query(
      `INSERT INTO users (email, password_hash, full_name, scope_code, status,
                          can_manage_displays, can_manage_users, must_change_password)
       VALUES ($1, $2, 'Display Contract Manager', 'ALL', 'active', TRUE, TRUE, FALSE) RETURNING id`,
      [`display.contract.${suffix}@wmsu.edu.ph`, passwordHash]
    );
    managerId = manager.rows[0].id;
    const token = signAuthToken(managerId);
    const payload = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
    await query(
      'INSERT INTO auth_sessions (jti, user_id, expires_at) VALUES ($1, $2, to_timestamp($3))',
      [payload.jti, managerId, payload.exp]
    );
    const admin = `Bearer ${token}`;
    const asDisplay = (credential) => `Display ${credential}`;
    const listDisplays = async () => (await call('GET', '/api/displays', { auth: admin })).body.displays;
    const heartbeat = (credential) =>
      call('POST', '/api/displays/heartbeat', { auth: credential ? asDisplay(credential) : undefined, body: {} });

    // --- Registration: a display boots and requests a pairing code ---------------------------------------------
    const credential = secret();
    const issued = await call('POST', '/api/pairing/code', { body: { credentialHash: digest(credential) } });
    assert.equal(issued.status, 200);
    assert.match(issued.body.pairingCode, /^[A-Z0-9-]{1,10}$/);
    assert.ok(issued.body.expiresInSeconds > 0);
    const pairingCode = issued.body.pairingCode;
    const pending = await query('SELECT id FROM displays WHERE pairing_code = $1', [pairingCode]);
    const displayId = pending.rows[0].id;
    createdDisplayIds.push(displayId);

    assert.equal((await listDisplays()).some((d) => d.id === displayId), false,
      'An unpaired display must not appear in the list (the page therefore has no Pending Pairing rows)');

    // --- Pairing validation: errors the registration dialog surfaces --------------------------------------------
    const badFormat = await call('POST', '/api/pairing/pair', { auth: admin, body: { code: 'bad code!', name: 'X' } });
    assert.equal(badFormat.status, 400);
    assert.match(badFormat.body.error, /invalid pairing code format/i);

    const missingName = await call('POST', '/api/pairing/pair', { auth: admin, body: { code: pairingCode } });
    assert.equal(missingName.status, 400);

    const unknown = await call('POST', '/api/pairing/pair', {
      auth: admin, body: { code: 'ZZZZ-ZZZZ', name: 'X', location: 'L', department: 'CCS' },
    });
    assert.equal(unknown.status, 404);
    assert.match(unknown.body.error, /not found, expired, or already used/i);

    const expiredCredential = secret();
    const expiredIssue = await call('POST', '/api/pairing/code', { body: { credentialHash: digest(expiredCredential) } });
    const expiredRow = await query('SELECT id FROM displays WHERE pairing_code = $1', [expiredIssue.body.pairingCode]);
    createdDisplayIds.push(expiredRow.rows[0].id);
    await query("UPDATE displays SET created_at = NOW() - INTERVAL '4 minutes' WHERE id = $1", [expiredRow.rows[0].id]);
    const expired = await call('POST', '/api/pairing/pair', {
      auth: admin,
      body: { code: expiredIssue.body.pairingCode, name: 'Expired', location: 'L', department: 'CCS' },
    });
    assert.equal(expired.status, 404, 'An expired pairing code must be rejected');

    const unauthenticatedPair = await call('POST', '/api/pairing/pair', {
      body: { code: pairingCode, name: 'No Auth', location: 'L', department: 'CCS' },
    });
    assert.equal(unauthenticatedPair.status, 401, 'Pairing requires an authenticated manager');

    // --- Successful pairing -------------------------------------------------------------------------------------
    const paired = await call('POST', '/api/pairing/pair', {
      auth: admin,
      body: { code: pairingCode, name: 'Contract Test Display', location: 'Lab 1', department: 'CCS' },
    });
    assert.equal(paired.status, 200);
    assert.equal(paired.body.display.id, displayId);
    assert.equal(paired.body.display.is_paired, true);

    const reused = await call('POST', '/api/pairing/pair', {
      auth: admin, body: { code: pairingCode, name: 'Again', location: 'L', department: 'CCS' },
    });
    assert.equal(reused.status, 404, 'A pairing code is one-time');

    // --- List contract used by the table ------------------------------------------------------------------------
    let row = (await listDisplays()).find((d) => d.id === displayId);
    assert.ok(row, 'paired display is listed');
    assert.equal(row.name, 'Contract Test Display');
    assert.equal(row.location, 'Lab 1');
    assert.equal(row.department, 'CCS');
    assert.equal(row.is_paired, true);
    assert.ok(row.paired_at, 'paired_at present for the Registration column');
    assert.equal(row.is_online, false);
    assert.equal(row.last_seen_at, null, 'never-connected display has no last-seen value');
    assert.equal(row.pairing_code, null, 'the pairing code is consumed once paired');
    assert.equal(Object.keys(row).some((key) => /credential|hash|secret/i.test(key)), false,
      'the list must not expose credential material');

    // --- Heartbeat, last-seen and the online window -------------------------------------------------------------
    assert.equal((await heartbeat(null)).status, 401, 'heartbeat requires a display credential');
    const withIdentity = await call('POST', '/api/displays/heartbeat', {
      auth: asDisplay(credential), body: { display_id: displayId },
    });
    assert.equal(withIdentity.status, 400, 'heartbeat rejects caller-supplied display identity');
    const beat = await heartbeat(credential);
    assert.equal(beat.status, 200);
    assert.equal(beat.body.is_online, true);
    row = (await listDisplays()).find((d) => d.id === displayId);
    assert.equal(row.is_online, true);
    assert.ok(row.last_seen_at, 'last_seen_at is set by the heartbeat');

    await query("UPDATE displays SET last_seen_at = NOW() - INTERVAL '60 seconds' WHERE id = $1", [displayId]);
    row = (await listDisplays()).find((d) => d.id === displayId);
    assert.equal(row.is_online, false, 'a stale heartbeat reads as offline');
    assert.ok(row.last_seen_at, 'the last-seen timestamp is retained while offline');

    // --- Assignment fixture (must survive re-pairing and revocation) --------------------------------------------
    const announcement = await query(
      `INSERT INTO announcements (author_id, target_scope, title, body, starts_at, display_status, publish_status, priority)
       VALUES ($1, 'CCS', 'Contract Test Notice', 'body', CURRENT_TIMESTAMP - INTERVAL '1 minute', 'approved', 'published', 'normal')
       RETURNING id`,
      [managerId]
    );
    announcementId = announcement.rows[0].id;
    await query('INSERT INTO announcement_displays (announcement_id, display_id, assigned_by) VALUES ($1, $2, $3)',
      [announcementId, displayId, managerId]);
    const assignments = async () =>
      (await query('SELECT count(*)::int AS n FROM announcement_displays WHERE display_id = $1', [displayId])).rows[0].n;

    // --- Re-pairing ---------------------------------------------------------------------------------------------
    const unauthenticatedRePair = await call('POST', `/api/displays/${displayId}/re-pair`);
    assert.ok([401, 403].includes(unauthenticatedRePair.status), 're-pairing requires an authenticated manager');

    await heartbeat(credential); // back online so we can see revocation take effect
    const rePair = await call('POST', `/api/displays/${displayId}/re-pair`, { auth: admin });
    assert.equal(rePair.status, 200);
    assert.match(rePair.body.reEnrollmentCode, RE_ENROLL_CODE);
    assert.equal(rePair.body.expiresInSeconds, 300);
    const window = await query(
      'SELECT EXTRACT(EPOCH FROM (re_enrollment_expires_at - CURRENT_TIMESTAMP)) AS seconds FROM displays WHERE id = $1',
      [displayId]
    );
    assert.ok(window.rows[0].seconds > 290 && window.rows[0].seconds <= 300, 're-enrollment window is 300 seconds');
    assert.equal((await heartbeat(credential)).status, 401, 'revocation takes effect immediately');
    assert.equal((await listDisplays()).find((d) => d.id === displayId).is_online, false);
    assert.equal(await assignments(), 1, 'assignments are preserved by re-pairing');

    // --- One-time re-enrollment ---------------------------------------------------------------------------------
    const credentialB = secret();
    const enrolled = await call('POST', '/api/pairing/re-enroll', {
      body: { code: rePair.body.reEnrollmentCode, credentialHash: digest(credentialB) },
    });
    assert.equal(enrolled.status, 200);
    const replay = secret();
    const replayed = await call('POST', '/api/pairing/re-enroll', {
      body: { code: rePair.body.reEnrollmentCode, credentialHash: digest(replay) },
    });
    assert.ok(replayed.status >= 400 && replayed.status < 500, 'a re-enrollment code cannot be reused');
    assert.equal((await heartbeat(credentialB)).status, 200, 'the newly enrolled credential works');
    assert.equal((await heartbeat(credential)).status, 401, 'the old credential stays revoked');
    assert.equal((await heartbeat(replay)).status, 401, 'a replayed enrollment never activates its credential');
    assert.equal(await assignments(), 1, 'assignments are preserved by re-enrollment');

    // --- Expired re-enrollment code -----------------------------------------------------------------------------
    const second = await call('POST', `/api/displays/${displayId}/re-pair`, { auth: admin });
    assert.equal(second.status, 200);
    assert.equal((await heartbeat(credentialB)).status, 401, 're-pairing revokes the current credential again');
    await query("UPDATE displays SET re_enrollment_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1", [displayId]);
    const lateCredential = secret();
    const late = await call('POST', '/api/pairing/re-enroll', {
      body: { code: second.body.reEnrollmentCode, credentialHash: digest(lateCredential) },
    });
    assert.ok(late.status >= 400 && late.status < 500, 'an expired re-enrollment code is rejected');
    assert.equal((await heartbeat(lateCredential)).status, 401);

    // --- Explicit revocation ------------------------------------------------------------------------------------
    const third = await call('POST', `/api/displays/${displayId}/re-pair`, { auth: admin });
    const credentialC = secret();
    assert.equal((await call('POST', '/api/pairing/re-enroll', {
      body: { code: third.body.reEnrollmentCode, credentialHash: digest(credentialC) },
    })).status, 200);
    assert.equal((await heartbeat(credentialC)).status, 200);
    const revoked = await call('DELETE', `/api/displays/${displayId}/credential`, { auth: admin });
    assert.equal(revoked.status, 200);
    assert.ok(revoked.body.revokedCount >= 1);
    assert.equal((await heartbeat(credentialC)).status, 401, 'a revoked credential is rejected immediately');
    assert.equal(await assignments(), 1, 'assignments are preserved by revocation');

    // --- Removal ------------------------------------------------------------------------------------------------
    const removed = await call('DELETE', `/api/displays/${displayId}`, { auth: admin });
    assert.equal(removed.status, 200);
    assert.equal((await listDisplays()).some((d) => d.id === displayId), false);

    console.log('✓ Displays frontend contract: pairing validation, list shape, heartbeat/last-seen, re-pairing, one-time codes, revocation, assignment preservation, removal.');
  } finally {
    if (announcementId) await query('DELETE FROM announcements WHERE id = $1', [announcementId]);
    if (createdDisplayIds.length) await query('DELETE FROM displays WHERE id = ANY($1::uuid[])', [createdDisplayIds]);
    if (managerId) await query('DELETE FROM users WHERE id = $1', [managerId]);
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
}

runTests().catch((error) => {
  console.error('✗ Displays frontend contract test failed:', error);
  process.exitCode = 1;
});
