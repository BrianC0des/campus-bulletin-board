#!/usr/bin/env node
/**
 * PASKIL one-shot health check.
 *
 * Read-only against configured databases and deployed HTTP endpoints.
 * Local verification commands are isolated by their existing test harness.
 * This script never logs credentials, tokens, password hashes, or connection URLs.
 *
 * Run from backend:
 *   npm run healthcheck
 *
 * Optional:
 *   node scripts/paskil-health-check.mjs --skip-local-tests
 *   node scripts/paskil-health-check.mjs --skip-db
 *   node scripts/paskil-health-check.mjs --skip-remote
 *   node scripts/paskil-health-check.mjs --api=https://... --frontend=https://...
 *   PASKIL_HEALTHCHECK_DATABASE_URL may override backend/.env DATABASE_URL (never printed).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import dotenv from 'dotenv';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(SCRIPT_DIR, '..');
const ROOT_DIR = path.resolve(BACKEND_DIR, '..');
const args = process.argv.slice(2);

const hasFlag = (flag) => args.includes(flag);
const getArg = (prefix) => args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);

dotenv.config({ path: path.join(BACKEND_DIR, '.env') });
if (process.env.PASKIL_HEALTHCHECK_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.PASKIL_HEALTHCHECK_DATABASE_URL;
}

const API_BASE = (getArg('--api=') || process.env.PASKIL_API_BASE_URL
  || 'https://campus-bulletin-backend.onrender.com').replace(/\/$/, '');
const FRONTEND_BASE = (getArg('--frontend=') || process.env.PASKIL_FRONTEND_URL
  || 'https://campus-bulletin-board.vercel.app').replace(/\/$/, '');

const results = [];
let failures = 0;
let warnings = 0;

function report(status, area, detail) {
  results.push({ status, area, detail });
  const icon = status === 'PASS' ? 'PASS' : status === 'FAIL' ? 'FAIL'
    : status === 'WARN' ? 'WARN' : status === 'SKIP' ? 'SKIP' : 'INFO';
  console.log(`[${icon.padEnd(4)}] ${area}: ${detail}`);
  if (status === 'FAIL') failures += 1;
  if (status === 'WARN') warnings += 1;
}

function safeUrl(value, fallback) {
  try {
    const url = new URL(value || fallback);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Unsupported protocol');
    return url.toString().replace(/\/$/, '');
  } catch {
    return fallback;
  }
}

async function fetchWithTimeout(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(12000), redirect: 'follow' });
}

function runLocalCommand(area, command, commandArgs, cwd) {
  console.log(`\n--- ${area} ---`);
  const result = spawnSync(command, commandArgs, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    env: process.env,
    timeout: 10 * 60 * 1000,
    maxBuffer: 20 * 1024 * 1024,
  });
  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  if (result.error) {
    report('FAIL', area, result.error.message);
    return;
  }
  if (result.status !== 0) {
    report('FAIL', area, `command exited with code ${result.status}`);
    return;
  }
  if (area === 'Frontend lint') {
    const summary = /✖\s+(\d+)\s+problems?\s+\((\d+)\s+errors?,\s+(\d+)\s+warnings?\)/u.exec(stdout + stderr);
    const errors = Number(summary?.[2] || 0);
    const warnings = Number(summary?.[3] || 0);
    report(errors > 0 ? 'FAIL' : warnings > 0 ? 'WARN' : 'PASS', area,
      `ESLint completed with ${errors} error(s) and ${warnings} warning(s)`);
    return;
  }
  if (area === 'Frontend build' && /chunks are larger than 500 kB/u.test(stdout + stderr)) {
    report('WARN', area, 'build succeeded, but Vite reported an oversized JavaScript chunk');
    return;
  }
  report('PASS', area, 'command completed successfully');
}

async function checkGit() {
  const run = (command) => spawnSync('git', command, { cwd: ROOT_DIR, encoding: 'utf8' });
  const branch = run(['branch', '--show-current']);
  const status = run(['status', '--porcelain']);
  if (branch.status !== 0 || status.status !== 0) {
    report('FAIL', 'Git', 'could not inspect repository state');
    return;
  }
  const branchName = branch.stdout.trim();
  const dirtyLines = status.stdout.trim().split('\n').filter(Boolean);
  const protectedUntracked = dirtyLines.some((line) => line.includes('backend/scripts/bootstrap_superadmin.cjs'));
  if (branchName !== 'main') {
    report('WARN', 'Git branch', `currently on ${branchName}; expected main for main-work verification`);
  } else {
    report('PASS', 'Git branch', 'on main');
  }
  if (dirtyLines.length === 0) {
    report('PASS', 'Git working tree', 'clean');
  } else {
    report('WARN', 'Git working tree', `${dirtyLines.length} uncommitted/untracked item(s); review before changing branches or committing`);
    if (protectedUntracked) {
      report('INFO', 'Super Admin bootstrap script', 'untracked script is present and was preserved; do not remove until account verification is complete');
    }
  }
}

async function checkRemote() {
  if (hasFlag('--skip-remote')) {
    report('SKIP', 'Remote checks', 'disabled by --skip-remote');
    return;
  }

  let apiHealth = false;
  try {
    const response = await fetchWithTimeout(`${API_BASE}/health`);
    const body = await response.json().catch(() => ({}));
    apiHealth = response.ok && body.status === 'ok';
    report(apiHealth ? 'PASS' : 'FAIL', 'Production API process health',
      `GET /health returned HTTP ${response.status}; status=${body.status || 'unknown'} (process-only check, not DB readiness)`);
  } catch (error) {
    report('FAIL', 'Production API process health', error.name === 'TimeoutError' ? 'request timed out' : 'endpoint unreachable');
  }

  for (const endpoint of ['/api/colleges', '/api/organizations/public']) {
    try {
      const response = await fetchWithTimeout(`${API_BASE}${endpoint}`);
      report(response.ok ? 'PASS' : 'FAIL', `Production API ${endpoint}`,
        `GET returned HTTP ${response.status}${response.ok ? '' : '; public API route may be unavailable'}`);
    } catch (error) {
      report('FAIL', `Production API ${endpoint}`, error.name === 'TimeoutError' ? 'request timed out' : 'endpoint unreachable');
    }
  }

  try {
    const response = await fetchWithTimeout(FRONTEND_BASE);
    const html = await response.text();
    if (!response.ok) {
      report('FAIL', 'Production frontend', `GET / returned HTTP ${response.status}`);
      return;
    }
    report('PASS', 'Production frontend', `homepage returned HTTP ${response.status}`);

    const assets = [...html.matchAll(/(?:src)=["']([^"']+\.js(?:\?[^"']*)?)["']/g)]
      .map((match) => new URL(match[1], FRONTEND_BASE).toString())
      .slice(0, 5);
    if (assets.length === 0) {
      report('WARN', 'Production frontend API configuration', 'could not locate JavaScript bundle URLs in the homepage');
      return;
    }

    let bundleContainsApi = false;
    for (const assetUrl of assets) {
      try {
        const assetResponse = await fetchWithTimeout(assetUrl);
        if (!assetResponse.ok) continue;
        const source = await assetResponse.text();
        if (source.includes(`${API_BASE}/api`) || source.includes(`${API_BASE.replace(/\/$/, '')}/api`)) {
          bundleContainsApi = true;
          break;
        }
      } catch {
        // Continue through the small set of entry bundles.
      }
    }
    report(bundleContainsApi ? 'PASS' : 'WARN', 'Production frontend API configuration',
      bundleContainsApi ? 'deployed JavaScript bundle contains the expected backend API base URL'
        : 'expected backend URL was not found in the first JavaScript bundles; inspect Vercel VITE_API_URL and redeploy if needed');
  } catch (error) {
    report('FAIL', 'Production frontend', error.name === 'TimeoutError' ? 'request timed out' : 'homepage unreachable');
  }
}

async function checkDatabase() {
  if (hasFlag('--skip-db')) {
    report('SKIP', 'Database checks', 'disabled by --skip-db');
    return;
  }
  if (!process.env.DATABASE_URL) {
    report('SKIP', 'Database checks', 'DATABASE_URL is not configured in backend/.env');
    return;
  }

  let pool;
  try {
    const databaseHost = new URL(process.env.DATABASE_URL).hostname;
    const isLocalDatabase = ['localhost', '127.0.0.1', '::1'].includes(databaseHost);
    report('INFO', 'Database target', isLocalDatabase ? 'local PostgreSQL (remote account/data checks will be skipped)' : 'remote PostgreSQL (account/data checks enabled; verify this is the intended environment)');
    ({ pool } = await import('../src/config/db.js'));
    const connection = await pool.query(
      'SELECT current_database() AS database_name, current_setting(\'server_version\') AS server_version'
    );
    report('PASS', 'Database connectivity',
      `connected to configured database "${connection.rows[0].database_name}" (PostgreSQL ${connection.rows[0].server_version})`);

    const expectedRelations = [
      'users', 'announcements', 'displays', 'org_units', 'student_organizations',
      'action_tokens', 'audit_logs', 'auth_sessions', 'v_display_screen_announcements',
    ];
    const relationResult = await pool.query(
      'SELECT name, to_regclass(\'public.\' || name) IS NOT NULL AS present FROM unnest($1::text[]) AS name',
      [expectedRelations]
    );
    const missing = relationResult.rows.filter((row) => !row.present).map((row) => row.name);
    report(missing.length === 0 ? 'PASS' : 'FAIL', 'Database schema',
      missing.length === 0 ? `all ${expectedRelations.length} expected tables/views exist`
        : `missing relations: ${missing.join(', ')}`);

    const migrationLedger = await pool.query(
      `SELECT to_regclass('public.schema_migrations') IS NOT NULL AS migrations_exists,
              to_regclass('public.schema_baselines') IS NOT NULL AS baselines_exists`
    );
    const { migrations_exists: migrationsExists, baselines_exists: baselinesExists } = migrationLedger.rows[0];
    if (baselinesExists) {
      const baseline = await pool.query(
        'SELECT baseline_name, baseline_version FROM schema_baselines ORDER BY baseline_name'
      );
      const versions = baseline.rows.map((row) => `${row.baseline_name}=v${row.baseline_version}`).join(', ');
      report(baseline.rows.some((row) => Number(row.baseline_version) >= 16) ? 'PASS' : 'WARN',
        'Schema baseline', baseline.rows.length ? versions : 'schema_baselines exists but contains no baseline');
    } else if (migrationsExists) {
      const ledger = await pool.query('SELECT COUNT(*)::int AS count FROM schema_migrations');
      report('INFO', 'Migration ledger', `schema_migrations exists with ${ledger.rows[0].count} recorded migration(s); no full-schema baseline table`);
    } else {
      report('WARN', 'Migration ledger', 'neither schema_baselines nor schema_migrations exists in this database');
    }

    if (isLocalDatabase) {
      report('SKIP', 'Remote account/data checks', 'configured database is local; Super Admin and cleanup records are checked only when a remote database URL is explicitly supplied');
    } else {
    const superAdmin = await pool.query(
      `SELECT status, scope_code, can_submit, can_publish, can_manage_displays,
              can_manage_users, can_manage_facebook, must_change_password
       FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      ['superadmin@wmsu.edu.ph']
    );
    if (superAdmin.rowCount === 0) {
      report('FAIL', 'Super Admin account', 'superadmin@wmsu.edu.ph was not found');
    } else {
      const admin = superAdmin.rows[0];
      const permissionsOk = admin.scope_code === 'ALL'
        && admin.can_submit && admin.can_publish && admin.can_manage_displays
        && admin.can_manage_users && admin.can_manage_facebook;
      const active = admin.status === 'active';
      report(active && permissionsOk ? 'PASS' : 'FAIL', 'Super Admin account',
        `found; status=${admin.status}; scope=${admin.scope_code}; all five capabilities=${permissionsOk ? 'enabled' : 'NOT all enabled'}`);
      if (admin.must_change_password) {
        report('WARN', 'Super Admin first login', 'must_change_password is still enabled; change the temporary password after successful login');
      } else {
        report('INFO', 'Super Admin first login', 'password-change flag is cleared; actual login still requires browser verification');
      }
    }

    const demoUsers = await pool.query(
      `SELECT email, status FROM users
       WHERE LOWER(email) LIKE LOWER($1)
       ORDER BY email`,
      ['paskil.demo.teststudent%@wmsu.edu.ph']
    );
    if (demoUsers.rowCount === 0) {
      report('INFO', 'Demo student accounts', 'no accounts matched paskil.demo.teststudent*@wmsu.edu.ph');
    } else {
      const statuses = demoUsers.rows.map((row) => `${row.email} [${row.status}]`).join('; ');
      report('WARN', 'Demo student accounts',
        `${demoUsers.rowCount} matching account(s): ${statuses}; recommended cleanup is disable, not delete`);
    }

    const testAnnouncement = await pool.query(
      `SELECT id, publish_status, display_status, deleted_at
       FROM announcements WHERE title = $1 ORDER BY created_at DESC`,
      ['[TEST] Adviser email check']
    );
    if (testAnnouncement.rowCount === 0) {
      report('PASS', 'Test announcement cleanup', 'no [TEST] Adviser email check announcement exists');
    } else {
      const states = testAnnouncement.rows.map((row) =>
        `publish=${row.publish_status}, display=${row.display_status}, deleted=${Boolean(row.deleted_at)}`).join('; ');
      report('WARN', 'Test announcement cleanup',
        `${testAnnouncement.rowCount} matching record(s): ${states}; inspect before soft-delete or removal`);
    }
    }

    const tokenCounts = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE used_at IS NULL AND expires_at > CURRENT_TIMESTAMP)::int AS live_tokens,
         COUNT(*) FILTER (WHERE used_at IS NOT NULL)::int AS used_tokens,
         COUNT(*) FILTER (WHERE expires_at <= CURRENT_TIMESTAMP AND used_at IS NULL)::int AS expired_tokens
       FROM action_tokens`
    );
    const tokens = tokenCounts.rows[0];
    report('PASS', 'Adviser action tokens',
      `live unused=${tokens.live_tokens}; used=${tokens.used_tokens}; expired unused=${tokens.expired_tokens} (no tokens or announcements changed)`);

    const audit = await pool.query(
      `SELECT COUNT(*)::int AS count FROM audit_logs
       WHERE action IN ('announcement_approved_by_email', 'announcement_rejected_by_email')
         AND created_at >= CURRENT_TIMESTAMP - INTERVAL '30 days'`
    );
    report('INFO', 'Adviser approval audit trail',
      `${audit.rows[0].count} email approval/rejection audit event(s) in the last 30 days`);
  } catch (error) {
    report('FAIL', 'Database checks', `query failed: ${String(error.message || error).split('\n')[0].slice(0, 180)}`);
  } finally {
    if (pool) await pool.end().catch(() => {});
  }
}

async function checkSourceAndEmailConfig() {
  const emailServicePath = path.join(BACKEND_DIR, 'src/services/emailService.js');
  const announcementsPath = path.join(BACKEND_DIR, 'src/routes/announcements.js');
  try {
    const emailSource = fs.readFileSync(emailServicePath, 'utf8');
    const actionSource = fs.readFileSync(announcementsPath, 'utf8');
    const emailUsesAllImages = /image_urls|media_urls/.test(emailSource);
    const actionUsesAllImages = /record\.(image_urls|media_urls)/.test(actionSource);
    report(emailUsesAllImages ? 'PASS' : 'WARN', 'Adviser email image coverage',
      emailUsesAllImages ? 'email renderer references an image array/media collection'
        : 'email renderer appears to use only the legacy single image_url field');
    report(actionUsesAllImages ? 'PASS' : 'WARN', 'Adviser confirmation image coverage',
      actionUsesAllImages ? 'confirmation renderer references an image array/media collection'
        : 'confirmation renderer appears to use only the legacy single image_url field');
  } catch {
    report('SKIP', 'Adviser image source checks', 'source files could not be read');
  }

  const hasBrevo = Boolean(process.env.BREVO_API_KEY);
  const hasSender = Boolean(process.env.FROM_EMAIL);
  const hasSmtp = Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
  report(hasBrevo && hasSender || hasSmtp && hasSender ? 'INFO' : 'WARN',
    'Local email configuration',
    hasBrevo && hasSender ? 'Brevo API key and sender are configured in local backend environment (values hidden)'
      : hasSmtp && hasSender ? 'SMTP credentials and sender are configured locally (values hidden)'
        : 'local backend environment lacks a complete Brevo or SMTP sender configuration; this does not reveal Render production settings');
  report('INFO', 'Live adviser email test',
    'not sent by this diagnostic; delivery and approve/reject behavior require a deliberate end-to-end test');
}

async function runLocalVerification() {
  if (hasFlag('--skip-local-tests')) {
    report('SKIP', 'Local verification', 'disabled by --skip-local-tests');
    return;
  }
  runLocalCommand('Backend isolated integration suite', 'npm', ['run', 'test:isolated'], BACKEND_DIR);
  runLocalCommand('Backend static guard suite', 'npm', ['run', 'test:static'], BACKEND_DIR);
  runLocalCommand('Frontend build', 'npm', ['run', 'build'], path.join(ROOT_DIR, 'frontend'));
  runLocalCommand('Frontend lint', 'npm', ['run', 'lint'], path.join(ROOT_DIR, 'frontend'));
  runLocalCommand('Frontend pairing/display unit tests', 'npm', ['run', 'test:pairing'], path.join(ROOT_DIR, 'frontend'));
  runLocalCommand('Frontend display format tests', 'npm', ['run', 'test:displays'], path.join(ROOT_DIR, 'frontend'));
}

async function main() {
  console.log('PASKIL HEALTH CHECK');
  console.log('===================');
  console.log(`API target: ${safeUrl(API_BASE, 'invalid API URL')}`);
  console.log(`Frontend target: ${safeUrl(FRONTEND_BASE, 'invalid frontend URL')}`);
  console.log('Mode: read-only DB + HTTP GET checks; local verification commands may create isolated disposable test databases.');
  console.log('No login attempt, email send, production write, or CRUD operation will be performed.');

  await checkGit();
  await checkSourceAndEmailConfig();
  await checkDatabase();
  await checkRemote();
  await runLocalVerification();

  console.log('\nSUMMARY');
  console.log('=======');
  console.log(`PASS: ${results.filter((item) => item.status === 'PASS').length}`);
  console.log(`WARN: ${warnings}`);
  console.log(`FAIL: ${failures}`);
  console.log(`SKIP: ${results.filter((item) => item.status === 'SKIP').length}`);
  console.log('Manual verification still required: Super Admin browser login/account management and a controlled adviser email approve/reject test.');
  console.log('Production CRUD was intentionally not executed by this diagnostic.');

  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Health check terminated unexpectedly:', String(error.message || error).slice(0, 200));
  process.exitCode = 1;
});
