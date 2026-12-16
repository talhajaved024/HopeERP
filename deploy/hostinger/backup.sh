#!/usr/bin/env bash
# Nightly database backup (installed as /usr/local/sbin/hope-erp-backup; hope-erp-backup.timer, 02:30 server time).
# Writes /opt/hope-erp/backups/nightly-<date>.dump (pg_dump custom format, restore with pg_restore) and keeps 14 days.
# Files (/opt/hope-erp/files) are plain files: copy that folder as it is. Until backups are copied off this server,
# losing the disk loses the backups too; copying files/ and backups/ elsewhere is the next step (deployment guide).
set -euo pipefail
root=${HOPE_ROOT:-/opt/hope-erp}
cd "$root"
umask 077
exec 9>.backup.lock
flock -n 9 || exit 0
export HOPE_ROOT="$root"
compose=(docker compose --env-file "$root/.env" -p hope-erp -f "$root/repo/deploy/hostinger/compose.yaml")
name="nightly-$(date -u +%Y%m%d).dump"
"${compose[@]}" exec -T postgres pg_dump -U postgres -d hope_erp -Fc -f "/backups/$name.tmp"
"${compose[@]}" exec -T postgres pg_restore --list "/backups/$name.tmp" >/dev/null   # the dump is readable
mv "backups/$name.tmp" "backups/$name"
find backups -maxdepth 1 -name 'nightly-*.dump' -mtime +14 -delete
echo "Backup $name ($(du -h "backups/$name" | cut -f1)); files folder: $(du -sh files | cut -f1)"
