# PASKIL – Handoff (branch `jared/fix-force-password-modal`)

Last updated: 2026-12-11 · Base: `review/paskil-phase2-integration-2026-12-10` (ab9bf4e)

This file explains what was changed on this branch, how it was verified, and what is still open,
so another developer (or AI assistant) can continue without re-discovering everything.

> **Rules from the team lead:** work on a branch, never push directly to `main`. Do not commit `backend/.env` (it holds `AUTH_SECRET`).

---

## 1. How to run locally

| Service | Command | Port |
|---|---|---|
| PostgreSQL | any local Postgres; load `database/schema.sql` | 5432 |
| Backend (Express + pg) | `cd backend && npm install && npm run dev` | 5000 |
| Frontend (React 18 + Vite) | `cd frontend && npm install && npm run dev` | 5173 |

- Auth: HMAC bearer token stored in `localStorage` (`campus_token`, `campus_user`).
- Accounts with `must_change_password = true` get **403 on every endpoint** except `/auth/me`, `/auth/change-password`, `/auth/logout` until they change it.
- Login is rate-limited: **20 attempts / 15 min per IP** (`backend/src/routes/auth.js`). Automated tests should log in once via the API and inject the token into `localStorage` instead of re-logging through the UI.
- Source files use **CRLF** line endings. Keep them when editing.

Checks that pass on this branch: `npx eslint src` → 0 errors (3 old warnings: `PasswordInput.jsx` react-refresh ×2, `Announcements.jsx:56` unused `e`), `npx vite build` → OK.

---

## 2. Permission model (how roles really work)

There are no hard-coded roles. Each user has **5 capability flags** + a **scope**:

`can_submit`, `can_publish`, `can_manage_displays`, `can_manage_users`, `can_manage_facebook` + `scope_code` (`ALL` = campus-wide, or one unit code such as `CCS`, `COE`).

| Account type (label) | Scope | submit | publish | displays | users | facebook |
|---|---|---|---|---|---|---|
| Campus Admin (Lead) | ALL | ✓ | ✓ | ✓ | ✓ | ✓ |
| College Admin | own unit | ✓ | ✓ | ✓ | ✓ | – |
| Faculty Moderator / Adviser | own unit | ✓ | ✓ | – | – | – |
| Faculty / Student Officer | own unit | ✓ | – | – | – | – |
| Display Technician | ALL | – | – | ✓ | – | – |

"Lead / Campus Admin" = `can_manage_users` AND scope `ALL` (`requireLeadAdmin`).

### CRUD per role (verified by API tests, see §4)

