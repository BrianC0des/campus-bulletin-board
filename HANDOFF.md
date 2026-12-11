# PASKIL – Handoff

Last updated: 2026-12-11

| Branch | Built on | Contents |
|---|---|---|
| `jared/fix-force-password-modal` | `review/paskil-phase2-integration-2026-12-10` (ab9bf4e) | Sections 1–6: fixes, permission QA |
| `jared/video-upload` | `main` @ 82fa807 (already contains the fixes branch) | Section 7: video announcements. Conflicts with main's multi-image adviser preview were resolved by keeping both: video notices show the video card, other notices show every image (now as full links in the email). |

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

Checks that pass on this branch: `npx eslint src` → 0 errors (32 warnings, all pre-existing: mostly react-refresh/only-export-components and unused variables), `npx vite build` → OK.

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

---

## 7. Video announcements (branch `jared/video-upload`)

Users can now publish a **video** the same way they publish a poster: new **"Video"** template in the template gallery.
One video per announcement, MP4 (H.264) or WebM, up to **50 MB** and **10 minutes**. Screens play it **full-screen and muted**.

### End-to-end flow
1. **Create** – Content → Create announcement → *Video* template → drop an MP4/WebM. The browser reads the length
   (shown as e.g. `0:06`, with file size and a Remove button) and the live preview plays it. Saving shows
   "Uploading video NN%".
2. **Review** – same rules as any notice: publishers are auto-approved; students/faculty go to *Pending*.
3. **Adviser email** (student-org notices) – the email shows a **"Play video (0:06)"** card that opens the file in the
   browser (email clients cannot play video). The Approve/Reject link opens the confirmation page, which **embeds the
   player** so the adviser watches it before confirming.
4. **Displays** – `/api/displays/active-content` now returns `video_url` + `video_duration`. The slide stays up for
   **max(slide duration, video length)** so the whole video plays, then rotates.
5. **Content list / preview** – thumbnail is the video's first frame with a length badge; Preview has player controls.
6. **Facebook** – sharing a video notice uploads it as a **Page video** (`graph-video.facebook.com/v19.0/{page}/videos`,
   draft = unpublished video). The share dialog previews the video and hides "Download PNG".
7. **Editing** – replacing the video works (a submitter's edit sends it back to review); switching to another template
   clears the video; a Video notice cannot be saved without a video.

### Files
| Area | File |
|---|---|
| DB | `database/migrations/017_video_announcements.sql` (new), `database/schema.sql` (columns + both views), `backend/src/config/migrate.js` (registered, fresh baseline → 17) |
| Upload | `backend/src/middleware/upload.js` (MP4/WebM magic-byte check, `MAX_VIDEO_MB`), `backend/src/services/r2Service.js` (`uploadMediaBuffer`, `videos/` prefix on R2) |
| API | `backend/src/routes/announcements.js` (create/update/list, adviser confirm page, FB), `routes/displays.js` (feed), `services/dbService.js`, `services/tokenService.js` |
| Email / FB | `backend/src/services/emailService.js`, `services/facebookService.js`, `utils/announcementText.js` (`absoluteMediaUrl`, `formatVideoDuration`) |
| UI | `templates/VideoTemplate.jsx` (new), `templateRegistry.js`, `TemplateRenderer.jsx`, `ImageSlideshow.jsx` (dwell), `AnnouncementForm.jsx`, `LivePreviewPane.jsx`, `AnnouncementPreview.jsx`, `FacebookShareModal.jsx`, `TemplateGallery.jsx`, `pages/Announcements.jsx`, `styles/components/standard.css` |

New columns: `announcements.video_url TEXT`, `announcements.video_duration INTEGER` (1–600 s, `chk_video_duration`).
Optional env: `MAX_VIDEO_MB` (default 50) — keep `MAX_VIDEO_MB` in `AnnouncementForm.jsx` the same.

### How it was tested
- **API, 29/29**: bad files refused (PNG renamed .mp4, .mov, WebM named .mp4, >50 MB, images still 5 MB, no orphan rows);
  upload stored byte-identical, served as `video/mp4` with Range (206) for seeking; adviser email + confirm page + approve;
  pair a screen → feed contains the video; replace with WebM → back to pending; switch template clears it; listing.
- **Browser, 22/22** (real Chrome, autoplay policy like a kiosk): student uploads through the form, live preview plays,
  list thumbnail `0:06`, email "Play video" opens and plays, adviser confirm page plays then approves, preview has
  controls, a paired `/live` screen plays it muted and rotates only after it finished, Facebook dialog shows the video;
  no console errors or 5xx.
- **Facebook**: request verified with a stubbed Graph API (publish + draft + missing file) — **not yet tried on a real Page**.
- **Migrations**: fresh install (baseline 17) and upgrade of a v16 database both pass; 017 is safe to re-run.

### Video gaps / follow-ups
1. **iPhone videos (.mov / HEVC) are refused.** Users must export/share as MP4 (H.264). Server-side transcoding
   (ffmpeg) would remove this limit and could also generate real poster thumbnails.
2. **Old files are never deleted** – replaced/removed videos (and images, as before) stay in `uploads/` or R2; a video
   sent with a non-video template is stored but ignored. Needs a cleanup job.
3. **Uploads are buffered in memory** (multer memoryStorage, up to 50 MB per request). For many simultaneous uploads,
   switch to disk storage or direct-to-R2 presigned uploads. Very slow connections may hit Node's default 5-minute
   request timeout; there is no resumable upload.
4. **Duration is reported by the uploader's browser** (no ffprobe on the server); it is only used for slide timing.
5. **No sound on screens** – videos are always muted (browser autoplay rules + quiet campus areas).
6. Video URLs are public like image URLs (unguessable file names, no auth) — same model as posters.
7. Facebook processes uploaded videos asynchronously; the post can take a few minutes to appear.
