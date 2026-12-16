#!/usr/bin/env bash
# Writes a NEW settings file with freshly generated secrets: new-env.sh <file> <domain> <files-domain>.
# Run once at installation (deployment guide, step 4), and by smoke.sh for a throwaway copy. Refuses to overwrite: a
# second run would orphan the database passwords and make encrypted donor contacts and backups unreadable.
# Prints nothing secret. Gmail, WhatsApp and Google values are added afterwards by hand (guide, step 4).
set -euo pipefail
file=${1:?Usage: new-env.sh <file> <domain> <files-domain>}
domain=${2:?domain}
files_domain=${3:?files domain}
if [[ -e $file ]]; then
  echo "$file already exists; not overwriting it." >&2
  exit 1
fi
umask 077
hex() { openssl rand -hex "$1"; }
key=$(mktemp -d)
trap 'rm -rf "$key"' EXIT
openssl genpkey -algorithm ed25519 -out "$key/private.pem" 2>/dev/null
openssl pkey -in "$key/private.pem" -pubout -out "$key/public.pem" 2>/dev/null
# One line each, newlines written as \n (the API turns them back into line breaks).
oneline() { awk '{printf "%s\\n", $0}' "$1"; }
{
  echo "# HOPE Club ERP production settings. Root only (mode 600). Never in Git or chat."
  echo "# Keep a copy of this whole file in a password manager: backups cannot be read without it."
  echo "DOMAIN=$domain"
  echo "FILES_DOMAIN=$files_domain"
  echo "MAIL_FROM=HOPE Club <no-reply@$domain>"
  echo "POSTGRES_PASSWORD=$(hex 24)"
  echo "DB_APP_PASSWORD=$(hex 24)"
  echo "DB_MIGRATOR_PASSWORD=$(hex 24)"
  echo "VALKEY_PASSWORD=$(hex 24)"
  echo "COOKIE_SECRET=$(hex 32)"
  echo "PASSWORD_PEPPER=$(hex 32)"
  echo "FIELD_ENCRYPTION_KEY=$(openssl rand -base64 32)"
  echo "JWT_PRIVATE_KEY='$(oneline "$key/private.pem")'"
  echo "JWT_PUBLIC_KEY='$(oneline "$key/public.pem")'"
  echo "STORAGE_ACCESS_KEY=hope-$(hex 8)"
  echo "STORAGE_SECRET_KEY=$(hex 24)"
  echo "# Filled in by hand (guide, step 4):"
  echo "GMAIL_USER="
  echo "GMAIL_APP_PASSWORD="
  echo "WHATSAPP_API_KEY="
  echo "GOOGLE_CLIENT_ID="
  echo "GOOGLE_CLIENT_SECRET="
} > "$file"
chmod 600 "$file"
echo "Wrote $file (mode 600)."
