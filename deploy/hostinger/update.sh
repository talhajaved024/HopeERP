#!/usr/bin/env bash
# Deploys the newest CI-verified revision of HOPE Club ERP (installed as /usr/local/sbin/hope-erp-update; run every two
# minutes by hope-erp-update.timer). CI (.github/workflows/verify.yml, job "promote") moves the `production` branch to
# a main commit only after every check passed, so this never builds an unverified commit.
#
# Without interrupting anyone:
#   1. build every image while the running version keeps serving;
#   2. snapshot the database (/opt/hope-erp/backups/pre-<sha>-<time>.dump);
#   3. apply migrations (written to work with the previous version still running: expand → migrate → contract);
#   4. replace lane A (api-a + portal-a) and wait until it is healthy, while Nginx sends everyone to lane B;
#   5. replace lane B the same way, then the worker.
# A lane that fails its health check stops the rollout: the other lane keeps serving the previous version.
# Sessions live in PostgreSQL and the signing keys in .env never change here, so nobody is signed out; open tabs
# offer "Reload" once they notice the new version (FE-005).
set -euo pipefail
if [[ $# -gt 1 || (${1:-} != "" && ${1:-} != "--retry") ]]; then
  echo "Usage: hope-erp-update [--retry]" >&2
  exit 2
fi
root=${HOPE_ROOT:-/opt/hope-erp}
cd "$root"
umask 077
exec 9>.update.lock
flock -n 9 || exit 0

branch=${HOPE_DEPLOY_BRANCH:-production}
domain=$(sed -n 's/^DOMAIN=//p' .env | tail -n 1)
a_port=$(sed -n 's/^PORTAL_A_PORT=//p' .env | tail -n 1); a_port=${a_port:-8083}
b_port=$(sed -n 's/^PORTAL_B_PORT=//p' .env | tail -n 1); b_port=${b_port:-8084}
if [[ -z $domain ]]; then
  echo "Set DOMAIN in $root/.env." >&2
  exit 1
fi

git -C repo fetch --quiet origin "$branch"
target=$(git -C repo rev-parse 'FETCH_HEAD^{commit}')
current=$(cat .update-status 2>/dev/null || true)
if [[ $current == "live $target" ]]; then exit 0; fi
if [[ $current == "attempt $target" && ${1:-} != "--retry" ]]; then
  echo "Previous attempt at $target needs review. Use --retry after correcting the failure." >&2
  exit 1
fi
if [[ -n $(git -C repo status --porcelain) ]]; then
  echo "Deployment checkout contains local changes; inspect git -C $root/repo status." >&2
  exit 1
fi
status() {
  printf '%s %s\n' "$1" "$target" > .update-status.tmp
  mv .update-status.tmp .update-status
}
status attempt
echo "Deploying $target"
(umask 022 && git -C repo checkout --quiet --detach "$target")
# The code is public; the containers' own users (PostgreSQL reads initdb/ and the role bootstrap) must be able to
# read it, whatever umask the first clone ran under. Only .env, database/ and backups/ stay root-only.
chmod -R u=rwX,go=rX repo

export APP_VERSION=${target:0:12} HOPE_ROOT="$root"
compose=(docker compose --env-file "$root/.env" -p hope-erp -f "$root/repo/deploy/hostinger/compose.yaml")
"${compose[@]}" config --quiet

# 1. Build while the old containers keep serving.
"${compose[@]}" --profile tools build migrate api-a portal-a worker

# Shared services: started if missing, untouched if unchanged.
"${compose[@]}" up -d --no-build --wait --wait-timeout 180 postgres valkey storage

# 2. Pre-upgrade snapshot (custom format; restore with pg_restore). Taken as postgres inside the container.
snapshot="pre-${target:0:12}-$(date -u +%Y%m%dT%H%M%SZ).dump"
"${compose[@]}" exec -T postgres pg_dump -U postgres -d hope_erp -Fc -f "/backups/$snapshot"
echo "Snapshot $snapshot"

# 3. Migrations.
"${compose[@]}" --profile tools run --rm -T migrate
# The file bucket and its CORS rule (idempotent; a new release may allow another origin).
"${compose[@]}" run --rm -T --no-deps api-a dist/prepare-storage.js

# 4–5. One lane at a time; the portal answers /bff/version with the new build when it is ready.
ready() {
  local port=$1 i
  for i in {1..45}; do
    if [[ $(curl -fsS --max-time 4 "http://127.0.0.1:$port/bff/version" 2>/dev/null) == *"\"$APP_VERSION\""* ]] &&
        curl -fsS --max-time 4 -o /dev/null "http://127.0.0.1:$port/login" 2>/dev/null; then
      return 0
    fi
    sleep 2
  done
  return 1
}
for lane in a b; do
  "${compose[@]}" up -d --no-build --no-deps --wait --wait-timeout 180 "api-$lane" "portal-$lane"
  port=$a_port; [[ $lane == b ]] && port=$b_port
  if ! ready "$port"; then
    echo "Lane $lane is not healthy on the new version; the other lane still serves the previous one." >&2
    echo "Inspect: docker compose -p hope-erp logs --tail 60 api-$lane portal-$lane" >&2
    exit 1
  fi
  echo "Lane $lane live on $APP_VERSION"
done
"${compose[@]}" up -d --no-build --no-deps --wait --wait-timeout 180 worker

# Through Nginx, as a visitor sees it.
if ! curl -fsS --max-time 8 -o /dev/null "https://$domain/login"; then
  echo "Both lanes are healthy, but https://$domain/login does not answer: check Nginx." >&2
  exit 1
fi
status live
# Keep the 10 newest pre-upgrade snapshots, and drop images of earlier releases.
ls -1t backups/pre-*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f --
docker image prune -f --filter "label=com.docker.compose.project=hope-erp" >/dev/null || true
echo "Healthy HOPE Club ERP revision $target"
