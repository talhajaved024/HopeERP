# HOPE Club ERP — secure deployment on a Hostinger VPS

> **Superseded on 2026-12-16 by [`deployment-hostinger.md`](deployment-hostinger.md)** for the shared Hostinger VPS (push → GitHub checks → `production` → VPS timer). This file is kept for its background on sizing and hardening.

Instructions for the coding agent (Codex) that deploys HOPE Club ERP to a single Hostinger VPS. The owner is the HOPE Club administrator who commissions the work.

Version 3 · 2026-11-26 · Sizing from the 1,000-user load test (document 6, `HOPE-ERP_6_Load_Test_Report.pdf`); security-audit fixes (`security-audit-report.pdf`): Valkey password built in (G3 done), database roles bootstrapped without passwords (§7). Source: `hope-erp/docs/deployment-vps.md`. The PDF is generated from this file with `npm run docs:pdf`. Edit the Markdown, then regenerate; never edit the PDF.

## 0. How to use this document

- Work through the sections **in order**. Every section ends with **Done when** checks. Do not start a section until the previous one's checks pass.
- Items marked **Owner decision** must be asked of the owner and answered before you act. Never guess a domain name, provider, email address or password.
- Read these first. They are the source of truth, and this guide does not repeat them:
  - `README.md`: local setup, commands, roles and lookups, impersonation, data protection.
  - `hope-erp/docs/runbook.md`: operating the system (deploy, rollback, key rotation, backups, monitoring).
  - `hope-erp/CLAUDE.md`: non-negotiable rules for money, security and migrations.
  - `app_context.md`: the change log. Append an entry when you finish.
- Stop and report to the owner if a step fails, if a command would delete data, or if anything here contradicts the code. Do not improvise around a security control.
- Record what you did in `app_context.md`: dates, versions, decisions, and the results of the checks in section 12.

## 1. What will run on the VPS

The reference topology in `docker-compose.prod.yml` assumes managed services: hosted PostgreSQL, PgBouncer, S3 storage and a load balancer. On one VPS, these become:

| Piece | Where on the VPS | Reachable from the internet |
|---|---|---|
| Caddy (TLS, HTTP to HTTPS, reverse proxy) | Host service (apt package) | Yes: ports 80 and 443 only |
| `portal`: Next.js staff portal | **Two** Docker containers (replicas), bound to `127.0.0.1:3000` and `127.0.0.1:3001`; Caddy balances across them | Only through Caddy |
| `api`: Express API | Docker container, internal network | No |
| `worker`: PDFs, email, imports, images, maintenance jobs | Docker container, internal network | No |
| `migrate`: one-shot schema migration job | Docker container, run on each release | No |
| `valkey`: job queue and rate limits (Redis-compatible) | Docker container, password protected | No |
| `postgres`: PostgreSQL 18 | Docker container, volume on local disk | No |
| Object storage (receipts, reports, photos, avatars) | External S3-compatible bucket (recommended) or a container | Bucket only, through signed URLs |
| Email | External SMTP provider | n/a |
| Backups | Encrypted, copied off the VPS every night | n/a |

The browser only ever talks to Caddy, which forwards to the portal, plus signed URLs on the storage bucket. The portal forwards API calls server-side. PostgreSQL and Valkey are never published on any host port.

## 2. Owner decisions to collect first

Ask the owner for each item. Record the answers in `app_context.md` without any secrets.

| # | Decision | Recommendation |
|---|---|---|
| D1 | Hostinger VPS plan | For 700–1,000 staff: at least **KVM 4** (4 vCPU, 16 GB RAM). Choose **KVM 8** (8 vCPU, 32 GB RAM) if many staff will work in the portal at the same moment (month end, campaigns). KVM 2 suits only a pilot of up to about 100 staff. Basis: the load test (document 6, sections 7–8): the portal renders every page on the server and is the part that needs CPU; two portal replicas, the API, the worker (headless Chromium for PDFs), PostgreSQL, Valkey and Caddy share the cores. |
| D2 | Portal domain | A sub-domain such as `erp.<club-domain>`. DNS must be editable (Hostinger DNS or the current registrar). |
| D3 | Object storage | **Cloudflare R2** or **Backblaze B2** (S3 API, durable, off the VPS). Self-hosting on the VPS is possible (section 8B) but then the VPS disk holds every receipt PDF. |
| D4 | Email (SMTP) provider and sender address | A transactional provider (Brevo, Resend, Amazon SES, or Hostinger mail SMTP for low volume). Sender address on the club's domain, with SPF, DKIM and DMARC. |
| D5 | Backup destination | A **separate** bucket (or account) from D3, with its own write-only key. Hostinger snapshots are an extra layer, not the backup. |
| D6 | First super admin | The email address of the person who will be super admin. They will set their password and authenticator themselves. |
| D7 | Where the code comes from | A private Git repository (GitHub recommended: CI in `.github/workflows/ci.yml` already builds, scans and signs images to GHCR). Until it exists, build on the VPS from a release archive. |
| D8 | Map tiles | A tile provider the club has an agreement with (`MAP_TILE_URL`). The default public OpenStreetMap server is not for production use. |
| D9 | Organisation details on receipts | `ORG_NAME`, `ORG_ADDRESS`, `ORG_CONTACT`, and the logo file (PNG or SVG). |
| D10 | The office's public IP address(es) | If staff work from an office with a fixed address, put it in `SECURITY_ALLOWLIST` (section 6.3). Hundreds of staff behind one address would otherwise share the per-address sign-in limit (50 tries per 15 minutes) and could lock each other out. Per-account limits still apply to everyone. |

