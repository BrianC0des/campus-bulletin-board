import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { query, pool } from '../src/config/db.js';
import authRoutes from '../src/routes/auth.js';
import announcementRoutes from '../src/routes/announcements.js';
import { errorHandler } from '../src/middleware/errors.js';

async function runPhase3aTests() {
  console.log('=== RUNNING PHASE 3A: 3NF ANNOUNCEMENTS & MODERATION TEST ===');

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/announcements', announcementRoutes);
  app.use(errorHandler);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let studentToken = null;
  let studentUser = null;
  let ccsAdminToken = null;
  let ccsAdminUser = null;
  let coeAdminToken = null;
  let techAssistantToken = null;
  let createdAnnouncementId = null;

  try {
    // 0. Authenticate seeded role accounts
    console.log('[Setup] Logging in test role accounts...');
    
    // Student Org Officer (can_submit: true, can_publish: false)
    const studentLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'css.officer@wmsu.edu.ph', password: 'admin123' })
    });
    assert.equal(studentLogin.status, 200, 'Student officer login must succeed');
    const studentData = await studentLogin.json();
    studentToken = studentData.token;
    studentUser = studentData.user;
    assert.equal(studentUser.can_submit, true);
    assert.equal(studentUser.can_publish, false);

    // CCS Scope Coordinator (can_submit: true, can_publish: true)
    const ccsLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ccs.admin@wmsu.edu.ph', password: 'admin123' })
    });
    assert.equal(ccsLogin.status, 200, 'CCS Admin login must succeed');
    const ccsData = await ccsLogin.json();
    ccsAdminToken = ccsData.token;
    ccsAdminUser = ccsData.user;

    // COE Scope Coordinator (for cross-scope checks)
    const coeLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'coe.admin@wmsu.edu.ph', password: 'admin123' })
    });
    coeAdminToken = (await coeLogin.json()).token;

    // Tech Assistant (can_submit: false)
    const techLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'tech.assistant@wmsu.edu.ph', password: 'admin123' })
    });
    techAssistantToken = (await techLogin.json()).token;

    // 1. Guard check: User without can_submit is blocked from posting
    console.log('[Test 1] Testing can_submit capability guard...');
    const forbiddenSubmit = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${techAssistantToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ title: 'Unauthorized Post', body: 'Should fail' })
    });
    assert.equal(forbiddenSubmit.status, 403, 'User without can_submit must receive 403');
    console.log('✓ Test 1 Passed: Unauthorized authoring blocked by capability guard.');

    // 2. Student Org creates notice (3NF insert, author_id, target_scope, pending status)
    console.log('[Test 2] Testing student org notice submission against 3NF schema...');
    const studentPostRes = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        title: 'CSS General Assembly 2026',
        body: 'Annual meeting for all computer science students.',
        target_scope: 'CCS',
        category: 'event'
      })
    });
    assert.equal(studentPostRes.status, 201, 'Student announcement creation must return 201');
    const postData = await studentPostRes.json();
    assert.ok(postData.announcement?.id, 'Announcement must have generated UUID');
    createdAnnouncementId = postData.announcement.id;

    // Verify 3NF fields in database
    const dbCheck = await query('SELECT * FROM announcements WHERE id = $1', [createdAnnouncementId]);
    assert.equal(dbCheck.rows.length, 1);
    const row = dbCheck.rows[0];
    assert.equal(row.author_id, studentUser.id, 'author_id must be student user ID');
    assert.equal(row.target_scope, 'CCS', 'target_scope must be CCS');
    assert.equal(row.display_status, 'pending', 'Student notice must default to display_status pending');
    console.log('✓ Test 2 Passed: 3NF announcement created with author_id and display_status = pending.');

    // 3. Verify pending announcement does NOT appear on TV kiosk displays
    console.log('[Test 3] Verifying pending notice does NOT appear on physical TV display view...');
    const kioskViewPending = await query(
      'SELECT * FROM v_display_screen_announcements WHERE announcement_id = $1',
      [createdAnnouncementId]
    );
    assert.equal(kioskViewPending.rows.length, 0, 'Pending notice must never appear in TV display kiosk view');
    console.log('✓ Test 3 Passed: Display kiosk strictly filters out pending notice.');

    // 4. Student cannot approve their own notice (requires can_publish)
    console.log('[Test 4] Verifying student cannot self-approve notice...');
    const studentApproveRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${studentToken}` }
    });
    assert.equal(studentApproveRes.status, 403, 'Student without can_publish must be rejected with 403');
    console.log('✓ Test 4 Passed: Self-approval rejected by requireCanPublish guard.');

    // 5. Cross-scope coordinator cannot approve notice
    console.log('[Test 5] Verifying COE coordinator cannot approve CCS notice...');
    const crossApproveRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${coeAdminToken}` }
    });
    assert.equal(crossApproveRes.status, 403, 'Cross-scope approval must be rejected with 403');
    console.log('✓ Test 5 Passed: Cross-tenant approval blocked by scope guard.');

    // 6. CCS Scope Coordinator approves notice
    console.log('[Test 6] Testing scope coordinator notice approval...');
    const approveRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsAdminToken}` }
    });
    assert.equal(approveRes.status, 200, 'CCS coordinator approval must succeed');
    const approveData = await approveRes.json();
    assert.equal(approveData.announcement.display_status, 'approved');
    assert.equal(approveData.announcement.endorsed_by, ccsAdminUser.id);
    assert.ok(approveData.announcement.endorsed_at);
    console.log('✓ Test 6 Passed: Notice approved, endorsed_by set, status flipped to approved.');

    // 7. Verify approved notice appears on TV kiosk displays
    console.log('[Test 7] Verifying approved notice appears on TV display kiosk view...');
    // Create / find a CCS display and assign announcement to it
    const displayRes = await query("SELECT id FROM displays WHERE scope_code = 'CCS' OR department = 'CCS' LIMIT 1");
    if (displayRes.rows.length > 0) {
      const displayId = displayRes.rows[0].id;
      await query(
        'INSERT INTO announcement_displays (announcement_id, display_id, assigned_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [createdAnnouncementId, displayId, ccsAdminUser.id]
      );
      const kioskViewApproved = await query(
        'SELECT * FROM v_display_screen_announcements WHERE announcement_id = $1',
        [createdAnnouncementId]
      );
      assert.ok(kioskViewApproved.rows.length > 0, 'Approved notice must appear in TV display kiosk view');
      console.log('✓ Test 7 Passed: Approved notice broadcasts on physical TV display view.');
    } else {
      console.log('  (Skipping display link check: no CCS display registered yet)');
    }

    // 8. Emergency Takedown by Scope Coordinator
    console.log('[Test 8] Testing emergency takedown...');
    const takedownRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/takedown`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ccsAdminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ reason: 'Outdated schedule info' })
    });
    assert.equal(takedownRes.status, 200, 'Takedown must return 200');
    const takedownData = await takedownRes.json();
    assert.equal(takedownData.announcement.display_status, 'taken_down');
    assert.equal(takedownData.announcement.takedown_by, ccsAdminUser.id);
    assert.equal(takedownData.announcement.takedown_reason, 'Outdated schedule info');

    // Immediate eviction from TV kiosk display
    const kioskViewTakedown = await query(
      'SELECT * FROM v_display_screen_announcements WHERE announcement_id = $1',
      [createdAnnouncementId]
    );
    assert.equal(kioskViewTakedown.rows.length, 0, 'Taken down notice must be immediately evicted from display screens');
    console.log('✓ Test 8 Passed: Notice taken down and immediately evicted from TV broadcast.');

    console.log('=== ALL PHASE 3A VERIFICATION CHECKS PASSED SUCCESSFULLY ===');
  } finally {
    if (createdAnnouncementId) {
      await query('DELETE FROM announcement_displays WHERE announcement_id = $1', [createdAnnouncementId]);
      await query('DELETE FROM announcements WHERE id = $1', [createdAnnouncementId]);
    }
    server.close();
  }
}

runPhase3aTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Phase 3a Test FAILED:', err);
    process.exit(1);
  });
