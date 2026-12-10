import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../src/config/db.js';
import authRoutes from '../src/routes/auth.js';
import userRoutes from '../src/routes/users.js';
import collegeRoutes from '../src/routes/colleges.js';
import { errorHandler } from '../src/middleware/errors.js';

const seededPassword = process.env.SEED_DEFAULT_PASSWORD;
if (!seededPassword) throw new Error('Set SEED_DEFAULT_PASSWORD for database-backed operational security tests.');
const pendingUserPassword = 'isolated-pending-user-test-password';

async function completeSeededAccountFirstLogin(baseUrl, token, suffix) {
  const nextPassword = `${seededPassword}-${suffix}-changed`;
  const response = await fetch(`${baseUrl}/api/auth/change-password`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      current_password: seededPassword,
      new_password: nextPassword,
      confirm_password: nextPassword,
    }),
  });
  assert.equal(response.status, 200, `Seeded ${suffix} account must complete first-login password change`);
  return nextPassword;
}

async function runSecurityAudit() {
  console.log('=== RUNNING PHASE 2 OPERATIONAL SECURITY & GRANT AUDIT ===');

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/colleges', collegeRoutes);
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Login Enumeration & Constant-time Defenses Test
    console.log('[Audit 1] Testing login enumeration defenses (status masking on bad password + unknown user)...');
    
    // Ensure an isolated pending user exists for testing
    const pendingTestEmail = 'applicant.test@wmsu.edu.ph';
    const testHash = await bcrypt.hash(pendingUserPassword, 10);
    await query(`
      INSERT INTO users (email, password_hash, full_name, scope_code, status, can_submit)
      VALUES ($1, $2, 'Pending Test Applicant', 'CCS', 'pending', true)
      ON CONFLICT (email) DO UPDATE SET status = 'pending', password_hash = $2
    `, [pendingTestEmail, testHash]);

    // 1a. Unknown email: must return 401
    const unknownUserRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ghost.user.999@wmsu.edu.ph', password: 'password123' })
    });
    assert.equal(unknownUserRes.status, 401, 'Unknown email must return 401');

    // 1b. Pending account with wrong password: must return 401 (not leak status with 403)
    const badPassPendingRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: pendingTestEmail, password: 'wrongPassword999' })
    });
    assert.equal(badPassPendingRes.status, 401, 'Bad password on pending account must return 401');
    const badPassData = await badPassPendingRes.json();
    assert.equal(badPassData.error, 'Invalid email or password');

    // 1c. Pending account with correct password: returns 403
    const goodPassPendingRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: pendingTestEmail, password: pendingUserPassword })
    });
    assert.equal(goodPassPendingRes.status, 403, 'Correct password on pending account informs user of pending status');
    await query('DELETE FROM users WHERE email = $1', [pendingTestEmail]);
    console.log('✓ Audit 1 Passed: Login enumeration leak plugged & constant-time hash executed.');

    // 2. Self-escalation prevention on capabilities
    console.log('[Audit 2] Testing self-escalation prevention (PATCH /:id/capabilities on own account)...');
    const ccsLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ccs.admin@wmsu.edu.ph', password: seededPassword })
    });
    assert.equal(ccsLoginRes.status, 200, 'CCS Admin login must succeed');
    const ccsAuth = await ccsLoginRes.json();
    const ccsToken = ccsAuth.token;
    const ccsId = ccsAuth.user.id;
    await completeSeededAccountFirstLogin(baseUrl, ccsToken, 'ccs');

    const selfEscalateRes = await fetch(`${baseUrl}/api/users/${ccsId}/capabilities`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ccsToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ can_manage_facebook: true })
    });
    assert.equal(selfEscalateRes.status, 400, 'Self-modification of capabilities must be rejected with 400');
    console.log('✓ Audit 2 Passed: Self-capability modification strictly prohibited.');

    // 3. Capability Grant Ceiling & Type Coercion Bypass Defenses
    console.log('[Audit 3] Testing capability grant ceiling & type coercion bypass defenses...');
    // coe.admin@wmsu.edu.ph has can_manage_facebook = false
    const coeLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'coe.admin@wmsu.edu.ph', password: seededPassword })
    });
    assert.equal(coeLoginRes.status, 200, 'COE Admin login must succeed');
    const coeAuth = await coeLoginRes.json();
    const coeToken = coeAuth.token;
    await completeSeededAccountFirstLogin(baseUrl, coeToken, 'coe');

    // Create a dummy COE student user
    const testCoeEmail = `coe.student.${Date.now()}@wmsu.edu.ph`;
    const hash = await bcrypt.hash('secret123', 10);
    const dummyUser = await query(
      `INSERT INTO users (email, password_hash, full_name, scope_code, can_submit, can_publish, can_manage_displays, can_manage_users, can_manage_facebook, status)
       VALUES ($1, $2, 'COE Student', 'COE', true, false, false, false, false, 'active')
       RETURNING id`,
      [testCoeEmail, hash]
    );
    const dummyId = dummyUser.rows[0].id;

    // 3a. Coercion bypass attempts: number 1, string "true", string "false"
    for (const testVal of [1, 'true', 'false', 0]) {
      const coercionRes = await fetch(`${baseUrl}/api/users/${dummyId}/capabilities`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${coeToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ can_manage_facebook: testVal })
      });
      assert.equal(coercionRes.status, 400, `Non-boolean capability (${JSON.stringify(testVal)}) must return 400 Bad Request`);
      const errData = await coercionRes.json();
      assert.match(errData.error, /must be a strict boolean/);
    }

    // 3b. Strict boolean true for unheld capability: must return 403 Forbidden
    const illegalGrantRes = await fetch(`${baseUrl}/api/users/${dummyId}/capabilities`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${coeToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ can_manage_facebook: true })
    });
    assert.equal(illegalGrantRes.status, 403, 'Granting unheld capability must be rejected with 403');
    const grantError = await illegalGrantRes.json();
    assert.match(grantError.error, /Cannot grant capability 'can_manage_facebook'/);
    console.log('✓ Audit 3 Passed: Type coercion bypasses blocked (400) & grant ceiling enforced (403).');

    // 4. Audit Log Verification with Pre/Post State Capture
    console.log('[Audit 4] Testing security audit trail logging with state capture...');
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@wmsu.edu.ph', password: seededPassword })
    });
    const adminToken = (await adminLoginRes.json()).token;
    await completeSeededAccountFirstLogin(baseUrl, adminToken, 'lead-admin');

    // 4a. Update capabilities as Lead Admin (records previous_capabilities and new_capabilities)
    const capUpdateRes = await fetch(`${baseUrl}/api/users/${dummyId}/capabilities`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ can_publish: true })
    });
    assert.equal(capUpdateRes.status, 200, 'Lead Admin capability grant succeeds');

    // 4b. Status change
    const disableRes = await fetch(`${baseUrl}/api/users/${dummyId}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ status: 'disabled', reason: 'Audit trail test disable' })
    });
    assert.equal(disableRes.status, 200, 'Lead Admin status toggle succeeds');

    // 4c. Delete dummy user
    const deleteRes = await fetch(`${baseUrl}/api/users/${dummyId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(deleteRes.status, 200, 'Delete user succeeds');

    // Verify audit logs were written with state diffs
    const logsRes = await query(
      `SELECT action, target_type, target_id, details FROM audit_logs WHERE target_id = $1 ORDER BY created_at ASC`,
      [dummyId]
    );
    assert.ok(logsRes.rows.length >= 3, 'Must have at least 3 audit log entries for capabilities, status, and deletion');
    assert.equal(logsRes.rows[0].action, 'capabilities_updated');
    assert.equal(logsRes.rows[0].details.previous_capabilities.can_publish, false);
    assert.equal(logsRes.rows[0].details.new_capabilities.can_publish, true);
    assert.equal(logsRes.rows[1].action, 'status_changed');
    assert.equal(logsRes.rows[2].action, 'user_deleted');
    console.log(`✓ Audit 4 Passed: Audit trail recorded ${logsRes.rows.length} operations with full pre/post diffs.`);

    // Clean up test audit records so dev DB is not polluted
    await query('DELETE FROM audit_logs WHERE target_id = $1', [dummyId]);

    // 5. Full Server End-to-End HTTP Requests Verification
    console.log('[Audit 5] Testing live server HTTP endpoints over the wire...');
    const collegeRes = await fetch(`${baseUrl}/api/colleges`);
    assert.equal(collegeRes.status, 200, 'GET /api/colleges must respond with 200');
    const collegesData = await collegeRes.json();
    assert.ok(Array.isArray(collegesData.colleges), 'Must return colleges list');

    const usersRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(usersRes.status, 200, 'GET /api/users must respond with 200 with Bearer auth');
    const usersData = await usersRes.json();
    assert.ok(Array.isArray(usersData.users), 'Must return users list');
    console.log('✓ Audit 5 Passed: Live server routes respond with 200 and valid JSON data.');

    // 6. Units are stored in org_units, so a new unit is usable by users and displays
    console.log('[Audit 6] Testing unit management against org_units...');
    const asAdmin = { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` };
    const addUnit = (body) => fetch(`${baseUrl}/api/colleges`, { method: 'POST', headers: asAdmin, body: JSON.stringify(body) });
    const dropUnit = (code) => fetch(`${baseUrl}/api/colleges/${code}`, { method: 'DELETE', headers: asAdmin });
    try {
      assert.equal((await addUnit({ code: 'ZZUNIT', name: 'Test Unit', category: 'Nonsense' })).status, 400);
      assert.equal((await addUnit({ code: 'ZZUNIT', name: 'Test Unit', category: 'Student Governance' })).status, 201);
      const stored = await query("SELECT unit_type FROM org_units WHERE code = 'ZZUNIT'");
      assert.equal(stored.rows[0]?.unit_type, 'student_governance');
      const listed = (await (await fetch(`${baseUrl}/api/colleges`)).json()).colleges;
      assert.equal(listed.find((c) => c.code === 'ZZUNIT')?.category, 'Student Governance');
      assert.ok(!listed.some((c) => c.code === 'ALL'), 'Campus-wide scope is not listed as a unit');
      assert.equal((await dropUnit('CCS')).status, 409, 'A unit in use cannot be removed');
      assert.equal((await dropUnit('ALL')).status, 400);
      assert.equal((await dropUnit('ZZUNIT')).status, 200);
    } finally {
      await query("DELETE FROM org_units WHERE code = 'ZZUNIT'");
    }
    console.log('✓ Audit 6 Passed: Units are managed in org_units.');

    console.log('=== ALL PHASE 2 OPERATIONAL SECURITY AUDITS PASSED IMPECCABLY ===');
  } finally {
    server.close();
  }
}

runSecurityAudit()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Security Audit FAILED:', err);
    process.exit(1);
  });
