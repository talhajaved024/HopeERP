# Deploy hope.brandmatrix.net on the shared Hostinger VPS

Owner: Claude Code (deployment, database). Written 2026-12-16, modelled on the owner's MileNVia deployment
(`E:\Project_Management\docs\backend\hostinger.md`), which runs on the same server. Replaces `deployment-vps.md`
(a dedicated-server plan that was never carried out) for this server.

The VPS (Hostinger, Ubuntu 24.04, `72.62.248.232`) also runs Whatix (`127.0.0.1:8081`), MileNVia
(`127.0.0.1:8082`) and Frappe, all behind the same host Nginx. HOPE Club ERP has its own folder, Compose project,
Docker networks and loopback ports, so installing or updating it never touches the other apps.

**Installed 16 Dec 2026** by the owner, guided by Claude, following this guide. First revision `36f87b6`; the
timer then deployed `0de5862` by itself. Every problem met that day is written into the steps below and into
[Troubleshooting](#troubleshooting), so a new installation can follow this guide from top to bottom.
To rebuild on a new server **with the existing data**, read [Rebuild on a new server](#rebuild-on-a-new-server-from-backups)
first.

| Setting | HOPE Club ERP |
|---|---|
| Repository | `https://github.com/talhajaved024/HopeERP` (private from 23 to 24 Dec 2026, public again since 24 Dec until the browser tests pass on GitHub's private machines; the server reads it with its own key either way, [appendix A](#appendix-a-private-repository-read-only-deploy-key)) |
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
   3. applies migrations (this step also starts the virus scanner, `clamav`: about 1 GB of memory, 2 GB for half a
      minute when it loads new signatures);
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

Domains → `brandmatrix.net` → DNS / Nameservers → **DNS records**. Add two records, TTL 300:
- `A hope 72.62.248.232`
- `A files.hope 72.62.248.232`

Type only `hope` and `files.hope` in the Name field; hPanel adds `.brandmatrix.net`. Add them in the DNS records
list, not under Websites → Subdomains (that points the name at shared hosting, not the VPS). Remove any other `A`,
`AAAA` or `CNAME` record with those names. On 16 Dec 2026 `hope` already existed; only `files.hope` was added, and
it took a few minutes to appear.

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

On 16 Dec 2026: Compose v5.8.0, 8 vCPU, 31 GB memory (20 GB available), 332 GB free disk, **no swap**. Swap is
optional; adding it affects every app on the server.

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

The script generates every password and key, on the server; nobody else ever sees them.

**Save a copy of the whole file in a password manager.**
- On the server: `cat /opt/hope-erp/.env`.
- Copy all the lines into a secure note, for example "Hope ERP server settings", then `clear`.
- Never paste it into chat, email or an ordinary document.
- Why: it holds the key that decrypts donors' phone numbers and emails, and the database passwords. Rebuilding from
  a backup needs this exact file. Without it, the donor contacts in every backup are lost for good.

**Gmail, WhatsApp and Google sign-in.** Open the file with `nano /opt/hope-erp/.env`. At the end, after each `=`,
type the value from your PC's `.env`:
- `GMAIL_USER`, `GMAIL_APP_PASSWORD`;
- `WHATSAPP_API_KEY` (your PC's `whatsapp_api_key`): paste it, never type it, then check it as in [WhatsApp is refused](#whatsapp-is-refused);
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, if donors should sign in with Google.

**Google Cloud Console** (needed for "Continue with Google"; otherwise Google answers `redirect_uri_mismatch`):
1. console.cloud.google.com → the project used for Hope ERP → ☰ → APIs & Services → Credentials.
2. Under OAuth 2.0 Client IDs, open the client whose ID matches `GOOGLE_CLIENT_ID`.
3. Authorised redirect URIs → **+ Add URI** → `https://hope.brandmatrix.net/bff/donor-portal/auth/google/callback`
   → Save. Keep the `localhost` entry for development. It can take a few minutes to apply.

Save with **Ctrl+O**, **Enter**, **Ctrl+X**. Check without showing any value:

```bash
for k in DOMAIN FILES_DOMAIN GMAIL_USER GMAIL_APP_PASSWORD WHATSAPP_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET; do grep -q "^$k=." /opt/hope-erp/.env && echo "$k: set" || echo "$k: EMPTY"; done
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

**Expected** near the end:

```
Done: 51 applied, 1 already applied.          (from 16 Dec; the number grows with each migration, 61 on 22 Dec)
File bucket ready; uploads allowed from https://hope.brandmatrix.net.
Lane a live on <sha>
Lane b live on <sha>
Healthy HOPE Club ERP revision <sha>
```

From the PC, `https://hope.brandmatrix.net/bff/version` now returns `{"version":"<sha>"}`.

**If it stops with an error, don't simply run it again.** The script records the failed attempt and waits for a fix.
Read the logs and see [Troubleshooting](#troubleshooting). Once fixed, resume with `hope-erp-update --retry`.

### Step 7. The super admin (VPS)

The only account the deployment creates. Everyone else is invited from Users.

**The password:**
- Make a **new** one in a password manager and save it there first.
- At least 12 characters. 16 or more random characters, or four or five unrelated words, is best.
- **It must never have been used anywhere.** The server checks every new password against the "Have I Been Pwned"
  list of leaked passwords, and refuses a match.
- Never paste it into chat.

**Paste each line on its own, unchanged, and answer at its prompt before pasting the next.**
- Type your email only after `Super admin email:` appears. Don't edit `admin_email` in the command: it is the name
  of the variable that holds what you type. Replacing it gives "not a valid identifier".
- Pasting several `read` lines at once makes the second line be read as the answer to the first.
- Passwords don't appear while you type.

```bash
read -rp 'Super admin email: ' admin_email
```
```bash
read -rsp 'Super admin password: ' admin_password; echo
```
```bash
read -rsp 'Repeat password: ' admin_password2; echo
```
```bash
[ "$admin_password" = "$admin_password2" ] && echo "OK: $admin_email, password length ${#admin_password}" || echo "PASSWORDS DIFFER: run the two password lines again"
```

Go on only after `OK` with the right email and a length of 12 or more:

```bash
cd /opt/hope-erp
v=$(curl -s http://127.0.0.1:8083/bff/version | grep -o '[0-9a-f]\{12\}'); echo "app version: $v"
hope=(docker compose --env-file /opt/hope-erp/.env -p hope-erp -f /opt/hope-erp/repo/deploy/hostinger/compose.yaml)
printf '%s' "$admin_password" | HOPE_ROOT=/opt/hope-erp APP_VERSION=$v "${hope[@]}" run --rm -T --no-deps api-a dist/create-super-admin.js "$admin_email"; echo "exit code: $?"
unset admin_password admin_password2
```

`APP_VERSION` must name the images that are live now; the line above reads it from the running portal.

**Expected:**

```
app version: <12 characters>
Super admin created: <email>. Sign in at the portal to set up two-step verification.
exit code: 0
```

**Read the output before going on.** `exit code: 1` means nothing was created; the line above it says why.
- "This password has appeared in a data breach": choose another, then repeat the two password lines, the check and
  the block.
- "A super admin already exists": one was already created; sign in as them.

To confirm the account exists (shows no password):

```bash
docker exec hope-erp-postgres-1 psql -U postgres -d hope_erp -c "SELECT email, role, is_active, failed_logins, locked_until FROM app.users;"
```

### Step 8. Automatic updates and nightly backups (VPS)

```bash
install -m 0644 /opt/hope-erp/repo/deploy/hostinger/hope-erp-{update,backup}.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now hope-erp-update.timer hope-erp-backup.timer
hope-erp-backup
systemctl list-timers 'hope-erp-*' --no-pager
```

**Expected:**
- `Backup nightly-<date>.dump (…); files folder: …` (176 KB on the first, empty day).
- Two timers: `hope-erp-backup` with its next 02:30, and `hope-erp-update`. The update timer's NEXT column is blank
  while its first run is still going; it fires 2 minutes after each run ends.
- Without `--no-pager`, a wide list opens in the `less` viewer (`~` lines down the screen). Press `q` to leave it.

The first timer run starts at once. If `production` has moved on since step 6, it deploys the new revision by
itself. That's a free test of the update path: `journalctl -fu hope-erp-update` shows `Lane a live…`,
`Lane b live…`, `Healthy…`. Press Ctrl+C to stop watching.

### Step 9. Acceptance (Browser)

1. Wait until `journalctl -u hope-erp-update --no-pager | tail -3` ends with `Healthy…`. Then open
   `https://hope.brandmatrix.net` and use the **staff** sign-in, not the donor side.
   - Sign in as the super admin and **scan the QR code** with Google or Microsoft Authenticator.
   - Enter the 6 digits, then **save the recovery codes** offline. They're shown only once.
   - "The email or password is incorrect" can also mean the account doesn't exist, or is locked after 5 failures.
     Don't keep trying: run the users query from step 7.
2. Users → Invite: invite one colleague. The invitation email arrives from Gmail within a minute.
3. Add a donor and a donation, issue a receipt, and download its PDF. Check that `/opt/hope-erp/files/hope-erp/`
   now holds files.
4. "Send on WhatsApp" to a number you own.
5. Check that `https://whatix.brandmatrix.net` and `https://pm.brandmatrix.net` still work.

## Troubleshooting

Problems met during the first installation (16 Dec 2026), and how to find others.

| Symptom | Cause and fix |
|---|---|
| Step 6: `container hope-erp-postgres-1 is unhealthy` within seconds | Run `docker ps -a --filter name=hope-erp-postgres` and `docker logs --tail 40 hope-erp-postgres-1`. **"Restarting"** plus `ls: cannot open directory '/docker-entrypoint-initdb.d/': Permission denied` means the code was cloned root-only (`umask 077`). Fix, only while the database is still empty: `docker rm -f hope-erp-postgres-1`, `rm -rf /opt/hope-erp/database/*`, `chmod -R u=rwX,go=rX /opt/hope-erp/repo`, `hope-erp-update --retry`. Step 4 now clones under `umask 022`, and `update.sh` resets these permissions on every run. |
| A rerun of `hope-erp-update --retry` fails the same way in 2 seconds | The broken container from the first attempt is still there ("Created 3 hours ago"). Remove it as above before retrying. |
| Step 7: `read: '…@…': not a valid identifier` | The email was typed into the command in place of `admin_email`. Paste the line unchanged and type the email at the prompt. |
| Step 7: `This password has appeared in a data breach` | The password is on the leaked-passwords list. Choose a new one. Change it anywhere else it is used, too. |
| Sign-in: "The email or password is incorrect" | Run the users query (step 7). `(0 rows)`: the super admin was never created, so redo step 7 and read its output. `failed_logins` 1 or more: wrong password. At 5 failures the account locks for up to 15 minutes, with the same message. |
| The site answers 502 after a deployment | `cat /opt/hope-erp/.update-status`, then `journalctl -u hope-erp-update --since today --no-pager \| tail -60`. |
| Any container | `"${hope[@]}" ps` (see Operations), then `docker logs --tail 60 <container>`. |

### WhatsApp is refused

"The WhatsApp service refused this server" means Whatix answered 401 or 403. Nothing was sent. Ask Whatix from inside
the API container (this sends no message):

```bash
docker exec hope-erp-api-a-1 /nodejs/bin/node -e "fetch('https://whatix.brandmatrix.net/api/external/v1/status',{headers:{Authorization:'Bearer '+process.env.WHATSAPP_API_KEY}}).then(async r=>console.log(r.status,(await r.text()).slice(0,200)))"
```

- **`403`: the address is not allowed.** Whatix runs on the same server, so Hope ERP's calls arrive from its own Docker
  network, not from the public address. `EXTERNAL_API_ALLOWED_IPS` in `/opt/whatix/.env` must contain
  `172.29.67.0/24`. Then recreate Whatix's `api` container.
- **`401`: the key is wrong.** Compare fingerprints, never the keys. The first must be one of the second:

  ```bash
  grep "^WHATSAPP_API_KEY=" /opt/hope-erp/.env | cut -d= -f2- | tr -d '\r\n' | sha256sum | cut -c1-12
  grep "^EXTERNAL_API_KEY_SHA256=" /opt/whatix/.env | cut -d= -f2- | tr ',' '\n' | cut -c1-12
  ```

  After correcting `/opt/hope-erp/.env`, recreate `api-a`, then `api-b`. They read it only when they are created.
- **`200` with `"ready":true`:** the connection works.

A test run directly on the server proves neither: it comes from the public address and may use another key. Whatix
blocks a network for a while after 20 wrong keys in 15 minutes.

## Larger uploads: one change to Nginx (since 23 Dec 2026)

Vendors send videos of up to 300 MB; the Nginx site allowed 110 MB. Deployments never touch Nginx, so run this once on the
server, as root. It changes one number in HOPE's own site file and reloads only if the whole configuration is valid:

```bash
cp -a /etc/nginx/conf.d/hope-erp.conf /root/hope-erp.conf.before-300mb
sed -i 's/client_max_body_size 110m;/client_max_body_size 310m;/' /etc/nginx/conf.d/hope-erp.conf
grep -n client_max_body_size /etc/nginx/conf.d/hope-erp.conf
nginx -t && systemctl reload nginx
```

`grep` must show `6m` and `310m`. Until this is done, a video over 110 MB fails while uploading; everything else works.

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
| Live version | `curl -s http://127.0.0.1:8083/bff/version` |
| Staff accounts (no passwords shown) | `docker exec hope-erp-postgres-1 psql -U postgres -d hope_erp -c "SELECT email, role, is_active, failed_logins, locked_until FROM app.users;"` |
| Timers | `systemctl list-timers 'hope-erp-*' --no-pager` |
| Logs | `"${hope[@]}" logs --tail 80 api-a portal-a worker` |
| Deploy now | `systemctl start hope-erp-update.service` |
| Retry a failed revision | `hope-erp-update --retry` |
| Pause automatic updates | `systemctl stop hope-erp-update.timer` (start it again afterwards) |
| Virus scanner works | `"${hope[@]}" run --rm -T --no-deps api-a dist/check-scanner.js` (scans a harmless test file that every scanner reports) |
| Video conversion works | `"${hope[@]}" run --rm -T --no-deps worker node dist/check-video.js` (converts a 4-second test film) |
| Virus scanner is down | PDF uploads say they can't be checked; nothing else is affected. `"${hope[@]}" logs --tail 40 clamav`, then `"${hope[@]}" up -d --no-build --no-deps clamav` |
| Backup now | `hope-erp-backup` |
| Database console (read only) | `"${hope[@]}" exec postgres psql -U postgres -d hope_erp` |
| Never | `"${hope[@]}" config` without `--quiet` (prints the secrets); `down -v`; deleting `database/` |

**Restore a backup** (data loss risk: ask Claude first). Stop the timer and both lanes. Then use
`pg_restore --clean --if-exists -d hope_erp /backups/<file>.dump` inside the postgres container, and run
`hope-erp-update --retry`.

## Rebuild on a new server from backups

For a server that is lost or replaced, keeping the existing data. **This path has not been rehearsed yet. Do it with
Claude, and rehearse it once on a spare server before it is needed.**

You need:
1. the copy of `/opt/hope-erp/.env` from the password manager (step 4). **Not a new one:** `new-env.sh` would make new
   keys that can't decrypt the old donor contacts;
2. the newest `backups/nightly-<date>.dump` (or a `pre-…` snapshot);
3. a copy of `files/`.

Today all three exist only on the VPS disk; see the open items.

Outline:
1. Steps 0–3 as written. Point DNS at the new server's address.
2. Step 4, except `new-env.sh`: put the saved file back as `/opt/hope-erp/.env` (`chmod 600`), copy `files/` to
   `/opt/hope-erp/files/`, and the dump to `/opt/hope-erp/backups/`.
3. Steps 5 and 6. Step 6 creates an empty database with the same passwords and migrates it.
4. Stop both lanes and the worker. Restore into the database:
   `docker exec hope-erp-postgres-1 pg_restore -U postgres --clean --if-exists -d hope_erp /backups/<file>.dump`.
   Then run `hope-erp-update --retry`.
5. **Skip step 7.** The super admin and every account come back with the data. Then step 8, and step 9 using the
   existing accounts.

## Open items

- **Off-server copies.** Backups share the VPS disk, so losing the disk loses everything. Next step: a nightly copy of
  `files/` and `backups/` to Google storage (the owner's choice, 23 Dec 2026; Cloud Storage or Drive still to be decided).
- **Private repository again.** On 24 Dec 2026 the browser tests failed on GitHub's machines for private repositories and
  passed for the same commit once it was public. Find the cause, then repeat steps 4 and 5 of
  [appendix A](#appendix-a-private-repository-read-only-deploy-key).
- **GitHub branch rules** for `main` and `production`: block force-push and deletion.
- **A rehearsed restore.** Run [Rebuild on a new server](#rebuild-on-a-new-server-from-backups) once on a spare server.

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

### A server that is already running (switch from public to private)

Keep this order: the server must read with its own key **before** the repository becomes private, or updates stop
(the site itself stays up).

1. **VPS:** create the key. Safe to run twice.

```bash
install -d -m 0700 /root/.ssh
[ -f /root/.ssh/hope_erp_deploy ] || ssh-keygen -q -t ed25519 -N '' -C 'hope-erp-vps-deploy-readonly' -f /root/.ssh/hope_erp_deploy
grep -q '^Host github-hope-erp$' /root/.ssh/config 2>/dev/null || printf '\nHost github-hope-erp\n  HostName github.com\n  User git\n  IdentityFile /root/.ssh/hope_erp_deploy\n  IdentitiesOnly yes\n' >> /root/.ssh/config
chmod 600 /root/.ssh/config
ssh-keygen -F github.com 2>/dev/null | grep -q ssh-ed25519 || echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' >> /root/.ssh/known_hosts
cat /root/.ssh/hope_erp_deploy.pub
```

2. **GitHub:** add the printed line as a deploy key, as above, **without** write access.
3. **VPS:** test the key, and switch only if it works.

```bash
if GIT_SSH_COMMAND='ssh -o BatchMode=yes' git ls-remote git@github-hope-erp:talhajaved024/HopeERP.git refs/heads/production | grep production; then
  git -C /opt/hope-erp/repo remote set-url origin git@github-hope-erp:talhajaved024/HopeERP.git
  systemctl start hope-erp-update.service && echo "OK: the server now uses its own key"
else
  echo "STOP: the key does not work yet. Nothing was changed."
fi
```

4. **GitHub:** Settings → General → Danger Zone → Change visibility → Make private.
5. **VPS:** `systemctl start hope-erp-update.service && echo OK`. It must still print OK.

To go back (only while the repository is public):
`git -C /opt/hope-erp/repo remote set-url origin https://github.com/talhajaved024/HopeERP.git`

**GitHub's checks on a private repository.** They run on smaller machines (2 processors), where the browser tests failed
on 24 Dec 2026 (see [Open items](#open-items)). A free account includes $12 of computing a month, about 2,000 minutes at
$0.006. A push used about 24 minutes in December 2026, and may use up to twice that on the smaller machines. When the
allowance is used up and no payment method is set, checks stop, and so do deployments, until the next month.