## 3. Code tasks to finish before the first deployment

These are known gaps between the repository and a single-VPS production install. Implement each one in the repository first, with tests where they apply. Keep `npm run typecheck && npm run lint && npm test` green, and run `npm run test:e2e`.

### G1. A production way to create the first super admin

`npm run db:seed` exists only as a TypeScript script. No image contains it.

- Add `seed: "scripts/seed.ts"` to the entry points in `backend/build.mjs`, so `dist/seed.js` ships in the `api` image.
- It will be run as `docker compose … run --rm api dist/seed.js` with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` supplied **only for that one command** (`-e` flags). They must never go into the env file.
- The seed creates the account with the `super_admin` role. The database allows this only while no active super admin exists.
- **Done when:** a fresh database plus the built image produces a super admin, and running it again does nothing.

### G2. A compose override for one VPS: `deploy/docker-compose.vps.yml`

Do not edit the reference file. Add an override that is used together with it (`-f docker-compose.prod.yml -f deploy/docker-compose.vps.yml`) and:

- **Replicas** (from the load test, document 6):
  - `portal`: keep the reference file's **2 replicas**. Each portal process renders pages on one main thread, so a second one doubles page capacity and keeps the portal up while the other restarts. The reference file already gives each replica its own loopback port (`127.0.0.1:3000-3001:3000`), the memory settings below, and the image sets `KEEP_ALIVE_TIMEOUT=65000`. Do not override any of these.
  - `api`: `deploy.replicas: 1` on KVM 4 (it used half a core with 1,000 users), 2 on KVM 8.
  - `worker`: `deploy.replicas: 1`.
- **Portal memory:** keep `NODE_OPTIONS=--max-old-space-size=512` and the `768m` memory limit from the reference file. Measured use is about 240 MB, at most about 610 MB under overload. If a replica ever exceeds it, Docker restarts that one replica and Caddy sends visitors to the other.
- **PostgreSQL:** add a `postgres` service (`postgres:18`, pinned by digest) on the default internal network.
  - Data volume `pgdata`, no `ports:`, `shm_size: 256m`, a healthcheck (`pg_isready`).
  - `POSTGRES_PASSWORD` for the `postgres` superuser comes from the env file.
  - `api` and `worker` must depend on it being healthy.
  - Settings for KVM 4 (16 GB), as `command: ["postgres", "-c", "…", …]`: `shared_buffers=2GB`, `effective_cache_size=8GB`, `work_mem=16MB`, `maintenance_work_mem=512MB`, `random_page_cost=1.1` (NVMe), and `shared_preload_libraries=pg_stat_statements`, so the slowest queries can be seen in production. On KVM 8, double the first two. Then, once, as `postgres`: `CREATE EXTENSION IF NOT EXISTS pg_stat_statements;`.
  - Connections: each API process and each worker uses a pool of at most 10, plus one listener connection per API process. The default `max_connections=100` leaves ample room.
- **PgBouncer:** optional at this size. The API already works through PgBouncer in transaction mode (every write sets its audit context transaction-locally). Start without it: point `DATABASE_URL` straight at `postgres:5432` and keep the API pool small.
- **Valkey:** the reference file already requires a password (task G3, done); just set `VALKEY_PASSWORD` in the env file.
- **Logo:** mount the logo read-only (for example `/srv/hope-erp/config/logo.png:/config/logo.png:ro`) and set `ORG_LOGO_FILE=/config/logo.png`.
- **Logs:** add `logging: { driver: local, options: { max-size: 20m, max-file: "5" } }` to every service, so logs cannot fill the disk.
- **Hardening:** keep every hardening option from the reference file (`read_only`, `cap_drop: [ALL]`, `no-new-privileges`, non-root users).

**Done when:** `docker compose -f docker-compose.prod.yml -f deploy/docker-compose.vps.yml config` validates, and `docker compose … up -d` brings every service to healthy on a test machine.

### G3. Valkey with a password — done in the reference file

Already implemented in `docker-compose.prod.yml` (security audit L3); nothing to build. For reference:

- `VALKEY_PASSWORD` (from the env file, **letters and digits only**, because it is placed inside a URL) is written by the container command to a config file on its in-memory `/tmp`, and Valkey starts from that file. It never appears on a command line, so it is not visible in `ps`. Do not change this to `--requirepass <password>`.
- `VALKEY_URL=redis://:<password>@valkey:6379` is built from it for `api` and `worker`. The rate limiter (ioredis) and the queue (BullMQ) both read the password from the URL (verified: the URL's host, port and password take precedence over BullMQ's defaults).
- A healthcheck authenticates with `REDISCLI_AUTH` (again not on a command line).
- Verified on a test machine with the reference file's hardening (read-only root, no capabilities): the service starts, reports healthy and refuses unauthenticated commands (`NOAUTH`). Check it again on the VPS (section 12), and confirm with a real job that the worker processes it.

