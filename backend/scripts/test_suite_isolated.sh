#!/usr/bin/env bash
# Runs each database-backed backend test against its own freshly created, migrated and
# seeded LOCAL PostgreSQL database. The suite tests are stateful (each completes the seeded
# accounts' first-login password change), so they cannot share one database.
#
# Safety:
#  - Only creates/drops databases named paskil_test_dev_suite_<runid>_<n> that THIS run created.
#  - Target host is fixed to localhost; DATABASE_URL from backend/.env is never used.
#  - A random test-only SEED_DEFAULT_PASSWORD is generated per run and never printed.
#  - SMTP and DEMO_ADVISER_EMAIL are blanked so tests can never send real email.
#
# Usage: scripts/test_suite_isolated.sh [test-name ...]   (names without .test.js)
set -uo pipefail

cd "$(dirname "$0")/.."
PGUSER_NAME="${PGUSER:-$(id -un)}"
PG_BASE="postgres://${PGUSER_NAME}@localhost:5432"
RUN_ID="$(date +%s)_$$"

DEFAULT_TESTS=(
  phase2_auth_verification phase2_edge_case_audit phase2_operational_security server_boot_e2e
  phase3a_announcements_3nf phase3b_email_tokens
  announcement_lifecycle phase2_display_auth phase2_display_race
  phase2_first_login_enforcement phase2_displays_frontend_contract
)
TESTS=("$@")
[ ${#TESTS[@]} -eq 0 ] && TESTS=("${DEFAULT_TESTS[@]}")

SEED_PW="$(openssl rand -base64 24 | tr -d '\n')"
LOG_DIR="${TEST_LOG_DIR:-$(mktemp -d)}"
CREATED=()
cleanup() {
  for db in "${CREATED[@]}"; do
    case "$db" in paskil_test_dev_suite_"${RUN_ID}"_*) dropdb -h localhost --if-exists "$db" >/dev/null 2>&1 ;; esac
  done
}
trap cleanup EXIT

pass=0; fail=0; n=0
for t in "${TESTS[@]}"; do
  n=$((n + 1))
  db="paskil_test_dev_suite_${RUN_ID}_${n}"
  createdb -h localhost "$db" || { echo "FAIL  $t (createdb)"; fail=$((fail + 1)); continue; }
  CREATED+=("$db")
  url="${PG_BASE}/${db}"
  log="${LOG_DIR}/${t}.log"
  if ! DATABASE_URL="$url" node src/config/migrate.js >"$log" 2>&1; then
    echo "FAIL  $t (migrate; see $log)"; fail=$((fail + 1)); continue
  fi
  if ! DATABASE_URL="$url" NODE_ENV=development ALLOW_CLEAN_ACCOUNT_SEED=true SEED_DEFAULT_PASSWORD="$SEED_PW" \
       node scripts/seed_clean_accounts.js >>"$log" 2>&1; then
    echo "FAIL  $t (seed; see $log)"; fail=$((fail + 1)); continue
  fi
  if DATABASE_URL="$url" SEED_DEFAULT_PASSWORD="$SEED_PW" SMTP_USER= SMTP_PASS= BREVO_API_KEY= FROM_EMAIL= FROM_NAME= DEMO_ADVISER_EMAIL= \
       timeout 180 node "test/${t}.test.js" >>"$log" 2>&1; then
    echo "PASS  $t"; pass=$((pass + 1))
  else
    echo "FAIL  $t (see $log)"; fail=$((fail + 1))
  fi
done

echo "---"
echo "passed=${pass} failed=${fail} logs=${LOG_DIR}"
[ "$fail" -eq 0 ]
