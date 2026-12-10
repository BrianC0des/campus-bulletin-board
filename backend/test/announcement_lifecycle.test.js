// Announcement lifecycle: HTML escaping, schedule validation, atomic review decisions.
// Needs a seeded database. Calls the real router with a stubbed signed-in user.
import assert from 'node:assert/strict';
import express from 'express';
import { query, pool } from '../src/config/db.js';
import { createActionToken } from '../src/services/tokenService.js';
import { applyAdviserDecision, applyPublishRequestDecision } from '../src/services/announcementReviewService.js';
import { sendAdviserActionEmail, devMailbox } from '../src/services/emailService.js';
import { escapeHtml, safeImageUrl, normalizeDateTime } from '../src/utils/announcementText.js';
import router from '../src/routes/announcements.js';

const XSS = '<script>alert(1)</script>';
const created = [];
const displays = [];

async function run() {
  const author = (await query("SELECT id FROM users WHERE email = 'css.officer@wmsu.edu.ph'")).rows[0];
  const org = (await query("SELECT id, adviser_email FROM student_organizations WHERE code = 'CSS'")).rows[0];
  const adviserEmail = org.adviser_email;

  const makeNotice = async (title = 'Lifecycle test') => {
    const row = (await query(
      `INSERT INTO announcements (title, body, author_id, organization_id, target_scope, target_college,
                                  display_status, publish_status, starts_at)
       VALUES ($1, $2, $3, $4, 'CCS', 'CCS', 'pending', 'published', CURRENT_TIMESTAMP) RETURNING id`,
      [title, XSS, author.id, org.id]
    )).rows[0];
    created.push(row.id);
    return row.id;
  };
  const token = async (announcementId, action) =>
    (await createActionToken({ announcementId, action, adviserEmail })).rawToken;
  const statusOf = async (id) =>
    (await query('SELECT display_status FROM announcements WHERE id = $1', [id])).rows[0].display_status;

  // Text helpers
  assert.equal(escapeHtml(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  assert.equal(safeImageUrl('javascript:alert(1)'), '');
  assert.equal(safeImageUrl('//evil.test/x.png'), '');
  assert.equal(safeImageUrl('/uploads/a.png'), '/uploads/a.png');
  assert.equal(normalizeDateTime('2027-01-05T08:00'), '2027-01-05T00:00:00.000Z');
  assert.equal(normalizeDateTime('2027-01-05T00:00:00.000Z'), '2027-01-05T00:00:00.000Z');
  assert.equal(normalizeDateTime('2027-02-30'), null);
  assert.equal(normalizeDateTime('1'), null);

  // Email markup
  await sendAdviserActionEmail({
    announcement: { id: 'x', title: XSS, body: XSS, image_url: 'javascript:alert(1)' },
    organization: { name: XSS }, author: { full_name: XSS },
    adviserEmail, approveToken: 'a', rejectToken: 'b',
  });
  assert.ok(!devMailbox[0].html.includes('<script>'));
  assert.ok(!devMailbox[0].html.includes('javascript:'));

  // HTTP: preview page and schedule validation
  const student = {
    id: author.id, scope_code: 'CCS', organization_id: org.id,
    can_submit: true, can_publish: false, status: 'active',
  };
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = app.listen(0);
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const noticeId = await makeNotice(XSS);
    const html = await (await fetch(`${url}/action?token=${await token(noticeId, 'approve')}`)).text();
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(!html.includes('<script>'));
  } finally {
    server.close();
  }

  // Create/update handlers are invoked directly; auth middleware is covered by the phase tests
  const invoke = async (method, path, body, params = {}) => {
    const layer = router.stack.find((l) => l.route?.path === path && l.route.methods[method]);
    const handler = layer.route.stack.at(-1).handle;
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    let failure;
    await handler(
      { body, params, user: student, headers: {}, protocol: 'http', get: () => 'localhost' },
      res,
      (err) => { failure = err; }
    );
    if (failure) throw failure;
    return res;
  };

  const future = new Date(Date.now() + 30 * 86400000).toISOString();
  const scheduled = await invoke('post', '/', { title: 'Far future', starts_at: future });
  assert.equal(scheduled.code, 201, 'start more than 7 days ahead without an end date must work');
  created.push(scheduled.body.announcement.id);
  const id = scheduled.body.announcement.id;
  // Moderation is a separate gate; only an approved future notice is 'scheduled'.
  await query("UPDATE announcements SET display_status = 'approved' WHERE id = $1", [id]);
  assert.equal((await query('SELECT status FROM v_announcements WHERE id = $1', [id])).rows[0].status, 'scheduled');

  assert.equal((await invoke('post', '/', { title: 'x', ends_at: '2020-01-01T00:00:00Z' })).code, 400);
  assert.equal((await invoke('post', '/', { title: 'x', starts_at: 'tomorrow' })).code, 400);
  assert.equal((await invoke('put', '/:id', { ends_at: new Date().toISOString() }, { id })).code, 400);

  // Drafts get no adviser links; publishing does; editing the content replaces them
  const openTokens = async (annId) => (await query(
    'SELECT id FROM action_tokens WHERE announcement_id = $1 AND used_at IS NULL', [annId]
  )).rows.map((r) => r.id);
  const draft = await invoke('post', '/', { title: 'Draft', publish_status: 'draft' });
  const draftId = draft.body.announcement.id;
  created.push(draftId);
  const draftState = (await query('SELECT publish_status, display_status FROM announcements WHERE id = $1', [draftId])).rows[0];
  assert.equal(draftState.publish_status, 'draft');
  assert.equal(draftState.display_status, 'pending');
  assert.equal((await openTokens(draftId)).length, 0);
  await invoke('put', '/:id', { publish_status: 'published' }, { id: draftId });
  const first = await openTokens(draftId);
  assert.equal(first.length, 2);
  await invoke('put', '/:id', { body: 'edited after the email went out' }, { id: draftId });
  const second = await openTokens(draftId);
  assert.equal(second.length, 2);
  assert.ok(second.every((t) => !first.includes(t)));
  await invoke('put', '/:id', { starts_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() }, { id: draftId });
  const third = await openTokens(draftId);
  assert.equal(third.length, 2);
  assert.ok(third.every((t) => !second.includes(t)), 'schedule edits must invalidate the previous adviser links');

  // Concurrent approve + reject: exactly one wins and one audit row is written
  const raced = await makeNotice();
  // Issue both links before either decision starts; otherwise the first decision
  // can complete before the second token is inserted, leaving a late stale link.
  const approveToken = await token(raced, 'approve');
  const rejectToken = await token(raced, 'reject');
  const results = await Promise.all([
    applyAdviserDecision(approveToken, '127.0.0.1'),
    applyAdviserDecision(rejectToken, '127.0.0.1'),
  ]);
  assert.equal(results.filter((r) => r.valid).length, 1);
  assert.equal((await query('SELECT 1 FROM audit_logs WHERE target_id = $1', [raced])).rowCount, 1);
  assert.equal((await query('SELECT count(*) FROM action_tokens WHERE announcement_id = $1 AND used_at IS NULL', [raced])).rows[0].count, '0', 'one adviser decision must invalidate both outstanding links');

  // A taken-down notice cannot be revived from an old email
  const down = await makeNotice();
  const stale = await token(down, 'approve');
  await query("UPDATE announcements SET display_status = 'taken_down' WHERE id = $1", [down]);
  assert.equal((await applyAdviserDecision(stale, '127.0.0.1')).valid, false);
  assert.equal(await statusOf(down), 'taken_down');

  // Rollback: make the audit insert (the last write) fail inside the transaction
  const withFailingAudit = async (work) => {
    const connect = pool.connect;
    pool.connect = async () => {
      const client = await connect.call(pool);
      return {
        query: (text, params) => (/INSERT INTO audit_logs/.test(text)
          ? Promise.reject(new Error('injected audit failure'))
          : client.query(text, params)),
        release: () => client.release(),
      };
    };
    try {
      await assert.rejects(work(), /injected audit failure/);
    } finally {
      pool.connect = connect;
    }
  };
  const rolled = await makeNotice();
  const retry = await token(rolled, 'approve');
  await withFailingAudit(() => applyAdviserDecision(retry, '127.0.0.1'));
  assert.equal(await statusOf(rolled), 'pending');
  assert.equal((await applyAdviserDecision(retry, '127.0.0.1')).valid, true);

  // Same for a cross-unit publish request
  const screen = (await query(
    "INSERT INTO displays (name, department, scope_code, is_paired) VALUES ('lifecycle-test', 'COE', 'COE', TRUE) RETURNING id"
  )).rows[0];
  displays.push(screen.id);

  // Expiration is calculated from starts_at/ends_at by the shared views; no background
  // mutation is required for expired content to disappear from a physical display feed.
  const expiredId = await makeNotice('Automatically expired notice');
  await query(
    `UPDATE announcements
     SET target_scope = 'COE', target_college = 'COE', display_status = 'approved',
         starts_at = CURRENT_TIMESTAMP - INTERVAL '2 hours',
         ends_at = CURRENT_TIMESTAMP - INTERVAL '1 hour'
     WHERE id = $1`, [expiredId]
  );
  await query(
    'INSERT INTO announcement_displays (announcement_id, display_id, assigned_by) VALUES ($1, $2, $3)',
    [expiredId, screen.id, author.id]
  );
  assert.equal((await query('SELECT status FROM v_announcements WHERE id = $1', [expiredId])).rows[0].status, 'expired');
  assert.equal((await query('SELECT 1 FROM v_display_screen_announcements WHERE announcement_id = $1', [expiredId])).rowCount, 0);

  const request = (await query(
    `INSERT INTO announcement_scope_requests (announcement_id, target_scope, requested_by)
     VALUES ($1, 'COE', $2) RETURNING id`,
    [rolled, author.id]
  )).rows[0];
  const decide = (ipAddress) => applyPublishRequestDecision({
    requestId: request.id, decision: 'approved', reviewerId: author.id, note: null, ipAddress,
  });
  await withFailingAudit(() => decide('127.0.0.1'));
  assert.equal((await query('SELECT 1 FROM announcement_displays WHERE announcement_id = $1', [rolled])).rowCount, 0);
  assert.equal((await query('SELECT status FROM announcement_scope_requests WHERE id = $1', [request.id])).rows[0].status, 'pending');
  assert.equal((await decide('127.0.0.1')).request.status, 'approved');
  assert.equal((await decide('127.0.0.1')).status, 409);

  console.log('=== ANNOUNCEMENT LIFECYCLE CHECKS PASSED ===');
}

try {
  await run();
} catch (err) {
  console.error('Announcement lifecycle test FAILED:', err);
  process.exitCode = 1;
} finally {
  await query('DELETE FROM announcements WHERE id = ANY($1::uuid[])', [created]);
  await query('DELETE FROM displays WHERE id = ANY($1::uuid[])', [displays]);
  await pool.end();
}