### G4. Backup and restore scripts for Linux

`db/restore-test.ps1` is the PowerShell reference for the restore drill. Add `deploy/backup.sh` and `deploy/restore-test.sh` (bash), as described in section 11.

### G5. Clean up abandoned spreadsheet imports

Uploads that are never committed keep their raw rows (names, emails, phones) in the `staging` schema. Add a maintenance job, next to `sweep-impersonations`, that deletes import batches older than 7 days that are not committed. Record each deletion in the audit log. This is listed as an open gap in `app_context.md`.

### G6. Map tiles

Set `MAP_TILE_URL` (owner decision D8). Check that the portal's Content Security Policy allows the tile origin. `front-end/src/lib/map-config.ts` and `csp.ts` already handle this when the variable is set.

### G7. A web application firewall in front of the portal

The API already blocks attack payloads, credential attacks and floods (README → Security
monitoring). A WAF adds a generic outer layer against scanners and exploit kits:

- Build Caddy with the **Coraza** module and the **OWASP Core Rule Set** (`xcaddy build --with github.com/corazawaf/coraza-caddy/v2`).
- Run it in detection-only mode for a week. Tune the false positives (donor names, CSV imports), then switch it to blocking.
- Keep Caddy the only proxy hop (section 5), so the API still sees real client addresses.

### G8. Load-test scripts that run on Linux

`scripts/load-test.ps1` and `scripts/load-test-portal.ps1` (`npm run load:api`, `npm run load:portal`) were written and run on Windows only. To use them for the capacity check in section 12 on the VPS (PowerShell 7 on Ubuntu), make them cross-platform:
- Start `npm` and `npx` (not `npm.cmd` / `npx.cmd`) when `$IsWindows` is false.
- Stop process trees with `kill` on the process group (or `pkill -P`), not `taskkill /T`.
- Find listeners on ports 8190 and 3190 with `ss -tlnp`, not `Get-NetTCPConnection`.
- k6 reaches the host as `host.docker.internal`; on Linux add `--add-host=host.docker.internal:host-gateway` to the `docker run` of k6.

**Done when:** `$env:LOAD_USERS=50; npm run load:portal` passes on Ubuntu and leaves nothing running on 8190 or 3190.

## 4. Prepare and harden the server

Run these as `root` only until the `deploy` user works, then use `deploy` with `sudo`.

### 4.1 In Hostinger hPanel

1. Create the VPS with the **Ubuntu 24.04 LTS** template, the plan from D1, and the data centre closest to the users.
2. Add the owner's **SSH public key** in hPanel (VPS → Settings → SSH keys). Do not use password login.
3. Open hPanel's **VPS firewall** and create a rule set that allows only TCP 22, 80 and 443 in. This is in addition to `ufw` below. Restrict port 22 to the owner's fixed IP addresses if they have any.
4. Turn on Hostinger's automatic backups or snapshots if the plan includes them. They are an extra safety net, not the backup.
5. Set the reverse DNS (PTR) of the VPS IP to the portal host name, if hPanel offers it.

### 4.2 Operating system

```bash
apt update && apt full-upgrade -y
apt install -y ufw fail2ban unattended-upgrades apt-listchanges ca-certificates curl gnupg jq age rclone
timedatectl set-timezone Asia/Karachi          # owner's time zone; logs are UTC anyway
timedatectl set-ntp true                       # correct time matters: sign-in tokens and TOTP depend on it
dpkg-reconfigure -plow unattended-upgrades     # security updates install automatically

# A swap file avoids out-of-memory kills while Chromium renders PDFs
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

### 4.3 An unprivileged deploy user and SSH lock-down

```bash
adduser --disabled-password --gecos "" deploy
usermod -aG sudo deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
cp /root/.ssh/authorized_keys /home/deploy/.ssh/ && chown deploy:deploy /home/deploy/.ssh/authorized_keys
```

Create `/etc/ssh/sshd_config.d/10-hardening.conf`:

```text
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AllowUsers deploy
MaxAuthTries 3
X11Forwarding no
```

Run `sshd -t && systemctl reload ssh`. **Keep the current session open** and check that `ssh deploy@<ip>` works in a second terminal before you close it.

### 4.4 Firewall and intrusion protection

```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable
systemctl enable --now fail2ban    # the default sshd jail is enough
```

> **Important:** Docker writes its own iptables rules and **bypasses ufw for published ports**. That is why no container may publish a port on `0.0.0.0`. The only published ports are the two portal replicas' `127.0.0.1:3000` and `127.0.0.1:3001`. Check with `ss -tlnp` (section 12).

### 4.5 Docker Engine

Install Docker from Docker's official apt repository (docs.docker.com/engine/install/ubuntu), with the `docker-compose-plugin`. Do not use the Ubuntu `docker.io` package or snap.

Create `/etc/docker/daemon.json`:

```json
{
  "log-driver": "local",
  "log-opts": { "max-size": "20m", "max-file": "5" },
  "live-restore": true,
  "no-new-privileges": true,
  "userland-proxy": false
}
```

Then run `systemctl restart docker`. Do **not** add `deploy` to the `docker` group (that equals root). Run Docker commands with `sudo`.

**Done when:**
- `ssh root@<ip>` is refused, and `ssh deploy@<ip>` works with the key.
- `ufw status` shows only 22, 80 and 443.
- `docker run --rm hello-world` works.
- `timedatectl` shows NTP synchronised.

## 5. Domain, TLS and the reverse proxy

1. In the DNS zone of the domain (D2), add an `A` record for the portal host pointing to the VPS IPv4 address. Add `AAAA` for IPv6 only if the VPS has IPv6 and `ufw` covers it.
2. Install Caddy from its official apt repository (caddyserver.com/docs/install). Caddy obtains and renews Let's Encrypt certificates by itself.
3. Write `/etc/caddy/Caddyfile`:

```text
{
	email ops@<club-domain>          # certificate expiry notices
}

