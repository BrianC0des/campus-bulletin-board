import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { query, pool } from '../src/config/db.js';
import authRoutes from '../src/routes/auth.js';
import userRoutes from '../src/routes/users.js';
import { signAuthToken } from '../src/middleware/auth.js';

dotenv.config();

const seededPassword = process.env.SEED_DEFAULT_PASSWORD;
if (!seededPassword) throw new Error('Set SEED_DEFAULT_PASSWORD for database-backed security tests.');

const app = express();
app.use(cors());
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);

async function runEdgeCaseAudit() {
  console.log('=== RUNNING RIGOROUS PHASE 2 SECURITY & INVARIANT AUDIT ===');
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Get Lead Admin Token
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@wmsu.edu.ph', password: seededPassword }),
    });
    assert.equal(adminLogin.status, 200);
    const { token: adminToken, user: adminUser } = await adminLogin.json();
    const leadAdminPassword = `${seededPassword}-changed`;
    const firstLoginChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        current_password: seededPassword,
        new_password: leadAdminPassword,
        confirm_password: leadAdminPassword,
      }),
    });
    assert.equal(firstLoginChange.status, 200, 'Lead Admin must complete first-login password change before protected operations');

    // 2. Token tampering & forgery tests
    console.log('[Audit 1] Token forgery and tampering defenses...');
    const [headerB64, sig] = adminToken.split('.');
    const tamperedPayload = Buffer.from(JSON.stringify({ sub: 'fake-uuid', exp: 9999999999 })).toString('base64url');
    const forgedToken = `${tamperedPayload}.${sig}`;

    const forgedRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${forgedToken}` },
    });
    assert.equal(forgedRes.status, 401, 'Tampered token signature mismatch must yield 401');

    const garbageRes = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: 'Bearer this-is-not-a-valid-jwt' },
    });
    assert.equal(garbageRes.status, 401, 'Garbage token must yield 401');
    console.log('✓ Audit 1 Passed: Signature forgery and malformed tokens rejected.');

    // 3. Domain Spoofing Attack vectors
    console.log('[Audit 2] Institutional domain spoofing attack vectors...');
    const spoofAttempts = [
      'attacker@wmsu.edu.ph.fake.com',
      'user@fakewmsu.edu.ph',
      'user@subdomain.wmsu.edu.ph.ph',
      'user@notwmsu.edu.ph',
    ];
    for (const spoofEmail of spoofAttempts) {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: spoofEmail,
          password: 'password123',
          full_name: 'Spoof Attacker',
          scope_code: 'CCS',
        }),
      });
      assert.equal(res.status, 400, `Domain spoof ${spoofEmail} must be rejected with 400`);
    }
    console.log('✓ Audit 2 Passed: All domain spoofing vectors blocked.');

    // 4. Invalid Scope Injection during registration
    console.log('[Audit 3] Invalid scope code rejection...');
    const badScopeRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'legit.student@wmsu.edu.ph',
        password: 'password123',
        full_name: 'Legit Student',
        scope_code: 'HOGWARTS_INVALID',
      }),
    });
    assert.equal(badScopeRes.status, 400, 'Unrecognized scope_code must be rejected with 400');
    console.log('✓ Audit 3 Passed: Invalid scope injection prevented.');

    // 5. Deactivated User Mid-Session (Immediate Token Invalidation)
    console.log('[Audit 4] Immediate session termination upon account disabling...');
    const ephemeralEmail = `temp.user.${Date.now()}@wmsu.edu.ph`;
    const createTemp = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: ephemeralEmail,
        password: 'TempPassword123!',
        full_name: 'Temporary User',
        scope_code: 'CCS',
        can_submit: true,
        can_manage_users: true,
        status: 'active',
      }),
    });
    assert.equal(createTemp.status, 201);
    const tempUserData = (await createTemp.json()).user;

    // Login as temp user and get valid token
    const tempLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ephemeralEmail, password: 'TempPassword123!' }),
    });
    assert.equal(tempLogin.status, 200);
    const tempToken = (await tempLogin.json()).token;
    const tempPasswordChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tempToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        current_password: 'TempPassword123!',
        new_password: 'TempUserChanged456!',
        confirm_password: 'TempUserChanged456!',
      }),
    });
    assert.equal(tempPasswordChange.status, 200, 'Temporary user must complete first-login password change');

    // Verify temp user can access user management
    const check1 = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${tempToken}` },
    });
    assert.equal(check1.status, 200);

    // Now Lead Admin disables temp user
    const disableRes = await fetch(`${baseUrl}/api/users/${tempUserData.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'disabled', reason: 'Security audit deactivation' }),
    });
    assert.equal(disableRes.status, 200);

    // Temp user makes another call with their unexpired token -> MUST FAIL WITH 401
    const check2 = await fetch(`${baseUrl}/api/users`, {
      headers: { Authorization: `Bearer ${tempToken}` },
    });
    assert.equal(check2.status, 401, 'Deactivated account must immediately fail requireAuth even with valid JWT');
    console.log('✓ Audit 4 Passed: DB-backed requireAuth invalidates disabled sessions immediately.');

    // 6. Cross-Scope Privilege Escalation Attack
    console.log('[Audit 5] Scope Admin cross-tenant privilege escalation prevention...');
    // Create Scope Admin for CCS
    const ccsEmail = `ccs.lead.${Date.now()}@wmsu.edu.ph`;
    const ccsCreate = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: ccsEmail,
        password: 'CcsPassword123!',
        full_name: 'CCS Lead Coordinator',
        scope_code: 'CCS',
        can_manage_users: true,
        status: 'active',
      }),
    });
    assert.equal(ccsCreate.status, 201);
    const ccsAdminId = (await ccsCreate.json()).user.id;

    const ccsAuth = await (await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ccsEmail, password: 'CcsPassword123!' }),
    })).json();
    const ccsToken = ccsAuth.token;
    const ccsFirstLoginChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ccsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        current_password: 'CcsPassword123!',
        new_password: 'CcsAdminChanged456!',
        confirm_password: 'CcsAdminChanged456!',
      }),
    });
    assert.equal(ccsFirstLoginChange.status, 200, 'CCS admin must complete first-login password change');

    // Create a target user in COE
    const coeEmail = `coe.target.${Date.now()}@wmsu.edu.ph`;
    const coeCreate = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: coeEmail,
        password: 'CoePassword123!',
        full_name: 'COE Target User',
        scope_code: 'COE',
        status: 'active',
      }),
    });
    assert.equal(coeCreate.status, 201);
    const coeUserId = (await coeCreate.json()).user.id;

    // Attack 5a: CCS Admin attempts to modify capabilities of COE user
    const crossPatchCap = await fetch(`${baseUrl}/api/users/${coeUserId}/capabilities`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ can_publish: true }),
    });
    assert.equal(crossPatchCap.status, 403, 'Cross-tenant capability patch must be 403 Forbidden');

    // Attack 5b: CCS Admin attempts to disable COE user
    const crossDisable = await fetch(`${baseUrl}/api/users/${coeUserId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'disabled' }),
    });
    assert.equal(crossDisable.status, 403, 'Cross-tenant status change must be 403 Forbidden');

    // Attack 5c: CCS Admin attempts to delete COE user
    const crossDelete = await fetch(`${baseUrl}/api/users/${coeUserId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ccsToken}` },
    });
    assert.equal(crossDelete.status, 403, 'Cross-tenant delete must be 403 Forbidden');

    // Attack 5d: CCS Admin attempts to reassign organizational unit
    const crossScopeChange = await fetch(`${baseUrl}/api/users/${ccsAdminId}/scopes`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope_code: 'ALL' }),
    });
    assert.equal(crossScopeChange.status, 403, 'Only Lead Admin can reassign organizational units');

    console.log('✓ Audit 5 Passed: All cross-scope escalation attacks blocked.');

    // 7. Self-Deletion and Self-Disabling Prevention
    console.log('[Audit 6] Self-harm / Lockout prevention...');
    const selfDisableRes = await fetch(`${baseUrl}/api/users/${adminUser.id}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'disabled' }),
    });
    assert.equal(selfDisableRes.status, 400, 'Self-disabling must be rejected with 400');

    const selfDeleteRes = await fetch(`${baseUrl}/api/users/${adminUser.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(selfDeleteRes.status, 400, 'Self-deletion must be rejected with 400');
    console.log('✓ Audit 6 Passed: Self-disabling and self-deletion strictly prohibited.');

    // Cleanup ephemeral audit records
    console.log('[Cleanup] Removing ephemeral audit records...');
    await query("DELETE FROM audit_logs WHERE details->>'email' IN ($1, $2, $3) OR target_id IN (SELECT id FROM users WHERE email IN ($1, $2, $3))", [
      ephemeralEmail,
      ccsEmail,
      coeEmail,
    ]);
    await query('DELETE FROM users WHERE email IN ($1, $2, $3)', [
      ephemeralEmail,
      ccsEmail,
      coeEmail,
    ]);

    console.log('=== ALL PHASE 2 SECURITY & INVARIANT AUDITS PASSED IMPECCABLY ===');
  } finally {
    server.close();
    await pool.end();
  }
}

runEdgeCaseAudit().catch((err) => {
  console.error('Audit FAILED:', err);
  process.exit(1);
});
