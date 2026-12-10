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

async function runTests() {
  const suffix = Date.now();
  const email = `display.auth.manager.${suffix}@wmsu.edu.ph`;
  let managerId;
  let displayA;
  let displayB;
  let announcementA;
  let announcementB;
  const credentialA = secret();
  const credentialB = secret();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const passwordHash = await bcrypt.hash('DisplayManagerPass123!', 10);
    const manager = await query(
      `INSERT INTO users (
         email, password_hash, full_name, scope_code, status,
         can_manage_displays, can_manage_users, must_change_password
       ) VALUES ($1, $2, 'Display Auth Test Manager', 'ALL', 'active', TRUE, TRUE, FALSE)
       RETURNING id`,
      [email, passwordHash]
    );
    managerId = manager.rows[0].id;
    const managerToken = signAuthToken(managerId);
    const tokenPayload = JSON.parse(Buffer.from(managerToken.split('.')[0], 'base64url').toString('utf8'));
    await query(
      'INSERT INTO auth_sessions (jti, user_id, expires_at) VALUES ($1, $2, to_timestamp($3))',
      [tokenPayload.jti, managerId, tokenPayload.exp]
    );

    const createdDisplays = await query(
      `INSERT INTO displays (name, location, department, scope_code, is_paired, paired_at, paired_by)
       VALUES
         ('Display A Auth Test', 'A Test Location', 'CCS', 'CCS', TRUE, CURRENT_TIMESTAMP, $1),
         ('Display B Auth Test', 'B Test Location', 'CCS', 'CCS', TRUE, CURRENT_TIMESTAMP, $1)
       RETURNING id, name`,
      [managerId]
    );
    displayA = createdDisplays.rows.find((row) => row.name === 'Display A Auth Test').id;
    displayB = createdDisplays.rows.find((row) => row.name === 'Display B Auth Test').id;

    await query(
      `INSERT INTO display_credentials (display_id, credential_hash, status, activated_at)
       VALUES ($1, $2, 'active', CURRENT_TIMESTAMP), ($3, $4, 'active', CURRENT_TIMESTAMP)`,
      [displayA, digest(credentialA), displayB, digest(credentialB)]
    );

    const announcements = await query(
      `INSERT INTO announcements (
         author_id, target_scope, title, body, starts_at, display_status, publish_status, priority
       )
       VALUES
         ($1, 'CCS', 'Display A Private Notice', 'A only', CURRENT_TIMESTAMP - INTERVAL '1 minute', 'approved', 'published', 'normal'),
         ($1, 'CCS', 'Display B Private Notice', 'B only', CURRENT_TIMESTAMP - INTERVAL '1 minute', 'approved', 'published', 'normal')
       RETURNING id, title`,
      [managerId]
    );
    announcementA = announcements.rows.find((row) => row.title === 'Display A Private Notice').id;
    announcementB = announcements.rows.find((row) => row.title === 'Display B Private Notice').id;
    await query(
      `INSERT INTO announcement_displays (announcement_id, display_id, assigned_by)
       VALUES ($1, $2, $3), ($4, $5, $3)`,
      [announcementA, displayA, managerId, announcementB, displayB]
    );

    const feedA = () => fetch(`${baseUrl}/api/displays/active-content`, {
      headers: { Authorization: `Display ${credentialA}` },
    });
    const feedB = () => fetch(`${baseUrl}/api/displays/active-content`, {
      headers: { Authorization: `Display ${credentialB}` },
    });

    const missing = await fetch(`${baseUrl}/api/displays/active-content`);
    assert.equal(missing.status, 401, 'Missing display credential must be rejected');
    assert.equal((await missing.json()).code, 'DISPLAY_AUTH_REQUIRED');

    const invalid = await fetch(`${baseUrl}/api/displays/active-content`, {

      headers: { Authorization: `Display ${secret()}` },
    });
    assert.equal(invalid.status, 401, 'Unknown display credential must be rejected');
    assert.equal((await invalid.json()).code, 'DISPLAY_AUTH_INVALID');

    const aResponse = await feedA();
    assert.equal(aResponse.status, 200);
    const aData = await aResponse.json();
    assert.equal(aData.displayName, 'Display A Auth Test');
    assert.ok(aData.announcements.some((item) => item.id === announcementA));
    assert.equal(aData.announcements.some((item) => item.id === announcementB), false,
      'Display A must not receive Display B announcements');

    const bResponse = await feedB();
    assert.equal(bResponse.status, 200);
    const bData = await bResponse.json();
    assert.equal(bData.displayName, 'Display B Auth Test');
    assert.ok(bData.announcements.some((item) => item.id === announcementB));
    assert.equal(bData.announcements.some((item) => item.id === announcementA), false,
      'Display B must not receive Display A announcements');

    const callerSelectedDisplay = await fetch(
      `${baseUrl}/api/displays/active-content?display_id=${displayB}`,
      { headers: { Authorization: `Display ${credentialA}` } }
    );
    assert.equal(callerSelectedDisplay.status, 400,
      'A display credential cannot select a different display ID');

    const heartbeatUnauthenticated = await fetch(`${baseUrl}/api/displays/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ display_id: displayB }),
    });
    assert.equal(heartbeatUnauthenticated.status, 401,
      'Unauthenticated heartbeat must be rejected');

    const bBefore = await query('SELECT last_seen_at FROM displays WHERE id = $1', [displayB]);
    const spoofedHeartbeat = await fetch(`${baseUrl}/api/displays/heartbeat`, {
      method: 'POST',
      headers: { Authorization: `Display ${credentialA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ display_id: displayB }),
    });
    assert.equal(spoofedHeartbeat.status, 400,
      'Authenticated display cannot submit another display ID as heartbeat authority');
    const bAfter = await query('SELECT last_seen_at FROM displays WHERE id = $1', [displayB]);
    assert.equal(
      bAfter.rows[0].last_seen_at?.toISOString() ?? null,
      bBefore.rows[0].last_seen_at?.toISOString() ?? null,
      'Spoofed heartbeat must not update Display B'
    );

    const validHeartbeat = await fetch(`${baseUrl}/api/displays/heartbeat`, {
      method: 'POST',
      headers: { Authorization: `Display ${credentialA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(validHeartbeat.status, 200);
    assert.equal((await validHeartbeat.json()).is_online, true);

    const revoke = await fetch(`${baseUrl}/api/displays/${displayA}/credential`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(revoke.status, 200, 'Scoped display manager can revoke a credential');
    const revokedFeed = await feedA();
    assert.equal(revokedFeed.status, 401, 'Revocation must block subsequent requests immediately');
    assert.equal((await revokedFeed.json()).code, 'DISPLAY_AUTH_REVOKED');

    const rePair = await fetch(`${baseUrl}/api/displays/${displayA}/re-pair`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(rePair.status, 200, 'Manager can open a controlled re-enrollment window');
    const { reEnrollmentCode } = await rePair.json();
    const replacementCredential = secret();
    const enrollment = await fetch(`${baseUrl}/api/pairing/re-enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: reEnrollmentCode,
        credentialHash: digest(replacementCredential),
      }),
    });
    assert.equal(enrollment.status, 200, 'One-time re-enrollment code activates the replacement credential');
    const replacementFeed = await fetch(`${baseUrl}/api/displays/active-content`, {
      headers: { Authorization: `Display ${replacementCredential}` },
    });
    assert.equal(replacementFeed.status, 200);
    const replacementData = await replacementFeed.json();
    assert.ok(replacementData.announcements.some((item) => item.id === announcementA),
      'Re-enrollment must preserve existing announcement assignments');

    const replay = await fetch(`${baseUrl}/api/pairing/re-enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: reEnrollmentCode,
        credentialHash: digest(secret()),
      }),
    });

    assert.equal(replay.status, 404, 'Re-enrollment code is single-use');

    const secondRevocation = await fetch(`${baseUrl}/api/displays/${displayA}/credential`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(secondRevocation.status, 200);
    const revokedReplacement = await fetch(`${baseUrl}/api/displays/active-content`, {
      headers: { Authorization: `Display ${replacementCredential}` },
    });
    assert.equal(revokedReplacement.status, 401);

    const outstandingRePair = await fetch(`${baseUrl}/api/displays/${displayA}/re-pair`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(outstandingRePair.status, 200);
    const { reEnrollmentCode: outstandingCode } = await outstandingRePair.json();
    const revokeOutstanding = await fetch(`${baseUrl}/api/displays/${displayA}/credential`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(revokeOutstanding.status, 200);
    const clearedEnrollment = await query(
      'SELECT re_enrollment_code_hash, re_enrollment_expires_at, re_enrollment_created_by FROM displays WHERE id = $1',
      [displayA]
    );
    assert.equal(clearedEnrollment.rows[0].re_enrollment_code_hash, null);
    assert.equal(clearedEnrollment.rows[0].re_enrollment_expires_at, null);
    assert.equal(clearedEnrollment.rows[0].re_enrollment_created_by, null);
    const invalidatedEnrollment = await fetch(`${baseUrl}/api/pairing/re-enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: outstandingCode, credentialHash: digest(secret()) }),
    });
    assert.equal(invalidatedEnrollment.status, 404, 'Credential revocation must atomically invalidate outstanding re-enrollment codes');

    console.log('✓ Display auth: missing/invalid/revoked credentials, display isolation, no global feed, authenticated heartbeat, immediate revocation, one-time re-enrollment, and assignment preservation passed.');
  } finally {
    if (announcementA || announcementB) {
      await query('DELETE FROM announcements WHERE id = ANY($1::uuid[])', [[announcementA, announcementB].filter(Boolean)]);
    }
    if (displayA || displayB) {
      await query('DELETE FROM displays WHERE id = ANY($1::uuid[])', [[displayA, displayB].filter(Boolean)]);
    }
    if (managerId) await query('DELETE FROM users WHERE id = $1', [managerId]);
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
}

runTests().catch((error) => {
  console.error('✗ Display authentication tests failed:', error);
  process.exitCode = 1;
});