erp.<club-domain> {
	# Live notifications are a Server-Sent Events stream: never compress (that would buffer it).
	@compressible not path /bff/notifications/stream
	encode @compressible zstd gzip

	# The portal already sends CSP, HSTS, X-Frame-Options, nosniff, Referrer- and Permissions-Policy.
	# Add HSTS only where a response has none (the "?" means "set if missing"), and hide the server.
	header ?Strict-Transport-Security "max-age=63072000; includeSubDomains"
	header -Server

	# The largest legitimate request is a 5 MB spreadsheet import.
	request_body {
		max_size 6MB
	}

	# Two portal replicas (G2). New requests go to the less busy one; if one is restarting,
	# Caddy marks it down for 30 s and retries the request on the other for up to 5 s.
	reverse_proxy 127.0.0.1:3000 127.0.0.1:3001 {
		lb_policy least_conn
		lb_try_duration 5s
		fail_duration 30s
	}
}
```

4. Run `systemctl reload caddy`.

> **Keep-alive:** the portal keeps idle connections from Caddy open for 65 s (`KEEP_ALIVE_TIMEOUT` in the portal image), longer than Caddy does. Do not lower it. With Node's default of 5 s, Caddy could reuse a connection the portal had just closed, and the visitor would get an occasional 502.

> **Live notifications:** the bell keeps one long-lived request open per browser tab (`/bff/notifications/stream`, at most 10 minutes, with a heartbeat every 25 s). Caddy passes such streams through as they arrive; keep that path out of `encode` as above. If another proxy or a WAF (G7) is ever put in front, it must not buffer or compress `text/event-stream` responses, and its idle timeout must be longer than 25 s. If the stream is blocked, the bell still works but only refreshes every 60 s.

> **Client IPs:** the API trusts exactly one proxy hop (`trust proxy 1`). The portal forwards `X-Forwarded-For` to it, and Caddy supplies the real client address. If a CDN or Cloudflare proxy is ever put in front, the API would see the CDN's address. Rate limits and audit IPs would then be wrong until the trust settings are changed. Do not add such a layer without changing them.

**Done when:**
- `curl -I https://erp.<club-domain>/login` returns 200 (once the app runs) over TLS 1.2 or 1.3.
- `http://` redirects to `https://`.
- SSL Labs grades the host **A or better**.

## 6. Code, secrets and configuration

### 6.1 Layout on the server

| Path | Contents | Permissions |
|---|---|---|
| `/srv/hope-erp/app` | The repository, checked out at a release tag or commit | `deploy:deploy`, read-only deploy key |
| `/srv/hope-erp/config/hope-erp.env` | All production settings and secrets | `root:root`, **mode 600** |
| `/srv/hope-erp/config/logo.png` | Logo printed on receipts | `root:root`, 644 |
| `/srv/hope-erp/backups/` | Local staging for encrypted backups | `root:root`, 700 |

Clone with a **read-only deploy key** that belongs to this repository only. Never store a personal access token on the server.

### 6.2 Generate the secrets on the server

```bash
openssl rand -hex 32                      # COOKIE_SECRET
openssl rand -hex 32                      # PASSWORD_PEPPER
openssl rand -base64 32                   # FIELD_ENCRYPTION_KEY (exactly 32 bytes, base64)
openssl rand -base64 36 | tr -d '/+='     # each database password, VALKEY_PASSWORD, POSTGRES_PASSWORD
openssl genpkey -algorithm ed25519 -out jwt.pem && openssl pkey -in jwt.pem -pubout -out jwt.pub.pem
awk 'NF {printf "%s\\n", $0}' jwt.pem       # one-line form for JWT_PRIVATE_KEY (newlines as \n)
awk 'NF {printf "%s\\n", $0}' jwt.pub.pem   # one-line form for JWT_PUBLIC_KEY
shred -u jwt.pem jwt.pub.pem              # after copying both into the env file
```

