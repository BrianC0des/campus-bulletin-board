import dotenv from 'dotenv';
dotenv.config();
import { query } from '../src/config/db.js';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const orgUnits = (await query('SELECT code, name, unit_type FROM org_units ORDER BY code')).rows;
  const users = (await query('SELECT email, full_name, scope_code, can_submit, can_publish, can_manage_displays, can_manage_users, can_manage_facebook, status FROM users ORDER BY email')).rows;
  const displays = (await query('SELECT name, scope_code, pairing_code, is_paired, is_online FROM displays')).rows;
  const orgs = (await query('SELECT code, name, scope_code, adviser_name, adviser_email FROM student_organizations')).rows;
  const announcements = (await query('SELECT title, target_scope, display_status, fb_status FROM announcements LIMIT 10')).rows;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Paskil 3NF Schema & ERD Visualizer</title>
  <script src="https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js"></script>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; margin: 0; background: #0f172a; color: #f1f5f9; padding: 24px; }
    h1 { color: #38bdf8; margin-top: 0; font-size: 26px; }
    .badge { background: #0284c7; color: white; padding: 3px 8px; border-radius: 4px; font-size: 12px; font-weight: bold; }
    .tabs { display: flex; gap: 8px; margin-bottom: 20px; border-bottom: 1px solid #334155; padding-bottom: 8px; }
    .tab-btn { background: #1e293b; color: #94a3b8; border: 1px solid #334155; padding: 10px 18px; border-radius: 6px; cursor: pointer; font-weight: 600; }
    .tab-btn.active { background: #0284c7; color: #fff; border-color: #0284c7; }
    .tab-pane { display: none; }
    .tab-pane.active { display: block; }
    .erd-container { background: #1e293b; border-radius: 8px; padding: 20px; border: 1px solid #334155; overflow: auto; text-align: center; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 14px; }
    th, td { border: 1px solid #334155; padding: 8px 12px; text-align: left; }
    th { background: #1e293b; color: #38bdf8; }
    tr:nth-child(even) { background: #162032; }
    .card { background: #1e293b; border-radius: 8px; padding: 16px; border: 1px solid #334155; margin-bottom: 20px; }
    .card h2 { color: #f8fafc; font-size: 18px; margin-top: 0; border-bottom: 1px solid #334155; padding-bottom: 8px; }
  </style>
</head>
<body>
  <h1>Paskil 3NF Schema & ERD Visualizer <span class="badge">PostgreSQL Live</span></h1>
  
  <div class="tabs">
    <button id="btn-erd" class="tab-btn active" onclick="showTab('erd')">📊 Visual ER Diagram (Crow's Foot)</button>
    <button id="btn-data" class="tab-btn" onclick="showTab('data')">📋 Live Database Tables & Records</button>
  </div>

  <div id="tab-erd" class="tab-pane active">
    <div class="erd-container">
      <div class="mermaid">
erDiagram
    org_units ||--o{ users : "governs"
    org_units ||--o{ displays : "houses"
    org_units ||--o{ student_organizations : "accredits"
    org_units ||--o{ announcement_scope_requests : "targets"
    
    users ||--o{ student_organizations : "advises"
    users ||--o{ announcements : "authors"
    users ||--o{ announcement_scope_requests : "reviews"
    
    student_organizations ||--o{ announcements : "publishes under"
    
    announcements ||--o{ announcement_displays : "schedules on"
    displays ||--o{ announcement_displays : "displays"
    
    announcements ||--o{ announcement_scope_requests : "cross-broadcasts"

    org_units {
        varchar code PK
        varchar name
        varchar unit_type
    }

    users {
        uuid id PK
        varchar email
        varchar full_name
        varchar scope_code FK
        boolean can_submit
        boolean can_publish
        boolean can_manage_displays
        boolean can_manage_users
        boolean can_manage_facebook
        varchar status
    }

    student_organizations {
        uuid id PK
        varchar code
        varchar name
        varchar scope_code FK
        uuid adviser_id FK
        varchar adviser_name
        varchar adviser_email
    }

    displays {
        uuid id PK
        varchar pairing_code
        varchar name
        varchar scope_code FK
        boolean is_paired
        boolean is_online
    }

    announcements {
        uuid id PK
        uuid author_id FK
        uuid organization_id FK
        varchar target_scope FK
        varchar title
        text media_urls
        varchar display_status
        varchar fb_status
    }

    announcement_scope_requests {
        uuid id PK
        uuid announcement_id FK
        varchar target_scope FK
        varchar status
        uuid reviewed_by FK
    }

    announcement_displays {
        uuid announcement_id PK,FK
        uuid display_id PK,FK
        uuid assigned_by FK
    }
      </div>
    </div>
  </div>

  <div id="tab-data" class="tab-pane">
    <div class="card">
      <h2>1. Organizational Units (org_units) — ${orgUnits.length} Units</h2>
      <table>
        <tr><th>Code (PK)</th><th>Name</th><th>Unit Type</th></tr>
        ${orgUnits.map(u => `<tr><td><strong>${u.code}</strong></td><td>${u.name}</td><td>${u.unit_type}</td></tr>`).join('')}
      </table>
    </div>

    <div class="card">
      <h2>2. Users & Capabilities (users) — ${users.length} Accounts</h2>
      <table>
        <tr><th>Email (Unique)</th><th>Full Name</th><th>Scope</th><th>Capabilities</th><th>Status</th></tr>
        ${users.map(u => `<tr>
          <td>${u.email}</td>
          <td>${u.full_name}</td>
          <td><span class="badge">${u.scope_code}</span></td>
          <td style="font-size: 11px;">submit:${u.can_submit} | pub:${u.can_publish} | disp:${u.can_manage_displays} | usr:${u.can_manage_users} | fb:${u.can_manage_facebook}</td>
          <td>${u.status}</td>
        </tr>`).join('')}
      </table>
    </div>

    <div class="card">
      <h2>3. Student Organizations & Advisers (student_organizations) — ${orgs.length} Orgs</h2>
      <table>
        <tr><th>Code</th><th>Name</th><th>Scope</th><th>Adviser Name</th><th>Adviser Email</th></tr>
        ${orgs.map(o => `<tr><td><strong>${o.code}</strong></td><td>${o.name}</td><td>${o.scope_code}</td><td>${o.adviser_name}</td><td>${o.adviser_email}</td></tr>`).join('')}
      </table>
    </div>

    <div class="card">
      <h2>4. Physical Displays (displays) — ${displays.length} Screens</h2>
      <table>
        <tr><th>Display Name</th><th>Scope</th><th>Pairing Code</th><th>Is Paired</th><th>Is Online</th></tr>
        ${displays.map(d => `<tr><td>${d.name || 'Unregistered'}</td><td>${d.scope_code}</td><td>${d.pairing_code || '-'}</td><td>${d.is_paired}</td><td>${d.is_online}</td></tr>`).join('')}
      </table>
    </div>

    <div class="card">
      <h2>5. Announcements (announcements) — Sample Records</h2>
      <table>
        <tr><th>Title</th><th>Target Scope</th><th>Display Status</th><th>Facebook Status</th></tr>
        ${announcements.map(a => `<tr><td>${a.title}</td><td>${a.target_scope}</td><td>${a.display_status}</td><td>${a.fb_status}</td></tr>`).join('')}
      </table>
    </div>
  </div>

  <script>
    mermaid.initialize({ startOnLoad: true, theme: 'dark' });
    function showTab(name) {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
      document.getElementById('tab-' + name).classList.add('active');
      document.getElementById('btn-' + name).classList.add('active');
    }
  </script>
</body>
</html>`;

  const outputPath = path.resolve(__dirname, '../../docs/schema_visualizer.html');
  await fs.writeFile(outputPath, html);
  console.log('Visualizer written to:', outputPath);
  process.exit(0);
}

main().catch(err => {
  console.error('Error generating visualizer:', err);
  process.exit(1);
});
