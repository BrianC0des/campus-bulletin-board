import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import bcrypt from 'bcryptjs';
import { query, pool } from '../src/config/db.js';
import { signAuthToken } from '../src/middleware/auth.js';
import authRoutes from '../src/routes/auth.js';
import userRoutes from '../src/routes/users.js';

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);

async function runTests() {
  const suffix = Date.now();
  const managerEmail = `first.login.manager.${suffix}@wmsu.edu.ph`;
  const adminCreatedEmail = `first.login.created.${suffix}@wmsu.edu.ph`;
  const selfRegisteredEmail = `first.login.self.${suffix}@wmsu.edu.ph`;
  const temporaryPassword = 'TempPass123!';
  const replacementPassword = 'ChangedPass456!';
  let managerId;

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const managerHash = await bcrypt.hash('ManagerPass123!', 10);
    const manager = await query(
      `INSERT INTO users (
         email, password_hash, full_name, scope_code,
         can_submit, can_publish, can_manage_displays, can_manage_users,
         can_manage_facebook, status
       ) VALUES ($1, $2, 'First Login Test Manager', 'ALL', TRUE, TRUE, TRUE, TRUE, TRUE, 'active')
       RETURNING id`,
      [managerEmail, managerHash]
    );
    managerId = manager.rows[0].id;
    const managerToken = signAuthToken(managerId);
    const managerPayload = JSON.parse(Buffer.from(managerToken.split('.')[0], 'base64url').toString('utf8'));
    await query(
      'INSERT INTO auth_sessions (jti, user_id, expires_at) VALUES ($1, $2, to_timestamp($3))',
      [managerPayload.jti, managerId, managerPayload.exp]
    );

    const created = await fetch(`${baseUrl}/api/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: adminCreatedEmail,
        password: temporaryPassword,
        full_name: 'First Login Temporary Account',
        scope_code: 'CCS',
        can_submit: true,
      }),
    });
    assert.equal(created.status, 201, 'Administrator-created account should be created');
    const createdData = await created.json();
    assert.equal(createdData.user.must_change_password, true,
      'The user-management response must expose first-login enforcement state');
    const createdRow = await query(
      'SELECT id, must_change_password FROM users WHERE email = $1',
      [adminCreatedEmail]
    );
    assert.equal(createdRow.rows.length, 1);
    assert.equal(createdRow.rows[0].must_change_password, true,
      'Administrator-created accounts must require a first-login password change');

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminCreatedEmail, password: temporaryPassword }),
    });
    assert.equal(login.status, 200);
    const loginData = await login.json();
    assert.equal(loginData.user.must_change_password, true);
    const userToken = loginData.token;
    const authHeaders = { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' };

    const me = await fetch(`${baseUrl}/api/auth/me`, { headers: authHeaders });
    assert.equal(me.status, 200, 'The current-user endpoint must remain accessible');

    const restrictedProfile = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ full_name: 'Should Not Update Yet' }),
    });
    assert.equal(restrictedProfile.status, 403);
    const restrictedData = await restrictedProfile.json();
    assert.equal(restrictedData.code, 'PASSWORD_CHANGE_REQUIRED');

    const restrictedUsers = await fetch(`${baseUrl}/api/users`, { headers: authHeaders });
    assert.equal(restrictedUsers.status, 403, 'Protected application routes must be blocked');

    const secondLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminCreatedEmail, password: temporaryPassword }),
    });

    assert.equal(secondLogin.status, 200);
    const secondToken = (await secondLogin.json()).token;
    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secondToken}` },
    });
    assert.equal(logout.status, 200, 'Logout must remain available during enforcement');

    const invalidChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        current_password: 'WrongCurrentPass!',
        new_password: replacementPassword,
        confirm_password: replacementPassword,
      }),
    });
    assert.equal(invalidChange.status, 401, 'An invalid current password must be rejected');
    const afterInvalid = await query(
      'SELECT must_change_password FROM users WHERE id = $1',
      [createdRow.rows[0].id]
    );
    assert.equal(afterInvalid.rows[0].must_change_password, true,
      'A failed password change must not clear enforcement');

    const validChange = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        current_password: temporaryPassword,
        new_password: replacementPassword,
        confirm_password: replacementPassword,
      }),
    });
    assert.equal(validChange.status, 200, 'A valid password change should succeed');
    const validData = await validChange.json();
    assert.equal(validData.user.must_change_password, false);
    const afterValid = await query(
      'SELECT must_change_password FROM users WHERE id = $1',
      [createdRow.rows[0].id]
    );
    assert.equal(afterValid.rows[0].must_change_password, false,
      'Enforcement must clear only after the password update succeeds');

    const nowAllowed = await fetch(`${baseUrl}/api/auth/profile`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ full_name: 'First Login Completed' }),
    });
    assert.equal(nowAllowed.status, 200, 'Restricted routes must become available after the change');

    const oldPasswordLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminCreatedEmail, password: temporaryPassword }),
    });
    assert.equal(oldPasswordLogin.status, 401, 'The temporary password must stop working');

    const newPasswordLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminCreatedEmail, password: replacementPassword }),
    });
    assert.equal(newPasswordLogin.status, 200, 'The replacement password must authenticate');

    const selfRegistration = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: selfRegisteredEmail,
        password: 'SelfPass123!',
        confirm_password: 'SelfPass123!',
        full_name: 'Self Registered Account',
        scope_code: 'CCS',
      }),
    });
    assert.equal(selfRegistration.status, 201);
    const selfRow = await query(
      'SELECT must_change_password FROM users WHERE email = $1',
      [selfRegisteredEmail]
    );
    assert.equal(selfRow.rows.length, 1);
    assert.equal(selfRow.rows[0].must_change_password, false,
      'Self-registered accounts must not be forced to change their chosen password');

    console.log('PASS: first-login enforcement, allowlist, current-password verification, successful change, and self-registration exemption');
  } finally {
    await query('DELETE FROM users WHERE email = $1 OR email = $2 OR email = $3', [
      managerEmail, adminCreatedEmail, selfRegisteredEmail,
    ]);
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests()
  .then(async () => {
    await pool.end();
  })
  .catch(async (err) => {
    console.error(err);
    await pool.end();
    process.exitCode = 1;
  });