> **Save these in the owner's password manager now:** `FIELD_ENCRYPTION_KEY`, `PASSWORD_PEPPER` and the database passwords. Without `FIELD_ENCRYPTION_KEY`, encrypted donor emails and phones, beneficiary contacts and authenticator secrets **can never be read again**, and a backup is useless. Without `PASSWORD_PEPPER`, every password must be reset. Keep the copy outside the VPS.

### 6.3 The environment file

`/srv/hope-erp/config/hope-erp.env`, passed to compose with `--env-file`. Every name is required unless marked optional. Production refuses to start with a missing or invalid value and lists every problem.

| Variable | Value |
|---|---|
| `TAG` | Git commit SHA of the release (images are tagged with it) |
| `REGISTRY` | `hope-erp` when building on the VPS, or `ghcr.io/<owner>/hope-erp` |
| `PORTAL_ORIGIN` | `https://erp.<club-domain>` (no trailing slash) |
| `DATABASE_URL` | `postgres://hope_app:<pw>@postgres:5432/hope_erp` |
| `MIGRATION_DATABASE_URL` | `postgres://hope_migrator:<pw>@postgres:5432/hope_erp` (always direct) |
| `DATABASE_LISTEN_URL` | Optional. Only if `DATABASE_URL` goes through PgBouncer in transaction mode: the same `hope_app` user, but **direct** to `postgres:5432`. The API holds one LISTEN connection on it for live notifications (LISTEN does not work through a transaction pooler). Defaults to `DATABASE_URL` |
| `POSTGRES_PASSWORD` | Password of the `postgres` superuser in the container (used only for bootstrap and backups) |
| `VALKEY_PASSWORD` | Random, **letters and digits only** (6.2 already strips `/+=`). The reference compose file passes it to Valkey and builds `VALKEY_URL` from it (G3) |
| `COOKIE_SECRET`, `PASSWORD_PEPPER`, `FIELD_ENCRYPTION_KEY` | From 6.2 |
| `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY` | One-line PEM from 6.2 |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION` | From section 8. For R2, `S3_REGION=auto` |
| `S3_SSE` | Optional, **empty by default**: `AES256` (or `aws:kms`) only where the provider supports the encryption header, for example AWS S3. Leave it unset for R2/B2, which encrypt at rest by default. It applies to the files the API writes; browser uploads (avatars, project photos) never carry it, so they work either way. Verify with an avatar upload (section 12) |
| `STORAGE_PUBLIC_HOST` | Origin of the bucket's S3 endpoint as the browser sees it (CSP `img-src` / `connect-src`) |
| `SMTP_URL`, `MAIL_FROM` | `smtps://<user>:<pw>@<host>:465` and `HOPE Club <no-reply@<club-domain>>` |
| `ORG_NAME`, `ORG_ADDRESS`, `ORG_CONTACT`, `ORG_LOGO_FILE` | From D9; logo path inside the container (G2) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional, both or neither: "Continue with Google" on the donor sign-in page. In Google Cloud Console create an OAuth client of type *Web application* whose only authorised redirect URI is `https://<portal-domain>/bff/donor-portal/auth/google/callback`. The secret is a secret: keep it in the environment file only. Leave both empty to offer email and password only |
| `MAP_TILE_URL` | From D8 |
| `HIBP_CHECK` | `true`: new passwords are checked against Have I Been Pwned (outbound HTTPS needed) |
| `SECURITY_ALLOWLIST` | The office's fixed IP address(es) or network(s) from D10. They are never blocked automatically and are exempt from the per-address limits (per-account limits still apply). **Required in practice when many staff share an office address.** Leave empty only when staff have no fixed address |

Never put `SEED_ADMIN_PASSWORD` in this file (task G1). Never commit this file, copy it into the repository, or paste it into chat or a ticket.

## 7. PostgreSQL: roles, schema and the first super admin

1. Start only the database: `sudo docker compose -f docker-compose.prod.yml -f deploy/docker-compose.vps.yml --env-file /srv/hope-erp/config/hope-erp.env up -d postgres`.
2. Create the roles and the database **with real passwords**. `hope-erp/db/bootstrap/roles.sql` creates the login roles **without any password** (security audit L1), so nobody can sign in as them until you set one. Follow `db/setup-local.sql`, but never its development-only passwords:
   - Run `hope-erp/db/bootstrap/roles.sql`.
   - Set the real passwords through psql variables, so they are never written into a file or shell history:
     `read -rs APP_PW; read -rs MIG_PW` then `… psql -U postgres -v app_pw="$APP_PW" -v mig_pw="$MIG_PW"` with
     `ALTER ROLE hope_app PASSWORD :'app_pw';` and `ALTER ROLE hope_migrator PASSWORD :'mig_pw';` on standard input; `unset APP_PW MIG_PW` afterwards.
   - Create `hope_erp` owned by `hope_migrator`, and `REVOKE CONNECT ON DATABASE hope_erp FROM PUBLIC`.
   - Record `bootstrap/roles.sql` in `public.schema_migrations`, exactly as `setup-local.sql` does.
   - Run all of this with `docker compose … exec -T postgres psql -U postgres` and the SQL on standard input, so no password lands in shell history.
   - **Check:** `SELECT rolname FROM pg_authid WHERE rolname IN ('hope_app','hope_migrator') AND rolpassword IS NULL;` returns no rows.
