#!/usr/bin/env bash
# CI (job "deployment"): builds the real images and starts the exact VPS layout from compose.yaml on an empty
# database in a throwaway folder, creates the first super admin, and checks both lanes, /bff/version and that the
# database and Valkey are not published. Nothing here touches a real server.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(mktemp -d)
export HOPE_ROOT=$root APP_VERSION=ci$(date +%s)
mkdir -p "$root"/{database,files,backups}
bash "$here/new-env.sh" "$root/.env" hope.example.test files.hope.example.test
# Production refuses to start without a mail transport; nothing is sent in this check.
sed -i 's#^GMAIL_USER=$#SMTP_URL=smtp://127.0.0.1:2525#' "$root/.env"
compose=(docker compose --env-file "$root/.env" -p hope-erp-ci -f "$here/compose.yaml")
cleanup() {
  status=$?
  if [[ $status -ne 0 ]]; then "${compose[@]}" logs --tail 80 || true; fi
  "${compose[@]}" --profile tools down --volumes --remove-orphans || true
  sudo rm -rf "$root" 2>/dev/null || rm -rf "$root" || true
  exit $status
}
trap cleanup EXIT

"${compose[@]}" config --quiet
"${compose[@]}" --profile tools build migrate api-a portal-a worker
"${compose[@]}" up -d --no-build --wait --wait-timeout 180 postgres valkey storage
"${compose[@]}" --profile tools run --rm -T migrate
# The migrate step also starts the virus scanner, as on the server; it needs a minute to load its signatures.
"${compose[@]}" up -d --no-build --no-recreate --wait --wait-timeout 240 clamav
"${compose[@]}" run --rm -T --no-deps api-a dist/check-scanner.js
# The worker can convert a phone's video.
"${compose[@]}" run --rm -T --no-deps worker node dist/check-video.js

# The database is empty: no users yet. Then the first super admin, from an email and a password on standard input.
users=$("${compose[@]}" exec -T postgres psql -U postgres -d hope_erp -tAc 'SELECT count(*) FROM app.users')
test "$users" = 0
printf '%s' 'ci smoke super admin passphrase 2026' |
  "${compose[@]}" run --rm -T --no-deps api-a dist/create-super-admin.js owner@hope.example.test
# A second one is refused.
if printf '%s' 'another passphrase for the check' |
    "${compose[@]}" run --rm -T --no-deps api-a dist/create-super-admin.js second@hope.example.test; then
  echo "A second super admin was created" >&2; exit 1
fi

"${compose[@]}" up -d --no-build --wait --wait-timeout 180 api-a portal-a api-b portal-b worker
for port in 8083 8084; do
  curl -fsS --retry 10 --retry-connrefused --retry-delay 2 -o /dev/null "http://127.0.0.1:$port/login"
  curl -fsS "http://127.0.0.1:$port/bff/version" | grep -q "\"$APP_VERSION\""
done
# Only the portals and the file store listen on the host, and only on loopback.
published=$(docker ps --filter "label=com.docker.compose.project=hope-erp-ci" --format '{{.Ports}}' | tr ',' '\n' | grep -- '->' || true)
if grep -vE '^ *127\.0\.0\.1:(8083|8084|8085)->' <<<"$published"; then
  echo "Something is published beyond loopback 8083/8084/8085" >&2; exit 1
fi
echo "VPS layout smoke test passed ($APP_VERSION)"