**Announcements**
| Action | Student / Faculty | Moderator | College Admin | Campus Admin | Technician |
|---|---|---|---|---|---|
| Create | own unit only, forced to *pending*, priority forced to normal | own unit, auto-approved | own unit | any unit / any priority | ✗ 403 |
| Read | own + live in own unit / Campus-Wide | + all non-draft in own unit (never others' drafts) | same | all except others' drafts | live only |
| Edit | own only; editing an approved notice sends it back to review; ✗ when taken down | any in own unit | any in own unit | all | ✗ |
| Approve / Reject / Take down / Priority | ✗ | own unit | own unit | all | ✗ |
| Delete | own only | own unit | own unit | all | ✗ |
| Campus-Wide notices | read-only | read-only | read-only | full | – |

**Users** — only accounts with `can_manage_users`. A College Admin is restricted to their own unit:
create is forced into their unit (even if `ALL`/another unit is sent); they can only grant flags they themselves have;
cannot change their own permissions, disable themselves, touch other units, move users across units, or touch a Campus Admin.
The **last Campus Admin** can't be disabled/demoted/deleted. `/users/scopes` and `/users/bulk/scope` are ALL-only. CSV import grants `can_submit` only.

**Units** — add / rename / delete: Campus Admin only. Logo upload/remove: publish-or-users permission inside that unit.

**Displays** — pair / change settings / delete need `can_manage_displays` and a display inside your scope
(Technician + Campus Admin = campus-wide). Everyone else can list their unit's displays with pairing codes stripped.
Pages a role can't use (e.g. `/users` for Faculty) redirect to `/dashboard`.

---

## 3. What was fixed on this branch

### Leader's original issue
- **Force-password-change modal** + a false "Backend unreachable" offline banner it triggered. (`ForcePasswordChangeModal.jsx`, `main.jsx`, `Layout.jsx`)
- Password requirements collapsed into a one-line Google-style hint; show/hide eye icon fixed (was reversed). (`PasswordInput.jsx`)

### UI requests (Jared)
- Wizard step colours readable; priority **star** indicator on starred notices.
- "Campus-wide" filter renamed **"Campus-Wide only"** (vs "All units"); duplicate unit counts removed.
- Design standardisation pass → new `frontend/src/styles/components/standard.css` (loaded last, overrides older styles). No pill/chip clutter, no white borders.
- Displays table: scrollbar only when content overflows; removed the green success flash that flickered behind the pairing modal.
- **Users page** redesign: count pills in tabs, slim pending-approval strip, filters collapsed by default.
- **Units tab** rebuilt as a grouped list with inline **Add unit** and **Edit unit** (new backend route `PUT /api/colleges/:code`, lead-only, validates name 2–150 chars + category, refuses the campus-wide scope). (`Users.jsx`, `utils/colleges.js`, `backend/src/routes/colleges.js`)

### FIXES.md list (1.1 – 1.8) — all done
| # | Issue | Fix |
|---|---|---|
| 1.1 | Bulk-select action bar looked different | New `bulk-user-toolbar` matching the main toolbar (role buttons, actions, "Move to unit…" select, Apply, clear X) |
| 1.2 | CSV export/import formats differed | One shared format `full_name,email,unit,role,status,password`; export file `paskil-users-YYYY-MM-DD.csv` (password blank); template uses the same columns; import accepts legacy `college` header and strips BOM |
| 1.3 | Separate "upload logo" button | Logo upload moved onto the account avatar in Settings (camera overlay + remove X) |
| 1.4 | Unstyled number arrows | New `NumberStepper.jsx` (− / + buttons, clamped) |
| 1.5 | Notifications / no profile dropdown | New top bar: `NotificationBell` dropdown (only non-zero items, "You're all caught up") + new `ProfileMenu.jsx` (Account & settings / Log out, closes on Esc/outside click) |
| 1.6 | Preview page: tiny text, white borders, duplicate Back/Done | Single "Back to content" button, dark `preview-screen` frame, readable caption (`AnnouncementPreview.jsx`) |
| 1.7 | "Needs attention" accuracy + style | `getAttentionReason` (pending / rejected / draft / expired / active-but-no-screen; taken-down excluded), sorted by urgency, coloured tags, links to the right filter/edit (`Dashboard.jsx`) |
| 1.8 | Contrast + new logo | WCAG AA audit on 11 screens → **0 failures** (fixed page tabs, filter subtitles, Settings active chip, login "01"); new transparent PNG wordmark `frontend/src/assets/paskil-logo.png` used by `PaskilLogo.jsx` |

### Permission / QA fixes (UI showed buttons the server refuses)
- Content row actions now mirror backend rules (`Announcements.jsx`, list + card menu):
  - **Priority star** → only for moderators of that unit (`canModerate`).
  - **Assign to displays** → same rule as edit (author, or publisher in that unit). It saves through `PUT /announcements/:id`.
  - **Share to Facebook** → only with `can_manage_facebook`.
  - Edit/Delete use `canModerate` (unit-scoped) instead of any `can_publish`.
- **Settings**: Facebook card hidden without `can_manage_facebook` (it caused a 403 on load for every non-FB account); slide/expiry defaults card hidden for accounts that can't author (Technician).
- **Dropdowns** (`CustomSelect`): menu no longer forced to 290 px and left-anchored; it sizes to content and aligns to the trigger's right edge, so "Sort: Newest" no longer overflows the panel.

---

## 4. Verification done

- **API role suite**: 83 permission cases across Content / Users / Units / Displays / anonymous → **83/83 pass** (7 temporary accounts, one per role type, all deleted afterwards).
- **Browser QA (Puppeteer, real Chrome)** per role: sidebar items, every page (including forbidden pages by URL), clicked every non-destructive button/tab, captured console errors and 4xx/5xx → after the fixes above: **0 crashes, 0 failed API calls, 0 blank pages**, correct nav for every role.
- **Contrast audit**: 11 screens, WCAG AA, 0 failures.
- Test scripts live outside the repo (they create/delete `zz.*@wmsu.edu.ph` temp users directly in the DB). Ask Jared if you need them.

---

## 5. Known gaps / decisions for the team (NOT changed)

1. **Display name & location can't be edited after pairing** — `PATCH /displays/:id` only accepts `rotation_speed`, `department`, `orientation`, `layout_mode`. A typo means unpair + re-pair.
2. **No notification bell for Student / Faculty / Technician** — authors are not told when their notice is approved or rejected.
3. **Authors can delete their own taken-down notice** although they can't edit it → the moderation record disappears. Consider blocking DELETE when `display_status = 'taken_down'` for non-publishers.
4. **College Admins can create other College Admins** in their unit (capability ceiling allows it). Confirm with the lead whether intended.
5. Scope-`ALL` accounts are "unrestricted" in scope checks even without user permission (e.g. Technician) — fine today because other flags gate actions, but watch it when adding endpoints.
6. Seed data: `css.officer@` has `organization_id = NULL` (not linked to the CSS org), so student-org adviser flows can't be tested with it.
7. A small 404 on the login page (probably the favicon) was not investigated.
8. Users page bulk/role UI and CSV were tested by hand + API; no automated frontend unit tests exist in the repo.

## 6. Suggested next steps
- Decide on gaps 1–4 with the team lead, then implement (1 and 3 are small backend changes).
- Open a PR from `jared/fix-force-password-modal` into the review/integration branch (not `main`).