3. Apply the schema: `sudo docker compose … run --rm migrate`. Read its output. It must end with `Done: N applied`. On a fresh database, migrations `0013`–`0016` (donor contact encryption) apply in one go; `db:encrypt-donor-contacts` is only for upgrading old data.
4. Create the first super admin (task G1). Use D6's email and a strong one-time password given to the owner by phone or a password manager:

```bash
read -rs SEED_PW
sudo docker compose -f docker-compose.prod.yml -f deploy/docker-compose.vps.yml \
  --env-file /srv/hope-erp/config/hope-erp.env run --rm \
  -e SEED_ADMIN_EMAIL='<d6-email>' -e SEED_ADMIN_PASSWORD="$SEED_PW" api dist/seed.js
unset SEED_PW
```

5. The super admin signs in, enrols an authenticator, stores the ten recovery codes and changes the password (account menu → Change password).

**Done when, checked as `postgres` in `psql`:**
- `SELECT role FROM app.users` returns one `super_admin`.
- `\dp app.audit_log` shows that `hope_app` has no UPDATE or DELETE.
- `SELECT count(*) FROM public.schema_migrations` equals the number of migration files + 1.
- Port 5432 is not listening on the host (`ss -tlnp`).

## 8. Object storage

### 8A. External bucket (recommended: R2 or B2)

1. Create a **private** bucket, for example `hope-erp-prod`. Never make it public; the API hands out short-lived signed URLs.
2. Create an access key **scoped to that bucket only**, with read, write, delete and **list** (list is needed by the clean-up of abandoned uploads in step 6). Put it in `S3_ACCESS_KEY` / `S3_SECRET_KEY`.
3. Add a **CORS rule**. In production the API does *not* create one for you. It is needed for photo and avatar uploads and for showing images:

```json
[{
  "AllowedOrigins": ["https://erp.<club-domain>"],
  "AllowedMethods": ["PUT", "GET"],
  "AllowedHeaders": ["content-type"],
  "MaxAgeSeconds": 600
}]
```

4. Turn on bucket **versioning**, or the provider's equivalent object retention. Receipt PDFs cannot be regenerated; a lost file means voiding and re-issuing the receipt.
5. Set `STORAGE_PUBLIC_HOST` to the endpoint origin the signed URLs use, for example `https://<account>.r2.cloudflarestorage.com`.
6. Add a **lifecycle rule** that expires objects under the prefix `quarantine/` **1 day** after creation. If versioning is on (step 4), the same rule must also delete their **non-current versions** after 1 day; otherwise deleted uploads keep taking space as old versions. On Backblaze B2 this is a lifecycle rule with file name prefix `quarantine/` (hide after 1 day, delete 1 day after hiding).
   - Why: browser uploads (avatars, project photos) land in `quarantine/` and are moved out when the user saves. A picture chosen but never saved stays there. The API also deletes such uploads itself every 6 hours (only under `quarantine/`, only older than 24 hours, at most 500 per run); the bucket rule is the second layer and works even while the API is down.
   - Never apply this rule to the whole bucket: receipts, reports, photos and avatars live outside `quarantine/` and must be kept.

### 8B. Self-hosted bucket (only if the owner chooses it)

- Run an S3-compatible server in a container, for example Versity Gateway (as in local `docker-compose.yml`) or Garage. Store its data on its own volume.
- Serve it through Caddy on its own host name (for example `files.<club-domain>`), never directly on a port.
- Configure the same CORS rule.
- If the server has no lifecycle rules, the API's own clean-up of `quarantine/` (step 6 above) is enough on its own.
- Section 11's backup must then also copy that volume off the VPS.

**Done when:** the API logs storage `ready` at start-up. A project photo and a user avatar upload from the browser and display correctly. A receipt PDF downloads. With 8A, the bucket shows the `quarantine/` lifecycle rule (and only for that prefix).

**Donor portal.** The same bucket also holds what staff share with donors, under `donations/<donation-id>/media/` (videos up to 100 MB each, so plan storage and egress for it). The bucket's CORS rule must allow `PUT` and `GET` from the portal origin, as for project photos: videos are uploaded and played straight from storage. `docker-compose.prod.yml` already passes `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` through (empty means off). Donors can only register by email once live email works (section 9); Google sign-in does not depend on it.

## 9. Email

