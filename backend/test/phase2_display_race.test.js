import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { pool } from '../src/config/db.js';
import {
  consumeDisplayReEnrollment,
  revokeDisplayCredentials,
  loadPendingCredentialRecovery,
} from '../src/routes/displayCredentialTransactions.js';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash = () => crypto.createHash('sha256').update(crypto.randomBytes(32)).digest('hex');
const fixtureIds = [];

async function verifyDisposableDatabase() {
  const configured = new URL(process.env.DATABASE_URL || '');
  const name = decodeURIComponent(configured.pathname.replace(/^\//, ''));
  assert.ok(['localhost', '127.0.0.1', '::1'].includes(configured.hostname), 'test database must use loopback');
  assert.match(name, /^paskil_test_[a-z0-9_]+$/i, 'test database name must start with paskil_test_');
  const result = await pool.query('SELECT current_database() AS name, host(inet_server_addr()) AS host');
  assert.equal(result.rows[0].name, name);
  assert.ok(result.rows[0].host === null || ['127.0.0.1', '::1'].includes(result.rows[0].host));
}

async function makeDisplay({ paired, credentialStatus, codeHash }) {
  const client = await pool.connect();
  try {
    const row = await client.query(
      `INSERT INTO displays
         (pairing_code, name, location, department, scope_code, is_paired, paired_at,
          re_enrollment_code_hash, re_enrollment_expires_at)
       VALUES ($1, $2, 'Race Test', 'CCS', 'CCS', $3,
               CASE WHEN $3 THEN CURRENT_TIMESTAMP ELSE NULL END,
               $4, CURRENT_TIMESTAMP + INTERVAL '5 minutes')
       RETURNING id`,
      [`R${crypto.randomBytes(4).toString('hex').toUpperCase()}`, `Race ${Date.now()}`, paired, codeHash],
    );
    const displayId = row.rows[0].id;
    fixtureIds.push(displayId);
    const credential = await client.query(
      `INSERT INTO display_credentials (display_id, credential_hash, status, activated_at)
       VALUES ($1, $2, $3::text, CASE WHEN $3::text = 'active' THEN CURRENT_TIMESTAMP ELSE NULL END)
       RETURNING id`,
      [displayId, hash(), credentialStatus],
    );
    return { displayId, credentialId: credential.rows[0].id, credentialHash: (await client.query(
      'SELECT credential_hash FROM display_credentials WHERE id = $1', [credential.rows[0].id]
    )).rows[0].credential_hash };
  } finally {
    client.release();
  }
}

async function testEnrollmentThenRevocation() {
  const codeHash = hash();
  const replacementHash = hash();
  const fixture = await makeDisplay({ paired: true, credentialStatus: 'active', codeHash });
  const clientA = await pool.connect();
  const clientB = await pool.connect();
  try {
    await clientA.query('BEGIN');
    const enrollment = await consumeDisplayReEnrollment(clientA, codeHash, replacementHash);
    assert.equal(enrollment.ok, true);

    await clientB.query('BEGIN');
    let finished = false;
    const revocationPromise = revokeDisplayCredentials(clientB, fixture.displayId).then((value) => {
      finished = true;
      return value;
    });
    await pause(100);
    assert.equal(finished, false, 'revocation must wait for the in-flight enrollment display lock');

    await clientA.query('COMMIT');
    const revocation = await revocationPromise;
    assert.equal(revocation.found, true);
    await clientB.query('COMMIT');

    const rows = await pool.query(
      `SELECT status, count(*)::int AS count FROM display_credentials
       WHERE display_id = $1 GROUP BY status`,
      [fixture.displayId],
    );
    assert.equal(rows.rows.find((row) => row.status === 'active')?.count || 0, 0);
    assert.equal(rows.rows.find((row) => row.status === 'revoked')?.count, 2);
  } catch (error) {
    await clientA.query('ROLLBACK').catch(() => {});
    await clientB.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    clientA.release();
    clientB.release();
  }
}

async function testRevocationThenEnrollment() {
  const codeHash = hash();
  const fixture = await makeDisplay({ paired: true, credentialStatus: 'active', codeHash });
  const clientA = await pool.connect();
  const clientB = await pool.connect();
  try {

    await clientA.query('BEGIN');
    const revocation = await revokeDisplayCredentials(clientA, fixture.displayId);
    assert.equal(revocation.found, true);

    await clientB.query('BEGIN');
    let finished = false;
    const enrollmentPromise = consumeDisplayReEnrollment(clientB, codeHash, hash()).then((value) => {
      finished = true;
      return value;
    });
    await pause(100);
    assert.equal(finished, false, 'enrollment must wait for the in-flight revocation display lock');

    await clientA.query('COMMIT');
    const enrollment = await enrollmentPromise;
    assert.equal(enrollment.ok, false, 'revoked re-enrollment code must not be reusable');
    await clientB.query('COMMIT');

    const rows = await pool.query(
      `SELECT status, count(*)::int AS count FROM display_credentials
       WHERE display_id = $1 GROUP BY status`,
      [fixture.displayId],
    );
    assert.equal(rows.rows.find((row) => row.status === 'active')?.count || 0, 0);
    assert.equal(rows.rows.find((row) => row.status === 'revoked')?.count, 1);
  } catch (error) {
    await clientA.query('ROLLBACK').catch(() => {});
    await clientB.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    clientA.release();
    clientB.release();
  }
}

async function testPendingRecoveryIsBoundToLockedCredential() {
  const fixture = await makeDisplay({ paired: false, credentialStatus: 'pending', codeHash: null });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const valid = await loadPendingCredentialRecovery(
      client, fixture.displayId, fixture.credentialId, fixture.credentialHash,
    );
    assert.equal(valid?.status, 'pending');
    const stale = await loadPendingCredentialRecovery(
      client, fixture.displayId, fixture.credentialId, hash(),
    );
    assert.equal(stale, null);
    await client.query('COMMIT');
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

try {
  await verifyDisposableDatabase();
  await testEnrollmentThenRevocation();
  await testRevocationThenEnrollment();
  await testPendingRecoveryIsBoundToLockedCredential();
  console.log('PASS: display enrollment/revocation lock ordering, one-time code consumption, and pending recovery invariants');
} finally {
  if (fixtureIds.length) await pool.query('DELETE FROM displays WHERE id = ANY($1::uuid[])', [fixtureIds]);
  await pool.end();
}
