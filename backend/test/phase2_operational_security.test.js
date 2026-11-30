import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../src/config/db.js';
import authRoutes from '../src/routes/auth.js';
import userRoutes from '../src/routes/users.js';
import collegeRoutes from '../src/routes/colleges.js';
import { errorHandler } from '../src/middleware/errors.js';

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
    // 1. Login Enumeration Test
    console.log('[Audit 1] Testing login enumeration defenses (status masking on bad password)...');
    // applicant@wmsu.edu.ph is seeded as pending
    const badPassPendingRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'applicant@wmsu.edu.ph', password: 'wrongPassword999' })
    });
    assert.equal(badPassPendingRes.status, 401, 'Bad password on pending account must return 401, not leak status with 403');
    const badPassData = await badPassPendingRes.json();
    assert.equal(badPassData.error, 'Invalid email or password');

    const goodPassPendingRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'applicant@wmsu.edu.ph', password: 'admin123' })
    });
    assert.equal(goodPassPendingRes.status, 403, 'Correct password on pending account informs user of pending status');
    console.log('✓ Audit 1 Passed: Login enumeration leak plugged (401 on incorrect credentials).');

    // 2. Self-escalation prevention on capabilities
    console.log('[Audit 2] Testing self-escalation prevention (PATCH /:id/capabilities on own account)...');
    // Login as ccs.admin (has can_manage_users = true)
    const ccsLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ccs.admin@wmsu.edu.ph', password: 'admin123' })
    });
    assert.equal(ccsLoginRes.status, 200, 'CCS Admin login must succeed');
    const ccsAuth = await ccsLoginRes.json();
    const ccsToken = ccsAuth.token;
    const ccsId = ccsAuth.user.id;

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

    // 3. Grant Ceiling Enforced: manager cannot grant capabilities they do not hold
    console.log('[Audit 3] Testing capability grant ceiling (granting unheld capabilities)...');
    // coe.admin@wmsu.edu.ph has can_manage_facebook = false
    const coeLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'coe.admin@wmsu.edu.ph', password: 'admin123' })
    });
    assert.equal(coeLoginRes.status, 200, 'COE Admin login must succeed');
    const coeAuth = await coeLoginRes.json();
    const coeToken = coeAuth.token;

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

    // COE admin attempts to grant can_manage_facebook = true (which COE admin does NOT have)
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
    console.log('✓ Audit 3 Passed: Capability grant ceiling enforced (cannot delegate unpossessed flags).');

    // 4. Audit Log Verification
    console.log('[Audit 4] Testing security audit trail logging...');
    // Clear ephemeral logs for this test
    const initialCountRes = await query('SELECT count(*) AS count FROM audit_logs');
    const beforeCount = parseInt(initialCountRes.rows[0].count, 10);

    // Perform a valid status toggle on the dummy user using Lead Admin
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@wmsu.edu.ph', password: 'admin123' })
    });
    const adminToken = (await adminLoginRes.json()).token;

    const disableRes = await fetch(`${baseUrl}/api/users/${dummyId}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ status: 'disabled', reason: 'Audit trail test disable' })
    });
    assert.equal(disableRes.status, 200, 'Lead Admin status toggle succeeds');

    // Delete dummy user
    const deleteRes = await fetch(`${baseUrl}/api/users/${dummyId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(deleteRes.status, 200, 'Delete user succeeds');

    // Verify audit logs were written
    const logsRes = await query(
      `SELECT action, target_type, target_id FROM audit_logs WHERE target_id = $1 ORDER BY created_at ASC`,
      [dummyId]
    );
    assert.ok(logsRes.rows.length >= 2, 'Must have at least 2 audit log entries for status_changed and user_deleted');
    assert.equal(logsRes.rows[0].action, 'status_changed');
    assert.equal(logsRes.rows[1].action, 'user_deleted');
    console.log(`✓ Audit 4 Passed: Audit trail recorded ${logsRes.rows.length} operations for security events.`);

    // 5. Full Server End-to-End Boot Verification
    console.log('[Audit 5] Testing full server.js module loading and routing...');
    const serverModule = await import('../src/server.js');
    assert.ok(serverModule, 'server.js must load without uncaught syntax or import errors');
    console.log('✓ Audit 5 Passed: Full server.js runtime boots cleanly.');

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
