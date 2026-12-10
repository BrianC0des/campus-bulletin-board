# PASKIL Video Upload — Implementation Brief

**Status:** Planning only; no feature code implemented.
**Base:** `main` at `6db53622f7ef75137d13238e84d25ac34de0e26e`.
**Feature branch:** `feat/video-upload`.
**Deployment:** Do not deploy this branch or run production migrations.

## Goal

Allow authorized announcement submitters to attach videos. Support the full lifecycle: upload, persistence, editing, adviser review, approval, display-feed delivery, and playback on paired digital-signage screens. Existing image-only announcements must remain compatible.

## Confirmed code map and current behavior

### Upload
- Frontend form: `frontend/src/components/announcements/AnnouncementForm.jsx`. Step 1 is Content & Media; file input accepts `image/*`; state is image-specific (`photos)); new files are appended to FormData as `images`; edit sends `retained_image_urls`; preview uses `<img>`.
- Backend route: `backend/src/routes/announcements.js`. Create route uses `uploadImages`: up to 10 `images` plus one legacy `image`. Existing URL persistence uses `image_url` and `image_urls`. Audit the update route and every serializer before implementing.
- Middleware: `backend/src/middleware/upload.js`. Multer memory storage, 5 MB per-file cap, JPEG/PNG/WebP magic-byte + extension + MIME validation; then calls `uploadImageBuffer`.
- Storage: `backend/src/services/r2Service.js`. AWS SDK S3 client writes to Cloudflare R2 with ContentType and immutable cache headers. Local `backend/uploads` fallback is not durable on Render; do not treat it as production video storage.
- Bound memory, total multipart size, file count, concurrent uploads, and cleanup of partially uploaded objects. Memory-buffering 50 MB videos can exhaust a small Render instance. Consider authenticated direct-to-R2/presigned uploads only if compatible with the existing auth and threat model.

### Database and compatibility
- `database/schema.sql` has `announcements.media_urls TEXT[]`, plus legacy `image_url TEXT` and `image_urls TEXT[]`.
- `database/migrations/001_overhaul_3nf.sql` backfills `media_urls` from legacy image columns.
- `media_urls` is not a typed media manifest. Do not put videos in `image_urls` or infer media type from URL/filename.
- Inspect all views, migrations, queries, tests, and create/update paths. Decide whether a normalized `announcement_media` table or another typed model is the smallest safe solution. Keep legacy image reads working.
- Use the canonical migration runner; never modify production DB manually. Migrations must support existing data and fresh installs.

### Adviser review
- `backend/src/services/emailService.js` renders only `announcement.image_url`.
- `backend/src/routes/announcements.js` token confirmation page renders only `record.image_url`.
- Email clients do not reliably support inline video. Email should show a safe thumbnail/poster and a clear review link; the adviser review/confirmation page must allow inspection of every media item before confirming the existing one-time approve/reject action.
- Preserve token hashing, one-time use, expiry, adviser identity, bot-safe GET/POST confirmation, and output escaping. Do not expose raw tokens in logs.

### Digital signage
- `backend/src/routes/displays.js` display feed currently returns `image_url` and `image_urls`.
- Rendering is image-specific in `frontend/src/pages/LiveScreen.jsx`, `TemplateRenderer.jsx`, `SharedTemplates.jsx`, and `ImageSlideshow.jsx`.
- Support mixed-media ordering and explicit video lifecycle states (loading, playing, ended, error, stalled). Preserve emergency preemption, carousel/split/grid modes, slide timing, image slideshow behavior, and offline behavior.
- Do not cache large videos in localStorage. Define quota-safe cache policy. Avoid simultaneous videos in grid/split layouts unless intentionally designed.

## Requirements

1. **Typed media contract:** each item should identify media ID, announcement ID, kind (`image`/`video`), URL, validated content type, size, display order, and video duration. Define create/edit retain/remove semantics and API response shape before parallel frontend/backend work.
2. **Validation:** server-side file-size, extension, MIME, signature/container, and duration validation. Never trust client MIME or browser-reported duration. Explicitly decide supported codecs/container; proposed first target is MP4/H.264, subject to real browser/TV compatibility testing.
3. **Limits:** decide configurable file size, duration, total request size, count, and concurrency limits. 50 MB and 60 seconds are discussion baselines only, not approved product requirements.
4. **Storage:** R2 only for production media, accurate Content-Type, generated object keys, no user-controlled object paths, no secrets in source. Plan safe cleanup/retention for removed/replaced media and soft-deleted announcements; do not delete shared objects.
5. **Student UI:** mixed-media picker, preview/type labels, size/duration feedback, removal and ordering if ordering is supported. Existing images/templates continue working. Editing retains items unless explicitly removed; repeated submission must not duplicate uploads.
6. **Adviser review:** inspect all attached media before decision. Use poster/thumbnail + review link in email; review page provides playable video with controls and safe defaults. Preserve all existing authorization/token behavior.
7. **Signage:** approved-only feed returns typed media in stable order. Muted inline autoplay is a reasonable signage default; handle autoplay denial, unsupported codecs, load errors, stalls, and rotation without a blank screen. Define play-once vs loop and coordinate video end with announcement rotation.
8. **Tests:** validation (spoofed MIME/signature, invalid MP4, size/duration), create/edit retain/remove, authorization, upload failure/cleanup, adviser review, display feed, player lifecycle, legacy image regression, and an end-to-end student -> adviser -> approved display flow.
9. **Verification:** backend tests/static checks, frontend build/lint/tests, security review, migration review, full diff review. Report local verification separately from staging/production. No deployment without explicit authorization.

## Non-goals for first release

- Automatic transcoding/video editing.
- Arbitrary formats/codecs/streaming protocols.
- Sound-on playback by default.
- YouTube/external video embeds or third-party hosting.
- Production migration/deployment.

## Suggested parallel ownership

Agree on the typed media contract first, then assign disjoint files:
- Agent A: backend upload validation, R2 storage, API, migration.
- Agent B: student upload/edit UI consuming the agreed contract.
- Agent C: adviser email/review page and token-safe media preview.
- Agent D: display feed and signage playback.
- Integrator: contract tests, migration safety, end-to-end tests, independent code review, merge recommendation.

Do not let agents edit the same files concurrently. Prefer separate worktrees/branches or explicit file ownership.

## Handoff checklist

1. Read repository agent instructions and use the project's installed development skills.
2. Recheck branch/status/base commit. Preserve unrelated work, especially untracked `backend/scripts/bootstrap_superadmin.cjs`.
3. Map create AND update middleware, every announcement serializer/query, views, email and token queries, display API, and tests. This brief is based on an initial architecture trace, not a full audit.
4. Write a short decision record for media schema, upload transport, limits, codec, playback lifecycle, and migration compatibility.
5. Implement only on `feat/video-upload`. No changes to `main`, production DB operations, deployments, or secrets in commits.
6. Keep unmerged until independent review and regression verification pass.
