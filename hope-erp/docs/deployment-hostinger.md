# Deploy hope.brandmatrix.net on the shared Hostinger VPS

Owner: Claude Code (deployment, database). Written 2026-12-16, modelled on the owner's MileNVia deployment
(`E:\Project_Management\docs\backend\hostinger.md`), which runs on the same server. Replaces `deployment-vps.md`
(a dedicated-server plan that was never carried out) for this server.

The VPS (Hostinger, Ubuntu 24.04, `72.62.248.232`) also runs Whatix (`127.0.0.1:8081`), MileNVia
(`127.0.0.1:8082`) and Frappe, all behind the same host Nginx. HOPE Club ERP has its own folder, Compose project,
Docker networks and loopback ports, so installing or updating it never touches the other apps.

| Setting | HOPE Club ERP |
|---|---|
| Repository | `https://github.com/talhajaved024/HopeERP` (private recommended: [appendix A](#appendix-a-private-repository-read-only-deploy-key)) |
| Deployed branch | `production`, moved by CI only |
| Host folder and Compose project | `/opt/hope-erp`, `hope-erp` |
| Settings file | `/opt/hope-erp/.env` (root only, mode 600; never in Git or chat) |
| Code | `/opt/hope-erp/repo` (front end and API together; built into separate containers) |
| Files | `/opt/hope-erp/files/hope-erp/…` (receipts, reports, photos, videos, avatars, as plain files) |
| Database | PostgreSQL 18 in Docker, data in `/opt/hope-erp/database` (never copied while it runs) |
| Backups | `/opt/hope-erp/backups` (nightly + one before every deployment) |
| Public addresses | `https://hope.brandmatrix.net` (portal), `https://files.hope.brandmatrix.net` (signed file links) |
| Host Nginx site | `/etc/nginx/conf.d/hope-erp.conf` → portal lanes `127.0.0.1:8083` and `:8084`, files `127.0.0.1:8085` |
| Docker subnets | `172.29.66.0/24` (internal: database, queue), `172.29.67.0/24` (outward) |
| Timers | `hope-erp-update.timer` (every 2 min), `hope-erp-backup.timer` (02:30 daily, server time) |

## How a change reaches production

1. Code is committed on the PC and pushed to `main`. Other branches only run the checks.
2. GitHub Actions **Verify** runs in parallel (about 10–15 minutes):
   - lint, typecheck, unit and integration tests, the dependency audit and both builds;
   - the full browser suite;
   - the production layout started from `deploy/hostinger/compose.yaml` on an empty database, with the first super
     admin created (`smoke.sh`).
3. Only if every job passes, **promote** fast-forwards `production` to that commit. A commit that fails never reaches
   the VPS.
4. Within two minutes the VPS timer runs `/usr/local/sbin/hope-erp-update` (`deploy/hostinger/update.sh`):
   1. builds the images while the current version keeps serving;
   2. snapshots the database to `backups/pre-<sha>-<time>.dump`;
   3. applies migrations;
   4. replaces **lane A** (API and portal) and waits until it answers on the new version, while Nginx sends everyone
      to lane B;
   5. replaces lane B, then the PDF worker.

   **Nobody is interrupted or signed out.** Sessions live in the database and the signing keys never change. Open tabs
   show "HOPE Club ERP was updated. Reload…" within five minutes.
5. `/opt/hope-erp/.update-status` reads `live <sha>` after a healthy rollout, or `attempt <sha>` after a failure.
   - If lane A fails, lane B keeps serving the previous version, so the site stays up.
   - A failed revision is not retried by itself. Read the log (Operations), then push a fix or run
     `hope-erp-update --retry`.

Never edit files in `/opt/hope-erp/repo` on the server: the updater refuses to deploy over local changes. Change the
code on the PC and push. To deploy at once instead of waiting for the timer: `systemctl start hope-erp-update.service`.

## First installation, step by step

Where each step runs: **hPanel** (Hostinger web panel), **GitHub**, **PowerShell** (your PC), **VPS** (the SSH window,
as root), **Browser**. Do one step at a time and compare with **Expected** before going on.

### Step 0. DNS (hPanel)

Domains → `brandmatrix.net` → DNS records. Add two records, TTL 300:
- `A hope 72.62.248.232`
- `A files.hope 72.62.248.232`

Remove any other `A`, `AAAA` or `CNAME` record with those names.

**Expected** (any machine): `nslookup hope.brandmatrix.net 8.8.8.8` and `nslookup files.hope.brandmatrix.net 8.8.8.8`
each return only `72.62.248.232`.

### Step 1. Let CI create `production` (GitHub)

In GitHub → Actions, the latest **Verify** run on `main` must pass all four jobs (verify, e2e, deployment, promote).

**Expected:** a `production` branch exists. The VPS installs from it.

### Step 2. Connect to the VPS (PowerShell)

```powershell
ssh root@72.62.248.232
```

### Step 3. Read-only checks (VPS)

Nothing changes on the server.

```bash
docker compose version
ss -ltnp | grep -E ':(8083|8084|8085)\b' || echo "8083-8085 free"
docker network inspect $(docker network ls -q) --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}} {{end}}' | grep -E '172\.29\.6[67]\.' || echo "no subnet overlap"
nginx -T 2>/dev/null | grep -nE 'server_name .*hope\.brandmatrix' || echo "no existing HOPE site"
nproc; free -h; df -h /
```

**Expected:**
- Docker Compose 2.24 or newer.
- `8083-8085 free`, `no subnet overlap`, `no existing HOPE site`.
- **Memory:** HOPE Club ERP needs about **10–12 GB** at its busiest. If `free -h` shows less "available" than that,
  stop and tell Claude: the database settings in `compose.yaml` will be lowered first.
- At least 30 GB free on `/` (images, files, backups).

### Step 4. Folders, code and settings (VPS)

```bash
umask 077
install -d -m 0700 /opt/hope-erp
install -d -m 0700 /opt/hope-erp/{database,backups}
install -d -m 0755 /opt/hope-erp/files
cd /opt/hope-erp
(umask 022 && git clone --branch production https://github.com/talhajaved024/HopeERP.git repo)   # private repo: appendix A first
bash repo/deploy/hostinger/new-env.sh /opt/hope-erp/.env hope.brandmatrix.net files.hope.brandmatrix.net
ls -l /opt/hope-erp/.env
```

**Expected:** `Wrote /opt/hope-erp/.env (mode 600)` and `-rw------- 1 root root … .env`.

The code is cloned readable (`umask 022`), because PostgreSQL's container user must read its first-start script. Only `.env`, `database/` and `backups/` are root-only. (First installation, 16 Dec 2026: a clone under `umask 077` made PostgreSQL restart with "Permission denied" on `/docker-entrypoint-initdb.d/`; `update.sh` now resets the code's permissions on every run.)

The script generates every password and key. **Save a copy of the whole file in a password manager** (view it on
the server only: `cat /opt/hope-erp/.env`). Without it, the encrypted donor contacts and the backups cannot be read.

**Gmail, WhatsApp and Google sign-in.** Open the file with `nano /opt/hope-erp/.env`. At the end, after each `=`,
type the value from your PC's `.env`:
- `GMAIL_USER`, `GMAIL_APP_PASSWORD`;
- `WHATSAPP_API_KEY` (your PC's `whatsapp_api_key`);
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, if donors should sign in with Google. In Google Cloud Console, also add
  `https://hope.brandmatrix.net/bff/donor-portal/auth/google/callback` as an authorised redirect URI.

Save with **Ctrl+O**, **Enter**, **Ctrl+X**. Check without showing any value:

```bash
for k in DOMAIN FILES_DOMAIN GMAIL_USER GMAIL_APP_PASSWORD WHATSAPP_API_KEY GOOGLE_CLIENT_ID; do grep -q "^$k=." /opt/hope-erp/.env && echo "$k: set" || echo "$k: EMPTY"; done
```

### Step 5. Nginx sites and HTTPS certificates (VPS)

```bash
install -m 0644 /opt/hope-erp/repo/deploy/hostinger/hope-erp.nginx.conf /etc/nginx/conf.d/hope-erp.conf
nginx -t && systemctl reload nginx
certbot --nginx --redirect -d hope.brandmatrix.net -d files.hope.brandmatrix.net
nginx -t && systemctl reload nginx
curl -sI https://whatix.brandmatrix.net | head -1
curl -sI https://pm.brandmatrix.net | head -1
curl -sI https://hope.brandmatrix.net | head -1
```

**Expected:**
- the certificate is deployed for both names;
- Whatix and PM answer `200`;
- HOPE answers `502 Bad Gateway`. That is correct for now: HTTPS works, and the app isn't running yet.

If `nginx -t` says `failed`, stop. The `&&` means Nginx was not reloaded, so the other sites are untouched. Open
Whatix and PM in a browser too: a shared Nginx change once broke browsers while curl still worked.

### Step 6. First start: empty database, migrations, both lanes (VPS)

```bash
install -m 0755 /opt/hope-erp/repo/deploy/hostinger/update.sh /usr/local/sbin/hope-erp-update
install -m 0755 /opt/hope-erp/repo/deploy/hostinger/backup.sh /usr/local/sbin/hope-erp-backup
hope-erp-update
```

The first run takes 5–10 minutes. It builds the images, then:
1. PostgreSQL starts on the empty `database/` folder and creates the roles and an **empty** `hope_erp` database;
2. a snapshot is taken;
3. the migrations add the tables and reference lists (roles, permissions, statuses, payment methods; no users,
   donors or donations);
4. the file bucket is prepared;
5. both lanes and the worker start.

**Expected:** `Lane a live on <sha>`, `Lane b live on <sha>`, then `Healthy HOPE Club ERP revision <sha>`.

### Step 7. The super admin (VPS)

The only account the deployment creates. Everyone else is invited from Users. Paste each line unchanged and answer
at its prompt. The password doesn't appear while you type. Use a new one from a password manager, at least 12
characters, and never paste it into chat.

```bash
read -rp 'Super admin email: ' admin_email
read -rsp 'Super admin password: ' admin_password; echo
echo "email: $admin_email  password length: ${#admin_password}"
```

```bash
cd /opt/hope-erp
hope=(docker compose --env-file /opt/hope-erp/.env -p hope-erp -f /opt/hope-erp/repo/deploy/hostinger/compose.yaml)
printf '%s' "$admin_password" | HOPE_ROOT=/opt/hope-erp "${hope[@]}" run --rm -T --no-deps api-a dist/create-super-admin.js "$admin_email"; unset admin_password
```

**Expected:** `Super admin created: <email>`. Running it again answers "A super admin already exists".

### Step 8. Automatic updates and nightly backups (VPS)

```bash
install -m 0644 /opt/hope-erp/repo/deploy/hostinger/hope-erp-{update,backup}.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now hope-erp-update.timer hope-erp-backup.timer
hope-erp-backup
systemctl list-timers 'hope-erp-*'
```

**Expected:** `Backup nightly-<date>.dump (…)`, and both timers listed with a next run time.

### Step 9. Acceptance (Browser)

1. Open `https://hope.brandmatrix.net`, sign in as the super admin and **scan the QR code** with an authenticator app.
   Enter the 6 digits, then **save the recovery codes** offline.
2. Users → Invite: invite one colleague. The invitation email arrives from Gmail within a minute.
3. Add a donor and a donation, issue a receipt, and download its PDF. Check that `/opt/hope-erp/files/hope-erp/`
   now holds files.
4. "Send on WhatsApp" to a number you own.
5. Check that `https://whatix.brandmatrix.net` and `https://pm.brandmatrix.net` still work.

## Operations

```bash
cd /opt/hope-erp
hope=(docker compose --env-file /opt/hope-erp/.env -p hope-erp -f /opt/hope-erp/repo/deploy/hostinger/compose.yaml)
export HOPE_ROOT=/opt/hope-erp
```

| Task | Command |
|---|---|
| State of the last deployment | `cat .update-status` and `journalctl -u hope-erp-update --since today` |
| Containers and health | `"${hope[@]}" ps` |
| Logs | `"${hope[@]}" logs --tail 80 api-a portal-a worker` |
| Deploy now | `systemctl start hope-erp-update.service` |
| Retry a failed revision | `hope-erp-update --retry` |
| Pause automatic updates | `systemctl stop hope-erp-update.timer` (start it again afterwards) |
| Backup now | `hope-erp-backup` |
| Database console (read only) | `"${hope[@]}" exec postgres psql -U postgres -d hope_erp` |
| Never | `"${hope[@]}" config` without `--quiet` (prints the secrets); `down -v`; deleting `database/` |

**Restore a backup** (data loss risk: ask Claude first). Stop the timer and both lanes. Then use
`pg_restore --clean --if-exists -d hope_erp /backups/<file>.dump` inside the postgres container, and run
`hope-erp-update --retry`.

**Open items:**
- **Off-server copies.** Backups share the VPS disk, so losing the disk loses everything. Next step: a nightly copy of
  `files/` and `backups/` to Cloudflare R2 or another machine.
- **GitHub branch rules** for `main` and `production`: block force-push and deletion.

## Appendix A. Private repository: read-only deploy key

The VPS gets its own key, which can only read this one repository and can never change it.

```bash
install -d -m 0700 /root/.ssh
ssh-keygen -t ed25519 -N '' -C 'hope-erp-vps-deploy-readonly' -f /root/.ssh/hope_erp_deploy
grep -q '^Host github-hope-erp$' /root/.ssh/config 2>/dev/null || printf '\nHost github-hope-erp\n  HostName github.com\n  User git\n  IdentityFile /root/.ssh/hope_erp_deploy\n  IdentitiesOnly yes\n' >> /root/.ssh/config
chmod 600 /root/.ssh/config
cat /root/.ssh/hope_erp_deploy.pub
```

**GitHub:** HopeERP → Settings → Deploy keys → Add deploy key.
- Title: `VPS hope-erp (read-only)`.
- Key: paste the line printed above (it starts with `ssh-ed25519`).
- Leave **Allow write access** unticked.

github.com's host key is already trusted on this server (MileNVia's appendix A). Then:

```bash
ssh -T git@github-hope-erp      # "Hi talhajaved024/HopeERP! You've successfully authenticated…"
git clone --branch production git@github-hope-erp:talhajaved024/HopeERP.git /opt/hope-erp/repo   # step 4, private repo
```
