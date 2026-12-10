import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import { query, pool } from '../src/config/db.js';
import authRoutes from '../src/routes/auth.js';
import announcementRoutes from '../src/routes/announcements.js';
import displayRoutes from '../src/routes/displays.js';
import pairingRoutes from '../src/routes/pairing.js';
import collegeRoutes from '../src/routes/colleges.js';
import { errorHandler } from '../src/middleware/errors.js';

const seededPassword = process.env.SEED_DEFAULT_PASSWORD;
if (!seededPassword) throw new Error('Set SEED_DEFAULT_PASSWORD for database-backed announcement tests.');

async function runPhase3aTests() {
  console.log('=== RUNNING PHASE 3A: 3NF ANNOUNCEMENTS & MODERATION TEST ===');

  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRoutes);
  app.use('/api/announcements', announcementRoutes);
  app.use('/api/displays', displayRoutes);
  app.use('/api/pairing', pairingRoutes);
  app.use('/api/colleges', collegeRoutes);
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
  let rejectionAnnouncementId = null;
  let combinedAnnouncementId = null;
  let testDisplayId = null;

  try {
    // 0. Authenticate seeded role accounts
    console.log('[Setup] Logging in test role accounts & preparing display...');
    
    // Seeded accounts use SEED_DEFAULT_PASSWORD and must complete the enforced first-login change
    // before any protected route; the session token stays valid after the change.
    const loginSeeded = async (email) => {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: seededPassword })
      });
      if (loginRes.status !== 200) return { status: loginRes.status };
      const data = await loginRes.json();
      if (!data.user?.must_change_password) return { status: 200, token: data.token, user: data.user };
      const changedPassword = `${seededPassword}-changed`;
      const changeRes = await fetch(`${baseUrl}/api/auth/change-password`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ current_password: seededPassword, new_password: changedPassword, confirm_password: changedPassword })
      });
      assert.equal(changeRes.status, 200, `${email} must complete the first-login password change`);
      const changed = await changeRes.json();
      return { status: 200, token: data.token, user: changed.user };
    };

    // Student Org Officer (can_submit: true, can_publish: false)
    const studentLogin = await loginSeeded('css.officer@wmsu.edu.ph');
    assert.equal(studentLogin.status, 200, 'Student officer login must succeed');
    studentToken = studentLogin.token;
    studentUser = studentLogin.user;
    assert.equal(studentUser.can_submit, true);
    assert.equal(studentUser.can_publish, false);

    // CCS Scope Coordinator (can_submit: true, can_publish: true)
    const ccsLogin = await loginSeeded('ccs.admin@wmsu.edu.ph');
    assert.equal(ccsLogin.status, 200, 'CCS Admin login must succeed');
    ccsAdminToken = ccsLogin.token;
    ccsAdminUser = ccsLogin.user;

    // COE Scope Coordinator (for cross-scope checks)
    const coeLogin = await loginSeeded('coe.admin@wmsu.edu.ph');
    assert.equal(coeLogin.status, 200, 'COE Admin login must succeed');
    coeAdminToken = coeLogin.token;

    // Tech Assistant (can_submit: false)
    const techLogin = await loginSeeded('tech.assistant@wmsu.edu.ph');
    assert.equal(techLogin.status, 200, 'Tech assistant login must succeed');
    techAssistantToken = techLogin.token;

    // Ensure a paired CCS display exists for testing the real screen feed
    const displayRes = await query(
      `INSERT INTO displays (pairing_code, name, location, department, scope_code, is_paired, paired_at, paired_by)
       VALUES ('TEST99', 'CCS Lobby Kiosk Screen', 'CCS Lobby', 'CCS', 'CCS', TRUE, CURRENT_TIMESTAMP, $1)
       RETURNING id`,
      [ccsAdminUser.id]
    );
    testDisplayId = displayRes.rows[0].id;
    const displayCredential = crypto.randomBytes(32).toString('base64url');
    const displayCredentialHash = crypto.createHash('sha256').update(displayCredential).digest('hex');
    await query(
      `INSERT INTO display_credentials (display_id, credential_hash, status, activated_at)
       VALUES ($1, $2, 'active', CURRENT_TIMESTAMP)`,
      [testDisplayId, displayCredentialHash]
    );
    const fetchDisplayFeed = () => fetch(`${baseUrl}/api/displays/active-content`, {
      headers: { Authorization: `Display ${displayCredential}` },
    });

    // A Content Manager + Publisher must retain both capabilities and may submit directly.
    assert.equal(ccsAdminUser.can_submit, true, 'CCS Publisher must also have Content Manager submission capability');
    assert.equal(ccsAdminUser.can_publish, true, 'CCS Publisher must retain publishing capability');
    const combinedPostRes = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ccsAdminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Combined role verification', body: 'Combined Content Manager and Publisher.' })
    });
    assert.equal(combinedPostRes.status, 201, 'Combined role must be allowed to submit');
    const combinedData = await combinedPostRes.json();
    combinedAnnouncementId = combinedData.announcement.id;
    assert.equal(combinedData.announcement.publish_status, 'published');
    assert.equal(combinedData.announcement.display_status, 'approved', 'Combined role submission must be approved');
    console.log('✓ Combined Content Manager + Publisher submission and approval verified.');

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

    // 2. Organization ID scope enforcement on create
    console.log('[Test 2] Testing organization_id validation and scope isolation...');
    const invalidOrgRes = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        title: 'Org Notice',
        organization_id: '00000000-0000-0000-0000-000000000000'
      })
    });
    assert.equal(invalidOrgRes.status, 400, 'Invalid organization_id must return 400');
    console.log('✓ Test 2 Passed: Bogus organization_id rejected.');

    // 3. Student Org creates notice (3NF insert, author_id, target_scope, pending status)
    console.log('[Test 3] Testing student org notice submission against 3NF schema...');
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
        category: 'event',
        display_ids: JSON.stringify([testDisplayId])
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
    const persistedAssignment = await query(
      'SELECT display_id, assigned_by FROM announcement_displays WHERE announcement_id = $1',
      [createdAnnouncementId]
    );
    assert.equal(persistedAssignment.rowCount, 1, 'Requested display assignment must persist in the join table');
    assert.equal(persistedAssignment.rows[0].display_id, testDisplayId);
    assert.equal(persistedAssignment.rows[0].assigned_by, studentUser.id);
    console.log('✓ Test 3 Passed: 3NF pending submission and display assignment persisted.');

    // 4. Verify pending announcement does NOT appear on real physical TV screen endpoint
    console.log('[Test 4] Verifying pending notice does NOT appear on real display active-content feed...');
    const kioskPendingRes = await fetchDisplayFeed();
    assert.equal(kioskPendingRes.status, 200);
    const kioskPendingData = await kioskPendingRes.json();
    const slidesPending = kioskPendingData.announcements || [];
    const isPendingInFeed = slidesPending.some((slide) => slide.id === createdAnnouncementId || slide.announcement_id === createdAnnouncementId);
    assert.equal(isPendingInFeed, false, 'Pending notice must NOT appear on physical screen feed');
    console.log('✓ Test 4 Passed: Real screen endpoint (/active-content) filters out pending notice.');

    // 4b. Pending notice cannot be shared to Facebook, even by a Facebook manager
    const fbPendingRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/facebook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ccsAdminToken}` }
    });
    assert.equal(fbPendingRes.status, 400, 'Pending notice must not be shareable to Facebook');
    assert.match((await fbPendingRes.json()).error, /Only approved/);
    console.log('✓ Test 4b Passed: Pending notice blocked from Facebook.');

    // 5. Author can edit their own pending announcement (fixing typos)
    console.log('[Test 5] Verifying author can edit their own announcement...');
    const authorEditRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        title: 'CSS General Assembly 2026 (Room 304)',
        body: 'Updated venue for the assembly.'
      })
    });
    assert.equal(authorEditRes.status, 200, 'Student author must be allowed to edit their own notice');
    const editData = await authorEditRes.json();
    assert.equal(editData.announcement.title, 'CSS General Assembly 2026 (Room 304)');
    console.log('✓ Test 5 Passed: Author self-editing confirmed (findAnnouncement correctly returned author_id).');

    // A Content Manager without Publisher permission cannot approve or reject.
    const authorApproveRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/approve`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${studentToken}` }
    });
    assert.equal(authorApproveRes.status, 403, 'Submit-only Content Manager must not approve announcements');
    const authorRejectRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/reject`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Unauthorized rejection attempt' })
    });
    assert.equal(authorRejectRes.status, 403, 'Submit-only Content Manager must not reject announcements');
    console.log('✓ Unauthorized Content Manager approval/rejection blocked.');

    // 6. Cross-scope coordinator cannot approve notice
    console.log('[Test 6] Verifying COE coordinator cannot approve CCS notice...');
    const crossApproveRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${coeAdminToken}` }
    });
    assert.equal(crossApproveRes.status, 403, 'Cross-scope approval must be rejected with 403');
    console.log('✓ Test 6 Passed: Cross-tenant approval blocked by scope guard.');

    // 7. CCS Scope Coordinator approves notice
    console.log('[Test 7] Testing scope coordinator notice approval...');
    const approveRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsAdminToken}` }
    });
    assert.equal(approveRes.status, 200, 'CCS coordinator approval must succeed');
    const approveData = await approveRes.json();
    assert.equal(approveData.announcement.display_status, 'approved');
    assert.equal(approveData.announcement.endorsed_by, ccsAdminUser.id);
    assert.ok(approveData.announcement.endorsed_at);
    console.log('✓ Test 7 Passed: Notice approved, endorsed_by set, status flipped to approved.');

    // 8. Verify approved notice appears on real physical TV screen endpoint
    console.log('[Test 8] Verifying approved notice broadcasts on real display active-content feed...');
    const kioskApprovedRes = await fetchDisplayFeed();
    assert.equal(kioskApprovedRes.status, 200);
    const kioskApprovedData = await kioskApprovedRes.json();
    const slidesApproved = kioskApprovedData.announcements || [];
    const isApprovedInFeed = slidesApproved.some((slide) => slide.id === createdAnnouncementId || slide.announcement_id === createdAnnouncementId);
    assert.equal(isApprovedInFeed, true, 'Approved notice MUST appear on physical screen feed');
    console.log('✓ Test 8 Passed: Approved notice broadcasts on real physical screen feed.');

    // Publisher rejection is persisted with its reason.
    const rejectionPostRes = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Publisher rejection verification', body: 'This item will be rejected.' })
    });
    assert.equal(rejectionPostRes.status, 201);
    rejectionAnnouncementId = (await rejectionPostRes.json()).announcement.id;
    const publisherRejectRes = await fetch(`${baseUrl}/api/announcements/${rejectionAnnouncementId}/reject`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsAdminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Missing required details' })
    });
    assert.equal(publisherRejectRes.status, 200, 'Publisher rejection must succeed');
    const rejectedRow = (await query('SELECT display_status, rejection_reason FROM announcements WHERE id = $1', [rejectionAnnouncementId])).rows[0];
    assert.equal(rejectedRow.display_status, 'rejected');
    assert.equal(rejectedRow.rejection_reason, 'Missing required details');
    console.log('✓ Publisher rejection and reason persistence verified.');

    // 9. Emergency Takedown by Scope Coordinator & Immediate Screen Eviction
    console.log('[Test 9] Testing emergency takedown and real screen eviction...');
    const takedownRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/takedown`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ccsAdminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ reason: 'Schedule postponed' })
    });
    assert.equal(takedownRes.status, 200, 'Takedown must return 200');
    const takedownData = await takedownRes.json();
    assert.equal(takedownData.announcement.display_status, 'taken_down');
    assert.equal(takedownData.announcement.takedown_by, ccsAdminUser.id);
    assert.equal(takedownData.announcement.takedown_reason, 'Schedule postponed');

    // Query real physical screen feed: taken-down announcement must be immediately evicted
    const kioskEvictedRes = await fetch(`${baseUrl}/api/displays/active-content?display_id=${testDisplayId}`);
    const kioskEvictedData = await kioskEvictedRes.json();
    const slidesEvicted = kioskEvictedData.announcements || [];
    const isEvictedInFeed = slidesEvicted.some((slide) => slide.id === createdAnnouncementId || slide.announcement_id === createdAnnouncementId);
    assert.equal(isEvictedInFeed, false, 'Taken-down notice must be immediately evicted from screen feed');
    console.log('✓ Test 9 Passed: Emergency takedown immediately evicts announcement from physical screens.');

    // 9b. Taken-down notice cannot be shared to Facebook either
    const fbTakenDownRes = await fetch(`${baseUrl}/api/announcements/${createdAnnouncementId}/facebook`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ccsAdminToken}` }
    });
    assert.equal(fbTakenDownRes.status, 400, 'Taken-down notice must not be shareable to Facebook');
    assert.match((await fbTakenDownRes.json()).error, /Only approved/);
    console.log('✓ Test 9b Passed: Taken-down notice blocked from Facebook.');

    // 10. Facebook Config Routes Capability Guard Check
    console.log('[Test 10] Testing Facebook config capability guards (requireCanManageFacebook)...');
    const fbStatusRes = await fetch(`${baseUrl}/api/announcements/facebook/status?college=CCS`, {
      headers: { Authorization: `Bearer ${studentToken}` }
    });
    assert.equal(fbStatusRes.status, 403, 'User without can_manage_facebook must receive 403 on /facebook/status');

    const fbConfigRes = await fetch(`${baseUrl}/api/announcements/facebook/config`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ page_id: '123', access_token: 'token', college: 'CCS' })
    });
    assert.equal(fbConfigRes.status, 403, 'User without can_manage_facebook must receive 403 on /facebook/config');
    console.log('✓ Test 10 Passed: Facebook configuration endpoints strictly guarded by capability flag.');

    // 11. Student priority elevation blocked
    console.log('[Test 11] Verifying student cannot elevate notice to emergency priority...');
    const emergencyAttemptRes = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        title: 'Student Attempted Emergency Notice',
        priority: 'emergency',
        target_scope: 'CCS'
      })
    });
    assert.equal(emergencyAttemptRes.status, 201);
    const emergencyAnn = (await emergencyAttemptRes.json()).announcement;
    assert.equal(emergencyAnn.priority, 'normal', 'Student priority must be downgraded to normal');
    await query('DELETE FROM announcements WHERE id = $1', [emergencyAnn.id]);
    console.log('✓ Test 11 Passed: Emergency priority escalation prevented on submit.');

    // 12. Student editing an approved post forces it back to pending review
    console.log('[Test 12] Testing anti-tampering: student editing approved post returns to pending...');
    // Create new student notice and approve it
    const postRes = await fetch(`${baseUrl}/api/announcements`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        title: 'Harmless CSS Notice',
        target_scope: 'CCS',
        display_ids: JSON.stringify([testDisplayId])
      })
    });
    const harmlessAnnId = (await postRes.json()).announcement.id;

    // Approve it as coordinator
    await fetch(`${baseUrl}/api/announcements/${harmlessAnnId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsAdminToken}` }
    });

    // Student tampers / edits approved post
    const tamperRes = await fetch(`${baseUrl}/api/announcements/${harmlessAnnId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ title: 'Tampered Notice Title After Approval' })
    });
    assert.equal(tamperRes.status, 200);

    // Verify it returned to pending in the database
    const tamperedCheck = await query('SELECT display_status, endorsed_by FROM announcements WHERE id = $1', [harmlessAnnId]);
    assert.equal(tamperedCheck.rows[0].display_status, 'pending', 'Tampered notice must return to pending review');
    assert.equal(tamperedCheck.rows[0].endorsed_by, null, 'Endorsement must be cleared on student edit');

    // Verify it is immediately evicted from the screen feed
    const tamperScreenRes = await fetch(`${baseUrl}/api/displays/active-content?display_id=${testDisplayId}`);
    const tamperScreenData = await tamperScreenRes.json();
    const isTamperedInFeed = (tamperScreenData.announcements || []).some((s) => s.id === harmlessAnnId);
    assert.equal(isTamperedInFeed, false, 'Tampered notice must not be shown on physical screens');
    console.log('✓ Test 12 Passed: Post-approval student edit safely reverts to pending & leaves screen feed.');

    // 13. Student cannot resurrect taken-down post
    console.log('[Test 13] Verifying student cannot edit or resurrect taken-down announcement...');
    // Approve and then takedown
    await fetch(`${baseUrl}/api/announcements/${harmlessAnnId}/approve`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${ccsAdminToken}` }
    });
    await fetch(`${baseUrl}/api/announcements/${harmlessAnnId}/takedown`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${ccsAdminToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ reason: 'Admin emergency takedown' })
    });

    // Student attempts to edit taken-down notice
    const resurrectRes = await fetch(`${baseUrl}/api/announcements/${harmlessAnnId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${studentToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ title: 'Trying to resurrect' })
    });
    assert.equal(resurrectRes.status, 403, 'Editing taken-down notice must be rejected with 403');
    await query('DELETE FROM announcements WHERE id = $1', [harmlessAnnId]);
    console.log('✓ Test 13 Passed: Taken-down announcement is locked against submitter edits.');

    // 14. Pairing through the real routes, with capability checks
    console.log('[Test 14] Testing display pairing, scope_code and permission guards...');
    const send = (path, method, authValue, body) => fetch(`${baseUrl}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(authValue ? { Authorization: `Bearer ${authValue}` } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const createCodeIssuer = () => {
      const credential = crypto.randomBytes(32).toString('base64url');
      const credentialHash = crypto.createHash('sha256').update(credential).digest('hex');
      return {
        issue: (previousCode) => fetch(`${baseUrl}/api/pairing/code`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(previousCode ? { Authorization: `Display ${credential}` } : {}),
          },
          body: JSON.stringify({ credentialHash, ...(previousCode ? { previousCode } : {}) }),
        }),
        status: () => fetch(`${baseUrl}/api/pairing/status`, {
          headers: { Authorization: `Display ${credential}` },
        }),
      };
    };
    const pairingSession = createCodeIssuer();
    const codeRes = await pairingSession.issue();
    assert.equal(codeRes.status, 200, 'Screen must receive a pairing code');
    const { pairingCode } = await codeRes.json();
    try {
      const before = await (await pairingSession.status()).json();
      assert.equal(before.isPaired, false);
      const pairBody = { code: pairingCode, name: 'Pairing Test Screen', department: 'CCS' };
      assert.equal((await send('/pairing/pair', 'POST', studentToken, pairBody)).status, 403, 'Student cannot pair');
      assert.equal((await send('/pairing/pair', 'POST', ccsAdminToken, pairBody)).status, 200, 'Unit admin can pair');
      const after = await (await pairingSession.status()).json();
      assert.equal(after.isPaired, true);
      const row = await query('SELECT scope_code, paired_by FROM displays WHERE id = $1', [after.displayId]);
      assert.equal(row.rows[0].scope_code, 'CCS');
      assert.equal(row.rows[0].paired_by, ccsAdminUser.id);
      const target = `/displays/${after.displayId}`;
      assert.equal((await send(target, 'PATCH', studentToken, { rotation_speed: 20 })).status, 403, 'Student cannot edit');
      assert.equal((await send(target, 'DELETE', studentToken)).status, 403, 'Student cannot delete');
      assert.equal((await send(`${target}/unregister`, 'POST', studentToken)).status, 403, 'Student cannot unregister');
      assert.equal((await send(target, 'PATCH', ccsAdminToken, { department: 'CCS', rotation_speed: 20 })).status, 200);
      assert.equal((await send('/colleges', 'POST', studentToken, { code: 'ZZTEST', name: 'Should Fail' })).status, 403, 'Student cannot add a unit');
      assert.equal((await send('/colleges/CCS/logo', 'DELETE', studentToken)).status, 403, 'Student cannot remove a logo');
      assert.equal((await send(target, 'DELETE', ccsAdminToken)).status, 200, 'Unit admin can delete');
    } finally {
      await query('DELETE FROM displays WHERE pairing_code = $1', [pairingCode]);
    }
    console.log('✓ Test 14 Passed: Pairing works end to end and display/unit routes are guarded.');

    // 15. Verify 3-minute grace window across 2 code rotations (pairing_code_prev2)
    console.log('[Test 15] Testing 3-minute pairing grace window across multi-generation code rotations...');
    const issueRotationCode = createCodeIssuer();
    const r1 = await (await issueRotationCode.issue()).json();
    const codeGen1 = r1.pairingCode;
    assert.ok(codeGen1, 'First generation code generated');

    // 1st rotation: codeGen1 becomes previous_pairing_code
    const r2 = await (await issueRotationCode.issue(codeGen1)).json();
    const codeGen2 = r2.pairingCode;
    assert.notEqual(codeGen1, codeGen2, 'Second generation code rotated');

    // 2nd rotation: codeGen1 shifts to pairing_code_prev2, codeGen2 becomes previous_pairing_code
    const r3 = await (await issueRotationCode.issue(codeGen2)).json();
    const codeGen3 = r3.pairingCode;
    assert.notEqual(codeGen2, codeGen3, 'Third generation code rotated');

    const checkDb = await query(
      'SELECT pairing_code, previous_pairing_code, pairing_code_prev2 FROM displays WHERE pairing_code = $1',
      [codeGen3]
    );
    assert.equal(checkDb.rows[0].pairing_code, codeGen3, 'Current code matches gen 3');
    assert.equal(checkDb.rows[0].previous_pairing_code, codeGen2, 'previous_pairing_code matches gen 2');
    assert.equal(checkDb.rows[0].pairing_code_prev2, codeGen1, 'pairing_code_prev2 matches gen 1');

    // Admin pairs using the 2-generation-old code (codeGen1)
    const pairGen1Res = await send('/pairing/pair', 'POST', ccsAdminToken, {
      code: codeGen1,
      name: 'Grace Window Display',
      department: 'CCS'
    });
    assert.equal(pairGen1Res.status, 200, 'Admin can successfully claim display using code from 2 rotations back (3-minute window)');
    const pairedCheck = await (await issueRotationCode.status()).json();
    assert.equal(pairedCheck.isPaired, true, 'Display is marked as paired across the rotation chain');

    // Clean up
    await query('DELETE FROM displays WHERE id = $1', [pairedCheck.displayId]);

    // 3rd rotation eviction: verify that after 3 rotations, gen 1 is evicted and cannot be paired
    const issueEvictionCode = createCodeIssuer();
    const e1 = (await (await issueEvictionCode.issue()).json()).pairingCode;
    const e2 = (await (await issueEvictionCode.issue(e1)).json()).pairingCode;
    const e3 = (await (await issueEvictionCode.issue(e2)).json()).pairingCode;
    const e4 = (await (await issueEvictionCode.issue(e3)).json()).pairingCode;

    // e1 has been pushed out of the chain (e4=current, e3=prev, e2=prev2)
    const evictedPairRes = await send('/pairing/pair', 'POST', ccsAdminToken, {
      code: e1,
      name: 'Evicted Code Display',
      department: 'CCS'
    });
    assert.equal(evictedPairRes.status, 404, 'Code evicted after 3 rotations must be rejected with 404');
    await query('DELETE FROM displays WHERE pairing_code = $1', [e4]);
    console.log('✓ Test 15 Passed: 3-minute grace window and rotation chain eviction verified.');

    console.log('=== ALL PHASE 3A VERIFICATION CHECKS PASSED IMPECCABLY ===');
  } finally {
    for (const announcementId of [createdAnnouncementId, rejectionAnnouncementId, combinedAnnouncementId].filter(Boolean)) {
      await query('DELETE FROM announcement_displays WHERE announcement_id = $1', [announcementId]);
      await query('DELETE FROM announcements WHERE id = $1', [announcementId]);
    }
    if (testDisplayId) {
      await query('DELETE FROM announcement_displays WHERE display_id = $1', [testDisplayId]);
      await query('DELETE FROM displays WHERE id = $1', [testDisplayId]);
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
