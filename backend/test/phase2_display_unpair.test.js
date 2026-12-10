// Disconnect -> fresh code -> Pair Display must bring back the SAME display with its
// settings and announcement assignments. Needs a disposable database named paskil_test_*.
// Run: npm run test:unpair (with DATABASE_URL pointing at that database)
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { query, pool } from '../src/config/db.js';
import displayRoutes from '../src/routes/displays.js';
import pairingRoutes from '../src/routes/pairing.js';
import { errorHandler } from '../src/middleware/errors.js';

const configured = new URL(process.env.DATABASE_URL || '');
assert.ok(['localhost', '127.0.0.1', '::1'].includes(configured.hostname), 'test database must use loopback');
assert.match(configured.pathname, /^\/paskil_test_[a-z0-9_]+$/i, 'test database name must start with paskil_test_');

const app = express();
app.use(express.json());
app.use('/api/displays', displayRoutes);
app.use('/api/pairing', pairingRoutes);
app.use(errorHandler);

const secret = () => crypto.randomBytes(32).toString('base64url');
const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const tag = `unpair.${Date.now()}`;
const userIds = [];
const displayIds = [];
let announcementId;

const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;

async function call(method, path, { user, screen, body } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (user) headers['x-user-id'] = user;
  if (screen) headers.authorization = `Display ${screen}`;
  const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function makeManager(scope) {
  const res = await query(
    `INSERT INTO users (email, password_hash, full_name, scope_code, status, can_manage_displays, can_submit, must_change_password)
     VALUES ($1, 'unused', 'Unpair Test Manager', $2, 'active', TRUE, TRUE, FALSE) RETURNING id`,
    [`${tag}.${scope.toLowerCase()}@wmsu.edu.ph`, scope]
  );
  userIds.push(res.rows[0].id);
  return res.rows[0].id;
}

const loadDisplay = async (id) => (await query(
  `SELECT name, location, department, scope_code, rotation_speed, orientation, layout_mode, is_paired
   FROM displays WHERE id = $1`, [id])).rows[0];
const assignmentCount = async (id) => Number((await query(
  'SELECT COUNT(*) FROM announcement_displays WHERE display_id = $1', [id])).rows[0].count);

try {
  const manager = await makeManager('CCS');
  const outsider = await makeManager('COE');
  const screen = secret();

  // A display that has been in service for a month, with non-default settings.
  const display = (await query(
    `INSERT INTO displays (name, location, department, scope_code, rotation_speed, orientation, layout_mode,
                           is_paired, paired_at, paired_by, created_at)
     VALUES ('CCS Lobby', 'Ground Floor', 'CCS', 'CCS', 25, 'portrait', 'split_2',
             TRUE, NOW() - INTERVAL '30 days', $1, NOW() - INTERVAL '30 days') RETURNING id`, [manager])).rows[0].id;
  displayIds.push(display);
  await query(
    `INSERT INTO display_credentials (display_id, credential_hash, status, activated_at)
     VALUES ($1, $2, 'active', NOW())`, [display, digest(screen)]);
  announcementId = (await query(
    `INSERT INTO announcements (author_id, target_scope, title, body, starts_at, display_status, publish_status, priority)
     VALUES ($1, 'CCS', 'Unpair Test Notice', 'body', NOW() - INTERVAL '1 hour', 'approved', 'published', 'normal')
     RETURNING id`, [manager])).rows[0].id;
  await query('INSERT INTO announcement_displays (announcement_id, display_id) VALUES ($1, $2)', [announcementId, display]);

  const original = await loadDisplay(display);
  const shown = async () => {
    const res = await call('GET', '/displays/active-content', { screen });
    assert.equal(res.status, 200, 'paired display must receive content');
    return res.data.announcements.map((a) => a.id ?? a.announcement_id);
  };
  assert.deepEqual(await shown(), [announcementId]);
  console.log('✓ Paired display plays its assigned notice');

  assert.equal((await call('POST', `/displays/${display}/unpair`)).status, 401);
  assert.equal((await call('POST', `/displays/${display}/unpair`, { user: outsider })).status, 403);
  console.log('✓ Disconnect refuses signed-out users and managers of another unit');

  for (let cycle = 1; cycle <= 3; cycle++) {
    // A long-lived display keeps its old creation date; re-age it so every cycle is realistic.
    await query(`UPDATE displays SET created_at = NOW() - INTERVAL '30 days' WHERE id = $1`, [display]);

    assert.equal((await call('POST', `/displays/${display}/unpair`, { user: manager })).status, 200);
    const blocked = await call('GET', '/displays/active-content', { screen });
    assert.equal(blocked.status, 401);
    assert.equal(blocked.data.code, 'DISPLAY_AUTH_PENDING');
    assert.equal((await call('POST', '/displays/heartbeat', { screen, body: {} })).status, 401);
    const status = await call('GET', '/pairing/status', { screen });
    assert.equal(status.status, 200);
    assert.equal(status.data.isPaired, false);
    assert.equal(status.data.hasPairingCode, false);

    if (cycle === 1) {
      // Another, brand-new screen asking for a code must not clean up the disconnected display.
      const other = await call('POST', '/pairing/code', { body: { credentialHash: digest(secret()) } });
      assert.equal(other.status, 200);
      displayIds.push((await query('SELECT id FROM displays WHERE pairing_code = $1', [other.data.pairingCode])).rows[0].id);
      assert.ok(await loadDisplay(display), "another screen's code request deleted the disconnected display");
    }

    const fresh = await call('POST', '/pairing/code', { screen, body: { credentialHash: digest(screen) } });
    assert.equal(fresh.status, 200, `fresh code for the disconnected display: ${JSON.stringify(fresh.data)}`);
    assert.ok(await loadDisplay(display), 'requesting a fresh code deleted the disconnected display');
    const code = fresh.data.pairingCode;

    if (cycle === 1) {
      const lookupDenied = await call('POST', '/pairing/lookup', { user: outsider, body: { code } });
      assert.deepEqual(lookupDenied.data, { existing: false }, 'lookup must not reveal another unit\'s display');
      const hijack = await call('POST', '/pairing/pair', {
        user: outsider, body: { code, name: 'Hijacked', location: 'Elsewhere', department: 'COE' } });
      assert.equal(hijack.status, 403, "another unit's manager must not take over the display");
      assert.equal((await loadDisplay(display)).is_paired, false);
    }

    const found = await call('POST', '/pairing/lookup', { user: manager, body: { code } });
    assert.deepEqual(found.data, { existing: true, name: 'CCS Lobby', location: 'Ground Floor', department: 'CCS' });

    // Cycle 1 reconnects with the code alone; cycle 2 proves typed values cannot overwrite the record.
    const body = cycle === 2 ? { code, name: 'Typed Over', location: 'Wrong', department: 'CCS' } : { code };
    const paired = await call('POST', '/pairing/pair', { user: manager, body });
    assert.equal(paired.status, 200, JSON.stringify(paired.data));
    assert.equal(paired.data.reconnected, true);
    assert.equal(paired.data.display.id, display, 'must reconnect the same display record');
    assert.deepEqual(await loadDisplay(display), original, 'name, unit and settings must be preserved');
    assert.equal(await assignmentCount(display), 1, 'announcement assignments must be preserved');
    assert.deepEqual(await shown(), [announcementId], 'assigned notice must resume');
    assert.equal((await call('POST', '/pairing/pair', { user: manager, body })).status, 404, 'code must be single use');
  }
  console.log('✓ 3 disconnect/reconnect cycles kept the same display, settings and assignments');

  // First-time pairing still needs a name, and abandoned never-paired screens are still cleaned up.
  const first = await call('POST', '/pairing/code', { body: { credentialHash: digest(secret()) } });
  const firstId = (await query('SELECT id FROM displays WHERE pairing_code = $1', [first.data.pairingCode])).rows[0].id;
  displayIds.push(firstId);
  assert.equal((await call('POST', '/pairing/pair', { user: manager, body: { code: first.data.pairingCode } })).status, 400);
  const firstPair = await call('POST', '/pairing/pair', {
    user: manager, body: { code: first.data.pairingCode, name: 'Brand New', location: 'Hall', department: 'CCS' } });
  assert.equal(firstPair.status, 200);
  assert.equal(firstPair.data.reconnected, false);
  assert.equal((await loadDisplay(firstId)).name, 'Brand New');
  const abandoned = (await query(
    `INSERT INTO displays (pairing_code, scope_code, created_at) VALUES ($1, 'ALL', NOW() - INTERVAL '1 day') RETURNING id`,
    [`T${crypto.randomBytes(4).toString('hex').toUpperCase()}`])).rows[0].id;
  displayIds.push(abandoned);
  const trigger = await call('POST', '/pairing/code', { body: { credentialHash: digest(secret()) } });
  displayIds.push((await query('SELECT id FROM displays WHERE pairing_code = $1', [trigger.data.pairingCode])).rows[0].id);
  assert.equal(await loadDisplay(abandoned), undefined);
  console.log('✓ First-time pairing and abandoned-screen cleanup still work');

  // With no usable screen credential there is nothing to reconnect, so Disconnect must not strand the display.
  await query("UPDATE display_credentials SET status = 'revoked', revoked_at = NOW() WHERE display_id = $1", [display]);
  assert.equal((await call('POST', `/displays/${display}/unpair`, { user: manager })).status, 409);
  assert.equal((await loadDisplay(display)).is_paired, true);
  console.log('✓ Disconnect refuses a display that could not reconnect');
  console.log('=== DISPLAY DISCONNECT/RECONNECT TESTS PASSED ===');
} finally {
  if (announcementId) await query('DELETE FROM announcements WHERE id = $1', [announcementId]);
  if (displayIds.length) await query('DELETE FROM displays WHERE id = ANY($1::uuid[])', [displayIds]);
  if (userIds.length) await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
}
