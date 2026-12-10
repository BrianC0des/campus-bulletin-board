import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { query, pool } from '../src/config/db.js';
import authRoutes from '../src/routes/auth.js';
import userRoutes from '../src/routes/users.js';

dotenv.config();

const seededPassword = process.env.SEED_DEFAULT_PASSWORD;
if (!seededPassword) throw new Error('Set SEED_DEFAULT_PASSWORD for database-backed authentication tests.');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);

async function runTests() {
  console.log('--- Starting Phase 2 Auth & Capability Verification ---');

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Verify Lead Admin Login
    console.log('[Test 1] Testing Lead Admin login with seeded credentials...');
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@wmsu.edu.ph', password: seededPassword }),
    });
    
    // Retry only with the explicitly configured seed password.
    let adminToken;
    let adminUser;
    if (loginRes.status === 200) {
      const data = await loginRes.json();
      adminToken = data.token;
      adminUser = data.user;
    } else {
      const retryRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@wmsu.edu.ph', password: seededPassword }),
      });
      assert.equal(retryRes.status, 200, 'Lead Admin login must succeed');
      const data = await retryRes.json();
      adminToken = data.token;
      adminUser = data.user;
    }

    assert.equal(adminUser.scope_code, 'ALL', 'Lead Admin must have scope_code ALL');
    assert.equal(adminUser.can_manage_users, true, 'Lead Admin must have can_manage_users true');
    assert.equal(adminUser.can_publish, true, 'Lead Admin must have can_publish true');
    console.log('✓ Test 1 Passed: Lead Admin login and full capabilities verified.');

    // Seeded accounts are temporary credentials; complete the enforced first-login password change.
    const leadAdminPassword = `${seededPassword}-changed`;
    const passwordChangeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        current_password: seededPassword,
        new_password: leadAdminPassword,
        confirm_password: leadAdminPassword,
      }),
    });
    assert.equal(passwordChangeRes.status, 200, 'Lead Admin must complete the required first-login password change');
    const passwordChangeData = await passwordChangeRes.json();
    assert.equal(passwordChangeData.user.must_change_password, false,
      'Lead Admin must be unlocked after changing the temporary password');

    // 2. Reject non-WMSU email during registration
    console.log('[Test 2] Testing institutional domain policy (@wmsu.edu.ph)...');
    const rejectRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'outsider@gmail.com',
        password: 'password123',
        full_name: 'Outsider User',
        scope_code: 'CCS',
      }),
    });
    assert.equal(rejectRes.status, 400, 'Non-WMSU email must be rejected with 400');
    console.log('✓ Test 2 Passed: Non-institutional domain properly rejected.');

    // 3. Register valid WMSU student account
    console.log('[Test 3] Testing valid WMSU self-registration...');
    const testStudentEmail = `student.test.${Date.now()}@wmsu.edu.ph`;
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testStudentEmail,
        password: 'StudentPassword123!',
        confirm_password: 'StudentPassword123!',
        full_name: 'CCS Student Officer',
        scope_code: 'CCS',
      }),
    });
    assert.equal(regRes.status, 201, 'Valid WMSU registration must succeed with 201');
    console.log('✓ Test 3 Passed: WMSU self-registration registered with pending status.');

    // 4. Block login for pending account
    console.log('[Test 4] Verifying pending account is blocked from logging in...');
    const pendingLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testStudentEmail, password: 'StudentPassword123!' }),
    });
    assert.equal(pendingLoginRes.status, 403, 'Pending account must receive 403 Forbidden');
    console.log('✓ Test 4 Passed: Pending account cannot access the system.');

    // 5. Lead Admin views users and approves pending account
    console.log('[Test 5] Lead Admin listing users and approving account...');
    const listRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRes.status, 200, 'Lead Admin can list users');
    const listData = await listRes.json();
    const studentUser = listData.users.find((u) => u.email === testStudentEmail);
    assert.ok(studentUser, 'Newly registered student must appear in user list');

    const approveRes = await fetch(`${baseUrl}/api/users/${studentUser.id}/status`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'active' }),
    });
    assert.equal(approveRes.status, 200, 'Approving user status must succeed');
    console.log('✓ Test 5 Passed: User approved by Lead Admin.');

    // 5b. Verify backward-compatible Disable / Enable toggle used by frontend Users.jsx
    console.log('[Test 5b] Testing legacy Disable/Enable toggle (PATCH /api/users/:id with is_active)...');
    const disableLegacyRes = await fetch(`${baseUrl}/api/users/${studentUser.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ is_active: false, disabled_reason: 'Testing disable toggle' }),
    });
    assert.equal(disableLegacyRes.status, 200, 'Legacy disable must return 200');
    const disableData = await disableLegacyRes.json();
    assert.equal(disableData.user.status, 'disabled', 'User status must be disabled');

    const reEnableLegacyRes = await fetch(`${baseUrl}/api/users/${studentUser.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ is_active: true }),
    });
    assert.equal(reEnableLegacyRes.status, 200, 'Legacy re-enable must return 200');
    const reEnableData = await reEnableLegacyRes.json();
    assert.equal(reEnableData.user.status, 'active', 'User status must be active');
    console.log('✓ Test 5b Passed: Legacy Disable/Enable route verified without process crash.');

    // 6. Approved user logs in and gets restricted capability profile
    console.log('[Test 6] Approved student login and capability check...');
    const approvedLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testStudentEmail, password: 'StudentPassword123!' }),
    });
    assert.equal(approvedLoginRes.status, 200, 'Approved user can log in');
    const studentAuthData = await approvedLoginRes.json();
    const studentToken = studentAuthData.token;
    assert.equal(studentAuthData.user.can_submit, true, 'Student has authoring capability');
    assert.equal(studentAuthData.user.can_publish, false, 'Student does NOT have publishing capability');
    assert.equal(studentAuthData.user.can_manage_users, false, 'Student does NOT have user management capability');
    console.log('✓ Test 6 Passed: Student session has granular capabilities enforced.');

    // 7. Verify capability guard: student cannot access user management
    console.log('[Test 7] Capability guard enforcement (requireCanManageUsers)...');
    const forbiddenRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(forbiddenRes.status, 403, 'User without can_manage_users must receive 403');
    console.log('✓ Test 7 Passed: Non-privileged user blocked from user management.');

    // 8. Scope Admin data isolation check
    console.log('[Test 8] Scope Admin data isolation check...');
    // Create a Scope Admin for CCS
    const ccsAdminEmail = `ccs.admin.${Date.now()}@wmsu.edu.ph`;
    const createCcsRes = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: ccsAdminEmail,
        password: 'CcsAdminPassword123!',
        full_name: 'CCS College Admin',
        scope_code: 'CCS',
        can_submit: true,
        can_publish: true,
        can_manage_displays: true,
        can_manage_users: true,
        can_manage_facebook: false,
        status: 'active',
      }),
    });
    assert.equal(createCcsRes.status, 201, 'Creating CCS Scope Admin must succeed');
    const initialCcsLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ccsAdminEmail, password: 'CcsAdminPassword123!' }),
    });
    assert.equal(initialCcsLogin.status, 200);
    const initialCcsToken = (await initialCcsLogin.json()).token;
    const ccsPasswordChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${initialCcsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_password: 'CcsAdminPassword123!', new_password: 'ccsAdminChanged456!', confirm_password: 'ccsAdminChanged456!' }),
    });
    assert.equal(ccsPasswordChange.status, 200, 'New scope admins must complete first-login password change');

    // Create a student in COE to verify CCS admin cannot see them
    const coeStudentEmail = `coe.student.${Date.now()}@wmsu.edu.ph`;
    await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: coeStudentEmail,
        password: 'CoeStudentPassword123!',
        full_name: 'COE Student',
        scope_code: 'COE',
        status: 'active',
      }),
    });

    // Log in as CCS Scope Admin
    const ccsLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ccsAdminEmail, password: 'ccsAdminChanged456!' }),
    });
    const ccsToken = (await ccsLoginRes.json()).token;

    // CCS Admin lists users
    const ccsListRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${ccsToken}` },
    });
    assert.equal(ccsListRes.status, 200);
    const ccsListData = await ccsListRes.json();
    
    // Verify ALL users returned belong strictly to CCS
    const foreignUsers = ccsListData.users.filter((u) => u.scope_code !== 'CCS');
    assert.equal(
      foreignUsers.length,
      0,
      `Scope Admin must ONLY see users from CCS scope. Found: ${foreignUsers.map((u) => u.scope_code).join(', ')}`
    );
    console.log('✓ Test 8 Passed: Scope Admin strict isolation verified (0 foreign users leaked).');

    // Cleanup test users
    console.log('[Cleanup] Cleaning up ephemeral test records...');
    await query("DELETE FROM audit_logs WHERE details->>'email' IN ($1, $2, $3) OR target_id IN (SELECT id FROM users WHERE email IN ($1, $2, $3))", [
      testStudentEmail,
      ccsAdminEmail,
      coeStudentEmail,
    ]);
    await query('DELETE FROM users WHERE email IN ($1, $2, $3)', [
      testStudentEmail,
      ccsAdminEmail,
      coeStudentEmail,
    ]);

    console.log('=== ALL PHASE 2 VERIFICATION CHECKS PASSED SUCCESSFULLY ===');
  } finally {
    server.close();
    await pool.end();
  }
}

runTests().catch((err) => {
  console.error('Phase 2 Verification FAILED:', err);
  process.exit(1);
});