1. Create SMTP credentials with the provider (D4). Use port **465** (`smtps://`) or 587. Outbound port 25 is often blocked on VPS networks and must not be relied on.
2. Publish **SPF**, **DKIM** (the provider's keys) and **DMARC** (`v=DMARC1; p=quarantine; rua=mailto:<owner address>`) for the sender domain.
3. Test: issue a receipt with "email to donor" to an address the owner controls. Check that it arrives in the inbox, not spam, and that the headers show SPF/DKIM `pass`.
4. Email features still planned before go-live (branded templates, delivery status and bounces, "password changed" notices, emailed reset links and invitations) are milestone **M9** in `hope-erp/docs/04-build-plan.md`. Check with the owner which are done before deploying.
5. **Never deploy Mailpit** (the local mail catcher) to production. It delivers nothing, and its web page shows every message, including reset links, to anyone who can reach it.

## 10. Build, start and verify

### 10.1 Images

- **With CI (preferred, D7):** push to `main`. `.github/workflows/ci.yml` tests, builds, scans (Trivy) and signs (cosign) the images to GHCR. On the VPS, log in to GHCR with a **read-only** package token, set `REGISTRY=ghcr.io/<owner>/hope-erp` and `TAG=<sha>`, and `docker compose … pull`. Verify signatures with `cosign verify` before starting.
- **Without CI:** on the VPS, at the release commit:

```bash
cd /srv/hope-erp/app && git fetch --tags && git checkout <release-tag>
export TAG=$(git rev-parse --short HEAD)
sudo docker build -f backend/Dockerfile --target api     -t hope-erp/api:$TAG     .
sudo docker build -f backend/Dockerfile --target worker  -t hope-erp/worker:$TAG  .
sudo docker build -f backend/Dockerfile --target migrate -t hope-erp/migrate:$TAG .
sudo docker build -f front-end/Dockerfile                -t hope-erp/portal:$TAG  .
```

Set the same `TAG` in the env file.

### 10.2 Start

```bash
C="sudo docker compose -f docker-compose.prod.yml -f deploy/docker-compose.vps.yml --env-file /srv/hope-erp/config/hope-erp.env"
$C run --rm migrate          # every release: migrations first, as their own step
$C up -d
$C ps                         # api, both portal replicas, postgres, valkey: "healthy"; worker: "running"
$C logs --since 5m api worker | grep -E '"level":(50|60)'   # must print nothing
```

## 11. Backups and the restore drill

The runbook's policy (§6) targets at most 5 minutes of data loss. With one VPS, put in place **at least** the nightly encrypted dump below. Then add continuous WAL archiving (pgBackRest or WAL-G to the backup bucket) to reach the 5-minute target, and tell the owner which one is in place.

`deploy/backup.sh` (task G4), run by a root cron job at 02:30:

1. `docker compose … exec -T postgres pg_dump -U postgres -Fc hope_erp > /srv/hope-erp/backups/hope_erp-<date>.dump`
2. Encrypt it with **age** to a public key whose private key is held only by the owner, off the server: `age -r <owner-public-key> -o <file>.age <file>`. Then `shred -u` the plain dump.
3. Upload with **rclone** to the D5 bucket, using a key that can write but not delete. Turn on object lock or versioning there if the provider supports it.
4. Retention: daily for 35 days and monthly for 12 months (rclone filters, or bucket lifecycle rules).
5. With storage option 8B, also archive the storage volume the same way.
6. On failure, send a message to the owner (healthchecks.io ping, or email through the SMTP provider).

**Restore drill**: monthly, and after any change to backups. `deploy/restore-test.sh` (task G4), the bash version of `db/restore-test.ps1`:

1. Download the latest backup and decrypt it.
2. Restore it into a throwaway `postgres:18` container.
3. Compare row counts table by table.
4. Run the three integrity queries in runbook §6 (paid amounts, allocations, receipt numbering). All must pass.
5. Record the date, duration and result in the runbook's drill table.

## 12. Acceptance checks (all must pass before handing over)

**Functional**, in a browser at `https://erp.<club-domain>`:
- The super admin signs in with an authenticator code.
- They create a finance user and a viewer user, each with a profile picture under 5 MB. Both sign in and are guided through the authenticator set-up (two-step verification is required for every role).
- As finance: a donor (with email and phone), a donation with a partial payment, then the full payment.
- Issue a receipt. Its PDF downloads and the email arrives (sections 8 and 9).
- A project with a photo; an allocation; an export to CSV and XLSX.
- The dashboard shows the figures (maintenance job running).
- Audit log shows the changes, the `VIEW` entries and the export.
- Impersonation: the super admin opens the finance user's portal (write mode), ends it from the banner, and the audit log shows start and end. A regular admin can open only a read-only view of the viewer.
- Notifications: with the super admin's portal open in one browser, the finance user adds a donor in another. Within a few seconds, and without reloading, the super admin's bell shows "New donor" with the finance user's name. The finance user has no bell.

**Security**, from a machine outside the VPS unless stated otherwise:
- `nmap -Pn -p- <ip>` shows only 22, 80 and 443 open.
- On the VPS, `ss -tlnp` shows nothing listening on public addresses except sshd and Caddy. The portal replicas are on `127.0.0.1:3000` and `127.0.0.1:3001`; PostgreSQL and Valkey are not on the host at all.
- Valkey requires its password: `sudo docker compose … exec valkey valkey-cli ping` answers `NOAUTH Authentication required`, and `docker compose … ps` shows `valkey` as healthy.
- Neither database login role has the development password: signing in as `hope_app` with `hope_app_dev` fails.
- `curl -sI https://erp.<club-domain>/login` shows `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`.
- Sign-in cookies are named `__Host-…` and are `Secure; HttpOnly; SameSite`.
- SSL Labs grade A or better.
- Five wrong passwords lock the account, and repeated sign-ins are rate-limited.
- Sign-in with `' OR 1=1 --` as the email, from a test address that is not allowlisted: the address is blocked at once, **Admin → Anomalies** shows an injection attempt, and the super admin's bell shows "Security anomaly". Then unblock it there.
- `sudo docker inspect` shows a non-root `User` for portal, api, worker and migrate, and `ReadonlyRootfs: true`.
- `stat /srv/hope-erp/config/hope-erp.env` shows mode 600, owner root.
- No secret appears in `git log -p`, in container environment dumps shared anywhere, or in logs (`grep -i` for the cookie name, `password`, `secret` in `docker compose logs`).
- A restore drill (section 11) has passed at least once.

**Capacity**, before real data is entered:
- Stop one portal replica (`sudo docker stop <portal-container>`). The portal keeps working in the browser (at most one retried request), and the replica comes back with `up -d`.
- Run the portal load test on hardware of the chosen plan (this VPS before go-live, or a second VPS of the same plan): after task G8, install PowerShell 7 and Node.js 24, check out the release, then `npm ci` and `$env:LOAD_USERS=200; npm run load:portal` (document 6, section 10). It uses a throwaway database and ports 8190/3190, and touches nothing else. **Pass:** 0 failed pages, 95 % of pages under 500 ms. Record the numbers in `app_context.md`. If it fails, move up a plan (D1) before go-live. Remove PowerShell and the checkout afterwards if they were installed only for this.
- `sudo docker stats --no-stream` during normal use: each portal replica well under its 768 MB limit.

## 13. Releases and day-to-day operation

- **Release:**
  1. Build or pull the images for the new `TAG` and update `TAG` in the env file.
  2. Run `migrate`, then `up -d`.
  3. Run the checks in 10.2.
  4. Write a short note in `app_context.md`.
- **Rollback:** set the previous `TAG` and `up -d`. Migrations are additive; never roll back a schema. Fix forward with a new migration (runbook §4).
- **Secrets:** rotate every 90 days, or at once after a suspected leak, following runbook §5. Never rotate `FIELD_ENCRYPTION_KEY` without a re-encryption migration written for the purpose.
- **Updates:**
  - The OS updates itself (unattended-upgrades). Reboot in a quiet hour when `/var/run/reboot-required` exists.
  - Monthly: rebuild images on fresh base images (CI does this when a commit lands), and update the pinned `postgres` and `valkey` digests after reading their release notes.
- **Monitoring:**
  - An external uptime check on `https://erp.<club-domain>/login` every 5 minutes.
  - Disk usage alert at 80 %.
  - Weekly: read the `job-dead-letter` and `AUTH_REFRESH_REUSE` entries described in runbook §7.
  - Weekly: the portal replicas' restart count (`sudo docker inspect --format '{{.Name}} {{.RestartCount}}' $(sudo docker ps -q --filter name=portal)`). A rising count means a replica keeps reaching its memory limit: report it as a bug, with the dates.
  - Monthly, and when a screen feels slow: the slowest queries, as `postgres`: `SELECT calls, round(mean_exec_time::numeric, 1) AS ms, left(query, 80) FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 10;`. A list query above 50 ms on average needs an index (see document 6, section 4.1).
- **Certificates:** Caddy renews them. Check `journalctl -u caddy` if the expiry email arrives.

## 14. Never do these

- Publish PostgreSQL, Valkey, the API or the portal on `0.0.0.0`, or open their ports in `ufw` or the hPanel firewall.
- Commit, print, email or paste any value from `hope-erp.env`, a JWT key, or `SEED_ADMIN_PASSWORD`.
- Change `FIELD_ENCRYPTION_KEY` or `PASSWORD_PEPPER` casually, or lose the owner's offline copy of them.
- Edit an applied migration, delete financial rows (donations, payments, allocations, receipts), or bypass the database triggers.
- Turn off two-step verification, `HIBP_CHECK`, CSRF protection, rate limits or the audit log to "make something work".
- Make the storage bucket public, or give the application's storage key access to other buckets.
- Grant the super admin role through SQL in production, except to replace a lost last super admin. That must be agreed with the owner and recorded in `app_context.md`.
- Use the root account, password SSH logins, or the `docker` group for day-to-day work.
- Deploy Mailpit or any other development-only service (section 9).
