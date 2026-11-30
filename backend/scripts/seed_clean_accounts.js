import bcrypt from 'bcryptjs';
import { pool } from '../src/config/db.js';

async function seedCleanAccounts() {
  console.log('--- Cleaning and Seeding Institutional Accounts ---');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const defaultPassword = process.env.SEED_DEFAULT_PASSWORD || 'admin123';
    if (process.env.NODE_ENV === 'production' && !process.env.SEED_DEFAULT_PASSWORD) {
      throw new Error('SEED_DEFAULT_PASSWORD environment variable must be explicitly defined in production.');
    }
    const passwordHash = await bcrypt.hash(defaultPassword, 10);

    const accounts = [
      {
        id: '11111111-1111-1111-1111-111111111111',
        email: 'admin@wmsu.edu.ph',
        full_name: 'Lead Campus Administrator',
        scope_code: 'ALL',
        can_submit: true,
        can_publish: true,
        can_manage_displays: true,
        can_manage_users: true,
        can_manage_facebook: true,
        status: 'active',
        department: 'Campus-Wide',
        position: 'Head Systems Administrator'
      },
      {
        id: '22222222-2222-2222-2222-222222222222',
        email: 'ccs.admin@wmsu.edu.ph',
        full_name: 'CCS Scope Coordinator',
        scope_code: 'CCS',
        can_submit: true,
        can_publish: true,
        can_manage_displays: true,
        can_manage_users: true,
        can_manage_facebook: true,
        status: 'active',
        department: 'CCS',
        position: 'College Coordinator'
      },
      {
        id: '33333333-3333-3333-3333-333333333333',
        email: 'coe.admin@wmsu.edu.ph',
        full_name: 'COE Scope Coordinator',
        scope_code: 'COE',
        can_submit: true,
        can_publish: true,
        can_manage_displays: true,
        can_manage_users: true,
        can_manage_facebook: false,
        status: 'active',
        department: 'COE',
        position: 'College Coordinator'
      },
      {
        id: '44444444-4444-4444-4444-444444444444',
        email: 'adviser.ccs@wmsu.edu.ph',
        full_name: 'Prof. Manuel Roxas (CSS Adviser)',
        scope_code: 'CCS',
        can_submit: true,
        can_publish: true,
        can_manage_displays: false,
        can_manage_users: false,
        can_manage_facebook: false,
        status: 'active',
        department: 'CCS',
        position: 'Faculty Adviser on Record'
      },
      {
        id: '55555555-5555-5555-5555-555555555555',
        email: 'css.officer@wmsu.edu.ph',
        full_name: 'Computer Science Society President',
        scope_code: 'CCS',
        can_submit: true,
        can_publish: false,
        can_manage_displays: false,
        can_manage_users: false,
        can_manage_facebook: false,
        status: 'active',
        department: 'CCS',
        position: 'Student Organization Officer'
      },
      {
        id: '66666666-6666-6666-6666-666666666666',
        email: 'tech.assistant@wmsu.edu.ph',
        full_name: 'Display Hardware Assistant',
        scope_code: 'ALL',
        can_submit: false,
        can_publish: false,
        can_manage_displays: true,
        can_manage_users: false,
        can_manage_facebook: false,
        status: 'active',
        department: 'Campus-Wide',
        position: 'AV Hardware Technician'
      },
      {
        id: '77777777-7777-7777-7777-777777777777',
        email: 'applicant@wmsu.edu.ph',
        full_name: 'Dr. Maria Santos (New Faculty)',
        scope_code: 'CCS',
        can_submit: true,
        can_publish: false,
        can_manage_displays: false,
        can_manage_users: false,
        can_manage_facebook: false,
        status: 'pending',
        department: 'CCS',
        position: 'Instructor'
      }
    ];

    // 1. Temporarily drop FK from announcements to administrator_profiles if present so we can migrate cleanly
    await client.query('ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_created_by_fkey');
    await client.query('ALTER TABLE announcements DROP CONSTRAINT IF EXISTS announcements_author_id_fkey');

    // 2. Clear old accounts
    console.log('Purging legacy junk accounts...');
    await client.query('DELETE FROM users');
    await client.query('DELETE FROM administrator_profiles');

    // 3. Insert fresh clean accounts into users & administrator_profiles
    console.log('Inserting pristine role accounts (password: admin123)...');
    for (const acc of accounts) {
      await client.query(
        `INSERT INTO users (
           id, email, password_hash, full_name, scope_code,
           can_submit, can_publish, can_manage_displays, can_manage_users, can_manage_facebook,
           status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          acc.id,
          acc.email,
          passwordHash,
          acc.full_name,
          acc.scope_code,
          acc.can_submit,
          acc.can_publish,
          acc.can_manage_displays,
          acc.can_manage_users,
          acc.can_manage_facebook,
          acc.status
        ]
      );

      await client.query(
        `INSERT INTO administrator_profiles (
           id, email, password_hash, full_name, role, department, position, college, allowed_colleges, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          acc.id,
          acc.email,
          passwordHash,
          acc.full_name,
          acc.scope_code === 'ALL' && acc.can_manage_users ? 'lead_admin' : 'admin',
          acc.department,
          acc.position,
          acc.scope_code,
          acc.scope_code === 'ALL' ? [] : [acc.scope_code],
          acc.status
        ]
      );
    }

    // 4. Re-link announcements and displays to Lead Admin (11111111-1111-1111-1111-111111111111)
    const leadAdminId = '11111111-1111-1111-1111-111111111111';
    await client.query('UPDATE announcements SET author_id = $1, created_by = $1', [leadAdminId]);
    await client.query('UPDATE displays SET paired_by = $1', [leadAdminId]);

    // Re-attach FK constraints
    await client.query('ALTER TABLE announcements ADD CONSTRAINT announcements_author_id_fkey FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE RESTRICT');
    await client.query('ALTER TABLE announcements ADD CONSTRAINT announcements_created_by_fkey FOREIGN KEY (created_by) REFERENCES administrator_profiles(id) ON DELETE RESTRICT');

    // 5. Link Student Orgs to Adviser on Record
    const adviserId = '44444444-4444-4444-4444-444444444444';
    await client.query(
      `UPDATE student_organizations 
       SET adviser_id = $1, adviser_name = 'Prof. Manuel Roxas', adviser_email = 'adviser.ccs@wmsu.edu.ph'
       WHERE code = 'CSS'`,
      [adviserId]
    );

    await client.query('COMMIT');
    console.log('✅ Clean seed completed successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Clean seed failed:', err);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

seedCleanAccounts().catch(() => process.exit(1));
