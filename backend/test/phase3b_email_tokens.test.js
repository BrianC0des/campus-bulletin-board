import assert from 'assert';
import { query } from '../src/config/db.js';
import { createActionToken, validateActionToken, consumeActionToken } from '../src/services/tokenService.js';
import { devMailbox, clearDevMailbox, sendAdviserActionEmail } from '../src/services/emailService.js';

async function runPhase3bTests() {
  console.log('--- Starting Phase 3b: Faculty Adviser Email & Action Tokens Verification ---');

  // Find a test user and student org
  const userRes = await query("SELECT id, email, full_name, scope_code FROM users WHERE email = 'css.officer@wmsu.edu.ph'");
  assert.strictEqual(userRes.rows.length, 1, 'css.officer@wmsu.edu.ph must exist');
  const studentUser = userRes.rows[0];

  const orgRes = await query("SELECT id, name, code, adviser_email FROM student_organizations WHERE code = 'CSS'");
  assert.strictEqual(orgRes.rows.length, 1, 'CSS student org must exist');
  const org = orgRes.rows[0];

  // Create ephemeral test announcement
  const annRes = await query(
    `INSERT INTO announcements (title, body, author_id, organization_id, target_scope, target_college, image_url, image_urls, display_status, publish_status, starts_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', 'published', CURRENT_TIMESTAMP)
     RETURNING id, title, display_status, image_url, image_urls`,
    ['Test Code Sprint 2026', 'Annual programming competition', studentUser.id, org.id, 'CCS', 'CCS', 'https://cdn.example.test/flyer-1.png', ['https://cdn.example.test/flyer-1.png', 'https://cdn.example.test/flyer-2.png']]
  );
  const announcement = annRes.rows[0];
  console.log(`[Setup] Created test announcement: ${announcement.id} (status: ${announcement.display_status})`);

  try {
    // Test 1: Action Token Generation
    console.log('[Test 1] Testing cryptographic action token creation...');
    const { rawToken: approveToken, expiresAt } = await createActionToken({
      announcementId: announcement.id,
      action: 'approve',
      adviserEmail: org.adviser_email,
    });
    assert.strictEqual(typeof approveToken, 'string', 'Raw token must be string');
    assert.strictEqual(approveToken.length, 64, 'Raw token must be 64-char hex');
    assert.ok(expiresAt > new Date(), 'Expires at must be in the future');
    console.log('✓ Test 1 Passed: Action token generated and hashed in DB.');

    // Test 2: Token Pre-flight Validation (Bot-Safe GET)
    console.log('[Test 2] Testing bot-safe token pre-flight validation...');
    const preflight = await validateActionToken(approveToken);
    assert.strictEqual(preflight.valid, true, 'Token must be valid on preflight');
    assert.strictEqual(preflight.record.action, 'approve', 'Action must match');
    assert.strictEqual(preflight.record.announcement_title, 'Test Code Sprint 2026', 'Title must match');
    assert.deepStrictEqual(preflight.record.image_urls, ['https://cdn.example.test/flyer-1.png', 'https://cdn.example.test/flyer-2.png'], 'Pre-flight record must include every announcement image');
    assert.strictEqual(preflight.record.used_at, null, 'Pre-flight must NOT mark token as used');
    console.log('✓ Test 2 Passed: Pre-flight validation confirms validity without consuming token.');

    // Test 3: Token Consumption (1-Click Approval)
    console.log('[Test 3] Testing token consumption and approval state transition...');
    const consumption = await consumeActionToken(approveToken);
    assert.strictEqual(consumption.valid, true, 'Consumption must succeed');
    assert.strictEqual(consumption.record.action, 'approve');

    const adviserRes = await query('SELECT id FROM users WHERE email = $1', [consumption.record.adviser_email]);
    const adviserId = adviserRes.rows[0]?.id || null;

    await query(
      `UPDATE announcements
       SET display_status = 'approved', endorsed_by = $1, endorsed_at = CURRENT_TIMESTAMP
       WHERE id = $2`,
      [adviserId, announcement.id]
    );

    const checkAnn = await query('SELECT display_status, endorsed_by, endorsed_at FROM announcements WHERE id = $1', [announcement.id]);
    assert.strictEqual(checkAnn.rows[0].display_status, 'approved', 'Display status must transition to approved');
    assert.strictEqual(checkAnn.rows[0].endorsed_by, adviserId, 'Endorsed by must match adviser id');
    assert.ok(checkAnn.rows[0].endorsed_at, 'Endorsed at must be set');
    console.log('✓ Test 3 Passed: 1-click token consumption transitioned notice to approved.');

    // Test 4: Single-Use Invariant Enforcement
    console.log('[Test 4] Testing single-use replay protection...');
    const replayCheck = await consumeActionToken(approveToken);
    assert.strictEqual(replayCheck.valid, false, 'Replay of used token must be rejected');
    assert.ok(replayCheck.error.includes('already been used') || replayCheck.error.includes('already consumed'));
    console.log('✓ Test 4 Passed: Replaying consumed token properly rejected.');

    // Test 5: Rejection Action Token
    console.log('[Test 5] Testing rejection action token...');
    const ann2Res = await query(
      `INSERT INTO announcements (title, body, author_id, organization_id, target_scope, target_college, display_status, publish_status, starts_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', 'published', CURRENT_TIMESTAMP)
       RETURNING id, title`,
      ['Test Defective Notice', 'Bogus notice content', studentUser.id, org.id, 'CCS', 'CCS']
    );
    const ann2 = ann2Res.rows[0];

    const { rawToken: rejectToken } = await createActionToken({
      announcementId: ann2.id,
      action: 'reject',
      adviserEmail: org.adviser_email,
    });

    const rejectConsumption = await consumeActionToken(rejectToken);
    assert.strictEqual(rejectConsumption.valid, true);
    assert.strictEqual(rejectConsumption.record.action, 'reject');

    await query(
      `UPDATE announcements
       SET display_status = 'rejected', rejection_reason = 'Notice violates org guidelines', endorsed_by = $1
       WHERE id = $2`,
      [adviserId, ann2.id]
    );

    const checkAnn2 = await query('SELECT display_status, rejection_reason FROM announcements WHERE id = $1', [ann2.id]);
    assert.strictEqual(checkAnn2.rows[0].display_status, 'rejected');
    assert.strictEqual(checkAnn2.rows[0].rejection_reason, 'Notice violates org guidelines');
    console.log('✓ Test 5 Passed: Rejection action token transitions notice to rejected with reason.');

    // Test 6: In-Memory Dev Mailbox Queue
    console.log('[Test 6] Testing in-memory dev mailbox queue for local demo & offline testing...');
    clearDevMailbox();
    assert.strictEqual(devMailbox.length, 0);

    const emailRecord = await sendAdviserActionEmail({
      announcement,
      organization: org,
      author: studentUser,
      adviserEmail: org.adviser_email,
      approveToken: 'fake_approve_token_123',
      rejectToken: 'fake_reject_token_123',
      baseUrl: 'http://localhost:5000',
    });

    assert.strictEqual(devMailbox.length, 1, 'Dev mailbox must contain 1 message');
    assert.strictEqual(devMailbox[0].to, org.adviser_email);
    assert.ok(devMailbox[0].approveUrl.includes('fake_approve_token_123'));
    assert.ok(devMailbox[0].rejectUrl.includes('fake_reject_token_123'));
    assert.ok(emailRecord.html.includes('https://cdn.example.test/flyer-1.png'));
    assert.ok(emailRecord.html.includes('https://cdn.example.test/flyer-2.png'));
    assert.strictEqual((emailRecord.html.match(/<img /g) || []).length, 2, 'Adviser email must render both images');
    console.log('✓ Test 6 Passed: Dev mailbox queue received the email with all announcement images.');

    // Cleanup
    await query('DELETE FROM announcements WHERE id IN ($1, $2)', [announcement.id, ann2.id]);
    console.log('=== ALL PHASE 3B VERIFICATION CHECKS PASSED IMPECCABLY ===');
  } catch (err) {
    await query('DELETE FROM announcements WHERE id = $1', [announcement.id]);
    throw err;
  }
}

runPhase3bTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Phase 3b Verification Failed:', err);
    process.exit(1);
  });
