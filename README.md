# HOPE Club ERP

Staff portal for **Donor → Donation → Payment → Receipt → Project Allocation → Project Completion → Completion Report**.

| Folder | What |
|---|---|
| `front-end/` | Next.js 16 staff portal (`@hope/portal`) — spec name `apps/portal` |
| `backend/` | Express 5 API (`@hope/api`) — spec name `apps/api` |
| `packages/shared/` | Zod schemas, API types and the RBAC matrix used by both (`@hope/shared`) |
| `hope-erp/` | Specification pack: `docs/`, `CLAUDE.md` rules, and `db/` (SQL migrations — **source of truth for the schema**) |
| `db/setup-local.sql` | One-time local database + roles setup (run as `postgres`) |

Progress is tracked in `hope-erp/docs/04-build-plan.md`.

## First-time setup (Windows, PostgreSQL 17 service)

```powershell
# 1. Create the database and roles — once, as the postgres superuser (asks for its password)
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -h localhost -U postgres -f "E:\Hope ERP\db\setup-local.sql"

# 2. Install, create tables, create the first admin
npm install
npm run db:migrate        # applies hope-erp/db/migrations/*.sql, tracked in public.schema_migrations
npm run db:seed           # admin from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env

# 3. Run
npm run dev               # API http://localhost:8180  ·  portal http://localhost:3200
```

`.env` (git-ignored) holds local secrets; `.env.example` documents every variable. JWT keys live in
`backend/secrets/` (`npm run keys:generate`).

The first sign-in as admin asks you to add a secret to an authenticator app (TOTP is mandatory for
every role) and shows ten one-time recovery codes.

## Roles, lookups and the super admin

Roles, their permissions, payment methods and every label list the portal shows (statuses, audit
log tables and actions, import states, donor timeline entries) are **data**: tables `app.roles`,
`app.role_permissions`, `app.permissions`, `app.payment_methods` and `app.status_labels`
(migrations `0007`, `0017`). The portal holds no copies of these lists; it reads them from
`GET /v1/lookups`, and ESLint refuses the old constant lists in `front-end/`. Permission codes stay
in code (`packages/shared`), because each one guards specific API routes; the API checks at start-up
that the database has them all. Changes to these tables reach every API instance within 5 seconds.

The `super_admin` role (`roles.is_super`) sits above administrators:

- **Invisible to everyone else.** Other users never see a super admin in Users, the role lists or
  the audit log (nor anything a super admin did). Every request about one answers 404.
- **Only a super admin can grant or remove the role.** It appears in the role list only for a super
  admin, and a database trigger enforces the same rule. Nobody can change their own role, so at least
  one super admin always remains. `npm run db:seed` creates the first account as super admin on a development
  machine. In production the first one comes from `dist/create-super-admin.js`: an email, with the password on
  standard input, refused once any super admin exists (deployment guide, step 7).
- `admin@hopeclub.local` holds the role locally. A database operator can also grant it as the
  migration owner: `UPDATE app.users SET role = 'super_admin' WHERE email = '…';`

### Adding staff: invitations (since 16 Dec 2026)

Nobody types another person's password.

- **Who can invite.** The super admin and Manager Operations, or any role with `users:manage`.
  Only a super admin can invite a super admin.
- **Inviting someone.** The administrator enters the person's name, email, role and an optional
  picture. The API creates the account **without a password** and emails a link to
  `/accept-invite?token=…`.
- **The link.** It works once and expires after **1 hour**. Sending it again cancels the earlier
  link, and so does deactivating the account.
- **Accepting.** The person chooses their password on that page and goes straight on to set up
  two-step verification. Until then the account can't sign in, and Users shows it as "Invited" or
  "Invitation expired".
- **Resetting a password.** "Send password reset email" in Users **emails a reset link** and signs the
  person out. The link is valid for `PASSWORD_RESET_TTL_MINUTES` (5 minutes). Before the person
  has accepted the invitation, the API refuses with `invitation-pending`: send the invitation
  again instead.
- "Forgot password?" on the sign-in page emails a link as before.

### Who sees which records (data scope)

Each role sees **all records**, records **shared within the role**, or only its **own records**
(`roles.data_scope`, migrations `0043` and `0066`). A super admin changes it in **Admin → Roles**.

| Role | Sees |
|---|---|
| Super admin (always), Manager Operations and Assistant Manager (since 23 Dec 2026), Finance | all records |
| Project manager (since 23 Dec 2026) | what any project manager added, also one who has left |
| Viewer | own records |

With shared records, "the user's own" below means their own and their colleagues'.

- A donation and everything on it (payments, receipts, allocations, photos and videos) belongs to
  whoever recorded it; a donor to whoever added it.
- With own records, lists, detail pages, exports, search, the dashboard's money figures, the audit
  log and the bell show only the user's own records; anyone else's answers "not found".
- Donor names and codes, projects (with their overall funding) and lookups stay shared, so anyone can
  record a donation for any donor. A donor's email and phone, Edit and Remove are only for whoever
  added the donor.
- Only a role that sees all records can open a view of another user's portal. A record created in a
  super admin's view belongs to the viewed user.
- A Viewer records nothing, so with own records a Viewer sees no donations at all. Switch the role to
  all records if Viewers should read everything.

The administrator role is labelled **Manager Operations** (its code stays `admin`).

### Assistant Manager (since 23 Dec 2026)

Manager Operations (or a super admin) can appoint any staff member below them as **Assistant Manager**, in Admin → Users.

- **An assistant can** do everything Manager Operations can: see all donors and donations, manage vendors, lookups and
  announcements, import spreadsheets and read the audit log.
- **An assistant can't** manage staff accounts, appoint assistants or open other people's portals.
- **It is an appointment, not a role.** The person keeps their own role and gets it back when the appointment is removed.
  Both changes sign them out, so they apply at once, and are in the audit log.
- **It ends by itself** when the account is deactivated or becomes Manager Operations.

### Project managers add and update, never remove (since 21 Dec 2026)

- **They can** add and update donors, donations, payments, projects and completion reports, and assign
  donations to projects.
- **They can also issue receipts** for the donations they see (theirs and other project managers'), and email,
  download or send them on WhatsApp.
- **They can't** remove a donor, beneficiary, photo or video, reverse a payment, void a receipt, or lower an
  allocation. Removing is its own permission (`records:remove`), and so is lowering an allocation
  (`allocations:reduce`). The super admin, Manager Operations and Finance have both.
- **Correcting a payment** (anyone with `payments:write`): the date, Paid Via and Transaction ID. The amount
  never changes: a wrong amount is reversed and recorded again. While the donation has an active receipt,
  the receipt is voided first.
- **Finance puts mistakes right:** it sees all records, so it can void a project manager's receipt or reverse
  their payment. Seeing all records also means Finance can edit or remove any donor and edit any donation.

## Data protection

- **Always fresh.** The portal never reuses earlier answers as current: every screen opening,
  every return to the tab and every reconnect asks the API, which reads the database.
- **Donor email and phone are encrypted at rest** (AES-256-GCM with `FIELD_ENCRYPTION_KEY`, like
  beneficiary contacts). The database holds only ciphertext and a keyed HMAC used for exact
  matches. Duplicate checks, import matching and searching by a *full* email or phone number still
  work, but searching by part of an address does not. The audit history keeps no readable copy.
  Upgrading an existing database is three steps: `npm run db:migrate` (stops at 0016 with a
  message), `npm run db:encrypt-donor-contacts`, then `npm run db:migrate` again. Keep
  `FIELD_ENCRYPTION_KEY` safe and backed up: without it the contacts cannot be read.
- **Reads are audited, as well as writes.** Opening a donor or donation, previewing or downloading a
  receipt or completion report, and seeing beneficiary contacts are recorded (`VIEW`, `DOWNLOAD`).
  Exports are recorded as `EXPORT_RUN`. Inside an impersonation view the administrator is recorded,
  with the viewed user in `on_behalf_of`.

## Security monitoring (Anomalies, super admins only)

The API watches the sign-in endpoints and every refused request. It records events in
`app.security_events` (failed sign-ins, lockouts, wrong two-step codes, rate-limit hits, refused
origins and CSRF tokens, stolen-session reuse, attack payloads) and never stores a password. Its
rules turn events into anomalies (`app.security_anomalies`):

| Anomaly | Rule (15-minute window) | Automatic block |
|---|---|---|
| Injection attempt | SQL/NoSQL/command/template/script injection or path traversal in the email, code, ticket or token field | at once, 1 h |
| Password spraying | one address failing on 5+ accounts (email addresses, Donor IDs or Vendor IDs) | 1 h |
| Brute force | 20+ failed sign-ins or codes from one address | 15 min |
| Request flooding | 100+ rate-limited requests from one address | 15 min |
| Account attacked from many IPs | one account failing from 5+ addresses | no (the account lockout applies) |
| Attack from one network | 10+ failing addresses in one /24 (IPv6 /64) | no (could be a shared office or mobile network) |
| Same client on many IPs | one header fingerprint failing from 10+ addresses | no |
| Stolen session | a revoked refresh token presented again | no (the session family is already revoked) |
| Cross-site requests | 10+ refused origins or CSRF tokens | no |

Automatic blocks double for each block of the same address in the last 30 days, up to 24 hours.
Addresses in `SECURITY_ALLOWLIST` are never blocked automatically (locally: your own machine).
**Admin → Anomalies** (permission `security:manage`, held by the super admin role only) lists
anomalies and their events, and blocks or unblocks addresses and networks by hand. These actions
are audited. Events are kept 90 days.

Performance: blocked addresses are checked in memory (about 0.2 µs per request, refreshed from the
database every 10 s), events are classified after the response is sent and written in batches once a
second, and repeats are merged into one row with a count.

## Impersonation

Open **Users → Actions → Impersonate**. A new tab opens the selected user's full portal (sidebar,
search, every screen that user's role allows) for up to 15 minutes. It uses the administrator's
verified session and works while the target is offline. End the view from the banner or the account
menu.

| Who | Can impersonate | Mode |
|---|---|---|
| Super admin | any active user, including administrators | read **and write** |
| Anyone else with `users:manage` (MFA verified) **whose role sees all records** | active users who neither manage users nor are super admins | read only |

Writes in a super admin's view run with the viewed user's permissions but are recorded under the
super admin: `audit_log.actor_id` is the super admin and `audit_log.on_behalf_of` the viewed user
(shown as "acting as …" in the audit log). The viewed user's own password, two-step setup and
sessions can never be changed from a view.

Every view ends with a time and a reason (`impersonations.ended_at`, `end_reason`), even when the tab
is simply closed. The open tab checks in every minute. A maintenance job (every minute) records:

| `end_reason` | When | `ended_at` |
|---|---|---|
| `ended` | End impersonation was clicked | that moment |
| `closed` | the tab stopped checking in for 3 minutes (closed, crashed, offline) | last check-in |
| `expired` | the 15 minutes ran out | `expires_at` |
| `revoked` | the administrator signed out or lost the rights, or the viewed account was deactivated or promoted | when noticed |

## Lookups and the donation form

**Admin → Lookups** (`/admin/lookups`, permission `settings:manage`) holds the lists behind the dropdowns:

| Tab | Used for |
|---|---|
| Projects | the approved project names (the Title when a project is created), each with its own project types |
| Paid Via | where money is received (HC UBL, JazzCash, Easypaisa…), with the account's bank details |
| Source | where a donation came from |

Entries are added, renamed, reordered and switched off, never deleted: records that use one keep it. Changes reach
every form at once. The lists start with the values found in the club's tracking sheet.

**A project type belongs to a project** (since 21 Dec 2026, migration `0055`). A new project takes one of its own types;
a project that has no types is saved without one. Two projects may each have a type with the same name. A type that isn't
linked to a project yet is not offered. The API enforces this whenever a project's title or type changes; project records
whose title isn't in the list keep accepting any type.

The **New donation** form follows that sheet column by column: Record No (given by the system, starting at 1;
the sheet's own numbers are not continued), Date, Amount, Project, Source, Via HopeClub number, Beneficiary name, Reference code,
Purpose, Notes, then Payment mode (Full payment / Installment / No payment yet) with Paid via, Transaction ID and
Date of payment. Outstanding amount is worked out, never typed. A donation can name a Project
and one of its types (since migration `0059`). Choosing a project record as well allocates the whole donation to it;
without one, the donation remembers the project and type and is attached later. The person signed in is recorded as the representative. Donors have a Gender field, and a phone number is required when staff add or edit a donor.

## Donation form for donors, and payment proofs

Since 22 Dec 2026 (migrations `0062`–`0064`; screens in FE-014, FE-015 and FE-016).

- **One link per staff member** (`/give/…`), to share on WhatsApp. It works any number of times until its owner switches it off or
  replaces it. It also stops when the owner's account is deactivated or may no longer record donors and donations.
- **The donor types a phone number first**, with or without a country code. A registered donor is greeted by a partly hidden name
  ("Welcome back, Ahmed K.") and goes straight to the donation. Anyone else gives their details first.
- **The payment proof is required on the form**: the donor's bank slip or screenshot, as an image or PDF up to 10 MB. It is not one
  of the club's numbered receipts.
- **The reference number on that slip is required too**, and identifies the payment. The same number with the same method or amount is
  refused, however it is typed, if it is already on a payment or on a form that is still waiting. It becomes the payment's Transaction ID.
- **A donor signed in to the donor portal can send a donation as well**, without phone number or details. It goes to the staff member
  who added the donor. If there is none, roles that see all records handle it, and it belongs to whoever accepts it.
- **Uploaded files are checked.** Images are drawn again as new pictures. PDFs with scripts or attachments are refused, and every PDF is
  scanned for viruses by ClamAV on our own server. While the scanner is down no PDF is accepted; images are. Protected (encrypted) PDFs
  can't be checked and are refused: the donor sends a screenshot instead.
- **Nothing is recorded until staff accept it.** The form waits in Donor submissions. Accepting records donor, donation and payment
  together, in the name of the link's owner. The phone number is checked again at that moment, so a donor is never added twice.
  Rejecting records nothing. A rejected form and its proof are deleted after 90 days.
- **Who sees submissions:** the link's owner, and roles that see all records. They get a "Donation form received" notification, so
  Finance and Project Manager now have a bell too. Accepting also needs `payments:write`.
- **Staff can attach a proof as well**, optionally: on a new donation or later, up to 10 per donation. Removing one needs
  `records:remove`. Donors don't see proofs in their portal.

## No duplicate records

Since 21 Dec 2026 (migration `0060`). **A form is saved once**, however often it is sent (double click, slow connection):
donations, payments, projects and vendors carry one `Idempotency-Key` per opened form. **The database refuses** a second donor or
vendor with the same phone number, a second active receipt for a donation, a second allocation of a donation to the same project,
and a Transaction ID already used with the same payment method. **The form asks first** (`warnIfDuplicate`, 409
`possible-duplicate`) when the donor already has a donation of the same amount and date, or the donation already has a payment of
the same amount and date and no Transaction ID was entered. Both can be genuine, so staff can save them anyway.

**Two people editing one record** (migration `0061`): donors, donations, payments, projects and vendors carry a `revision`. A form
sends the one it was opened with (`expectedRevision`). If someone changed the record since, the API answers 409 `record-changed`
and saves nothing. Payments and allocations don't raise it. Without `expectedRevision` the last save wins, as before.

## Project serials

Projects are numbered as in the club's Excel files (since 21 Dec 2026, migrations `0057` and `0058`): `FH01178-026` is series FH, 1 donor,
number 178, year 2026. H-Full and H-Half use `FH`, M-Full and M-Half `FM`, Solar `FS`. The donor count goes up when a new
donor's donation is allocated to the project; the number never changes. The counts continue from Excel (last used: FH 183,
FM 1060, FS 50), and an administrator can raise them. Other types keep `HP-YYYY-NNNN`. The full rules, and the
format that may replace this one later, are in `hope-erp/docs/project-serials.md`.

## Vendors

A vendor carries out projects for the club (since 21 Dec 2026, migration `0056`). Each gets an ID from its own
series, `VN-000001` onwards.

- **What is kept:** name and phone (required), CNIC front and back, the vendor's own picture, and bank name, account
  title and account number (all optional, can be added later).
- **Who sees it:** only roles with `vendors:manage` (super admin, Manager Operations) open vendor records. Other
  staff see a vendor's name and ID on projects. Donors see nothing about vendors, in the portal or in completion reports.
- **On projects:** one vendor per project, optional, chosen from the vendors that are switched on.
- **Never deleted:** a vendor is switched off. Projects that have it keep it.
- **Protection:** phone, account title and account number are encrypted like donor contacts. Images are private, and
  their links stop working after five minutes. Opening a vendor is recorded in the audit log.

### The vendor portal (since 23 Dec 2026, migration `0067`)

- **Signing in:** Vendor ID and a password, no email. A manager gives a one-time code from the vendor's page (7 days, 5
  tries); with it the vendor chooses a password. A forgotten password means a new code. Removing the access, or
  switching the vendor off, signs them out at once. After switching on again they sign in with their password.
- **What a vendor sees:** the projects given to them and what they sent for those. No donors, money, staff or other vendors.
- **What a vendor sends:** photos and videos, each marked Before, During or After, and the families who benefit. They can
  take something back until it is reviewed, and see why it was rejected.
- **Limits for each vendor:** 5 GB in 24 hours, 400 items an hour, 500 waiting for review, and 20 videos being prepared at a
  time. The portal says when one is reached.

### Review by Manager Operations

- **Everything waits first:** a vendor's photos, videos and families, and photos staff upload. Only the super admin, Manager
  Operations and Assistant Managers (`media:review`) see and decide them. The uploader sees their own meanwhile.
- **Approved** photos and videos are on the project for all staff, and in the portal of donors whose donation is allocated
  to it. Approved families count for the project, its completion report and the dashboard.
- **Rejected** needs a reason, shown to the uploader. Deleted with its files after 90 days.
- What a reviewer uploads is approved at once.
- **Videos** from any phone (MP4, MOV, WebM; up to 300 MB, 15 minutes and 4K) are converted to a smaller MP4. Up to about four
  minutes it is made to fit WhatsApp's 16 MB. The original file is not kept, and neither is the place it was filmed.

### WhatsApp to a project's donors (since 23 Dec 2026, migration `0068`)

- Staff with `projects:message` send approved photos and videos (up to 10 at a time, each marked Before, During or After),
  or the donors' copy of the completion report, from any of the club's WhatsApp numbers.
- **To whom:** donors with a donation allocated to the project. Managers reach all of them; a project manager only donors
  that a project manager added.
- **In the background:** one donor after another, about 15 a minute at most. When a number reaches its daily limit (150
  people) or is disconnected, the rest wait and go out by themselves, for up to 7 days. Staff see every donor's state and
  can stop the rest.
- **An account that is switched off** sends nothing more: what it queued stops.
- **Never twice:** it is asked again only with the same key, and the service sends once per key.

## Donor portal

Donors have their own accounts and their own area, separate from staff.

- **Sign-in page.** `/login` has a Staff / Donor switch. Choosing Donor (`/login?as=donor`) turns the form over and
  moves the dark panel to the other side. Donors sign in with their email address or Donor ID and a password, or with Google when
  `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are set (see `.env.example` for the redirect URI to register).
- **Registering.** `/donor/register` sends a confirmation link (24 hours, single use). Following it asks for the
  password chosen at registration, then signs the donor in. Locally the email lands in Mailpit
  (http://localhost:8025) only when Gmail isn't configured; with `GMAIL_USER` set (as in production) it is
  sent through Gmail. Build plan M9 replaces Gmail with a transactional provider later.
- **Linking.** Once the address is confirmed (the link, a password reset, or Google's verified address), the
  account is linked to the active donor record with that email. If there is none, the portal first asks for the
  donor's phone number (owner's rule, 16 Dec 2026):
  - no donor has that number: a new donor record is created with it (a Donor ID is given automatically) and
    administrators get a "Donor registered online" notification;
  - a donor record staff added has that number: staff confirm the link first ("Donor wants portal access"
    notification, on the donor's page), because a typed number proves nothing. Until then the donor sees that
    HOPE Club is checking. If staff reject it, the donor is told and can contact the club;
  - that record also has the account's email address: linked at once.
- **One donor per phone number.** Two active donors can't share a number, however it is written ("0300 1234567"
  and "+92 300 1234567" are the same). Staff adding a donor with a number already on file are told which donor has it.
  The rule applies from 16 Dec 2026 on: donors that already shared a number then are left as they are, but nobody
  else can take that number.
- **Portal access given by staff.** On a donor's page, staff with `donors:write` who own the record can give a
  one-time setup code (shown once, 7 days, 5 tries; a new code cancels the old one). The donor opens
  `/donor/setup`, enters their Donor ID and the code, then chooses a password, and from then on signs in with the
  Donor ID. The same code sets a new password for a donor who already has an account (a donor without an email
  recovers this way).
- **The journey of a donation.** Each donation shows where it stands: received, payment received, assigned to a
  project, work under way, project completed, with a dated history (payments, receipts, allocations, the project's
  status changes, photos added). When a project is completed and its report generated, the donor can download a
  copy of the completion report without the names of the other donors.
- **What a donor sees** at `/my`: their own donations, what has been received, the projects each donation funds
  with their progress, photos and videos, and their receipts to download. Never other donors, project budgets,
  beneficiaries or staff names.
- **Recording a donation.** A linked donor can send a donation from `/my`, with its reference number and payment proof. It shows as
  waiting, outside the totals, until staff accept it (see "Donation form for donors, and payment proofs").
- **Photos and videos.** Staff with `donations:write` share them on a donation's page ("Photos and videos for
  the donor"). Donors also see the photos of the projects their donation is allocated to. Photos: JPEG, PNG or
  WebP up to 10 MB, re-encoded. Videos: MP4 or WebM up to 100 MB, stored as uploaded.
- **Staying signed in.** A donor stays signed in on a device for 30 days from signing in, with no shorter
  limit for not visiting (staff: 7 days, 12 hours unused). Opening the sign-in page while signed in goes
  straight to `/my`. Signing out, a password reset or deactivation ends it at once.
- **One account per mailbox.** A donor can sign in with a password, with Google, or both, and it is always the
  same account. Accounts are matched by mailbox, so the Gmail spellings of one inbox (`ali.khan@gmail.com`,
  `alikhan@gmail.com`, `alikhan+hope@googlemail.com`) cannot become two accounts; the database enforces it
  (`donor_accounts_mailbox_hash_uq`). Registering an address that already has an account changes nothing: the
  owner gets an email saying how to sign in. A Google account gets a password through "Forgot your password?".
- **Which Google addresses are accepted.** Google sign-in works for Gmail addresses and Google Workspace
  accounts, where Google runs the mailbox. A Google account opened with any other address (a company or Yahoo
  address, say) is refused with a message to register with a password, because Google checked that address
  only once and cannot say who owns it today.
- **Separation.** Donor sessions use their own cookies (`__Host-hope_dat`, `__Host-hope_drt`, `__Host-hope_dcsrf`)
  and only the routes under `/v1/donor-portal`. A donor session is refused by every staff route and a staff
  session by every donor route.

Upgrading a database that already has donor accounts takes three steps, like the contact encryption:
`npm run db:migrate` (stops at 0040 with a message), `npm run db:backfill-donor-mailboxes`, then
`npm run db:migrate` again. A new database runs straight through.

The same for donor phone numbers: `npm run db:migrate` stops at 0048, `npm run db:rehash-donor-phones`
re-indexes every number and lists any active donors that already share one (they are kept as they are), then
`npm run db:migrate` again.

## Announcements to donors

**Admin → Announcements** (`/admin/announcements`, permission `announcements:manage`: super admins and
administrators) is where the club writes to its donors.

- **Writing.** A title, a plain-text message (line breaks are kept; nothing is shown as HTML) and an optional
  "Show until" date. An announcement is published as soon as it is saved, to every donor with a portal account
  and to those who sign up while it is shown.
- **What donors see.** Unread announcements appear in full at the top of `/my` when the donor signs in, each
  with **Got it**. The bell in the donor header lists everything shown at the moment, with a count of the
  unread ones and "Mark all as read". Donors never see who wrote one.
- **Correcting and withdrawing.** Edit changes the wording or the last day; donors who already read it are not
  asked again. Withdraw stops showing it at once. Announcements are never deleted, and every change is in the
  audit log.
- **Read by.** The list shows how many donors marked each announcement as read, and how many donor accounts
  can sign in today.
- **Not included:** announcements are not emailed, and there is no draft or scheduled publishing.

## Profile pictures

Add or change a user's picture in **Users → New user / Edit** (JPEG, PNG or WebP, smaller than 5 MB).
The browser uploads it straight to object storage; the API checks the bytes and stores a 256 px WebP
(location and other metadata removed). It shows next to the name in the top bar and in Users.
Uploads need the storage service: run `docker compose up -d` first.

## Receipts, email and background jobs

Receipt PDFs and email need the support services and a headless browser:

```powershell
docker compose up -d                                   # Valkey :6379 · S3 storage :9000 · Mailpit :1025 (inbox http://localhost:8025) — on 127.0.0.1 only
npx playwright install --only-shell chromium           # once: the browser that renders PDFs
npm run smoke:documents -w backend                     # checks PDF → storage → signed URL → email
```

`.env` already points at these services (`S3_*`, `SMTP_URL`).

**Email through Gmail.** Set `GMAIL_USER` and `GMAIL_APP_PASSWORD` in `.env`, both or
neither.
- They win over `SMTP_URL`: every email (staff invitations and password resets, donor
  confirmation and resets, receipts) then goes out through the Gmail account. It's sent from that
  address, under `MAIL_FROM`'s display name.
- The app password comes from Google Account → Security → 2-Step Verification → App passwords.
- A personal Gmail account sends at most about 500 emails a day. Google Workspace allows about
  2,000.
- Links in emails start with `PORTAL_URL`. Locally that's `http://localhost:3200`, so a link
  opens only on this machine until the portal is deployed.
- Tests and the browser-test stack never use Gmail.

**Receipts on WhatsApp (since 16 Dec 2026).** Staff can send a receipt's PDF to the donor on
WhatsApp, with a message they can edit, from the receipt's menu or straight after issuing it.
- It always goes to the phone number on the donor's record, as WhatsApp needs it: country code and
  number (0300 1234567 → 923001234567). Staff can't type another number; to use a different one,
  edit the donor's phone first.
- Staff who didn't add the donor see the number masked (+92 300 ••• 4567), like the rest of the
  donor's contacts.
- Same permission and records as emailing a receipt (`receipts:issue`). Voided receipts can't be
  sent.
- It goes through the club's **Whatix** service, which sends from the club's WhatsApp numbers. Since 23 Dec 2026
  staff can choose the number; the list comes from Whatix, so a new number appears by itself. Set
  `WHATSAPP_API_KEY` in `.env` (the key Whatix gave you) and ask the Whatix owner to allow this
  server's outgoing IP address. Without that, Whatix answers "Forbidden" and the portal says
  WhatsApp isn't set up correctly.
- Whatix limits how many different people each number can message a day (150 by default, never more
  than 1,000) and how often the same person can be messaged (5 a day by default). WhatsApp bans
  numbers that message many people who never wrote to them. The send window shows how many people
  are left today.
- A receipt's "Sent on WhatsApp" time and each send's audit entry record who sent it and when. The
  audit entry keeps only the number's last four digits.
- Sending is safe to retry: one press of "Send" is one message, however often the portal has to
  ask again.

Two ways to run jobs:

| `VALKEY_URL` | Where jobs run |
|---|---|
| unset (default locally) | inside the API process, right after the request |
| set | queued in Valkey; run `npm run worker` (or `npm run dev:worker`) next to the API. Required in production |

The specification names MinIO for local storage; its Docker images are no longer published, so
`docker-compose.yml` uses Versity Gateway, which serves the same S3 API.

Organisation name, address, contact line and logo printed on documents come from `ORG_*` in `.env`.

**The receipt's layout (since 16 Dec 2026)** copies the club's paper receipt (the owner's sample,
`pdf_reciept/IMAGE.jpeg`). It has:
- the HOPE Club logo, also as a faint watermark;
- "Donation Receipt", the receipt number in red and the date as dd/mm/yyyy;
- the thank-you line: "Mr./Ms." from the donor's gender, and the funded project(s);
- Sponsor, Project and Payment Details tables. An empty cell prints dashes;
- the queries contact;
- "Received By:", which prints the donation's representative (owner's choice);
- the club's round stamp and the footer.

How it's built:
- The template is `backend/src/templates/receipt.html`, rendered by headless Chromium as before. The
  same HTML is the portal's preview, which shrinks it to fit the window.
- The stamp is drawn as SVG (`backend/src/modules/receipts/stamp.ts`), so its number follows
  `ORG_PHONE`. A standalone copy is `backend/src/templates/assets/hope-club-stamp.svg`.
- The logo ships with the templates (`backend/src/templates/assets/hope-club-logo.png`).
  `ORG_LOGO_FILE` overrides it.
- `ORG_FULL_NAME` (the thank-you line, default "Hope Club Pakistan"), `ORG_EMAIL`, `ORG_PHONE`,
  `ORG_WEBSITE` and `ORG_ADDRESS` default to the paper receipt's values.
- Receipts issued before this change keep their stored PDF. Their preview shows the new layout.

## Browser tests (end to end)

```powershell
npm run test:e2e          # Docker Desktop must be running. With `npm run dev` running, use the commands in AGENTS.md §6
```

Starts a disposable API with its own PostgreSQL container and seeded test users (one per role),
plus a portal dev server on ports 8190 / 3190, then drives a real browser through sign-in with
an authenticator code, donor → donation → payments → receipt → project → allocation → import,
and scans every screen for accessibility problems. Your development database is never touched.
The generated test credentials live in `front-end/e2e/.auth/` (git-ignored).

## Performance, load and release checks

```powershell
npm run test:perf -w front-end      # production build: JavaScript per route, CLS, LCP (budgets in docs/01-frontend.md §1)
pwsh db/restore-test.ps1            # backup → restore into a clean server → verify (read-only on the source)

# Container images (build from the repository root)
docker build -f backend/Dockerfile --target api     -t hope-erp/api     .
docker build -f backend/Dockerfile --target worker  -t hope-erp/worker  .
docker build -f backend/Dockerfile --target migrate -t hope-erp/migrate .
docker build -f front-end/Dockerfile                -t hope-erp/portal  .
```

API load test (200 virtual users; needs Docker):

```powershell
$env:LOAD_USERS = "200"; npm run e2e:api -w backend          # terminal 1: disposable API + seed data
docker run --rm -v "${PWD}\backend\load:/load" grafana/k6 run /load/api.k6.js   # terminal 2
```

Operating the system — deploy, rollback, key rotation, backups, troubleshooting and the
administrator guide — is in `hope-erp/docs/runbook.md`.

## Production (since 16 Dec 2026)

HOPE Club ERP runs at **https://hope.brandmatrix.net** on the owner's shared Hostinger VPS (KVM 8), next to
Whatix and MileNVia. The installation, operations, troubleshooting and a rebuild from backups are in
**`hope-erp/docs/deployment-hostinger.md`**.

How a change goes live:
1. Commit on the PC and push to `main` (GitHub `talhajaved024/HopeERP`). Only the owner pushes; Claude commits accepted work.
2. GitHub Actions **Verify** (`.github/workflows/verify.yml`, about 10–15 minutes) runs lint, typecheck, all tests, the
   browser suite and a start-up of the server layout on an empty database (`deploy/hostinger/smoke.sh`).
3. Only if all of it passes, `production` moves to that commit.
4. Within 2 minutes the VPS installs it (`deploy/hostinger/update.sh`):
   - a database snapshot;
   - new migrations;
   - the two app copies replaced one at a time, so nobody is signed out;
   - open tabs show "HOPE Club ERP was updated. Reload…".

Database changes must work with the previous release too ("add first, remove later"), because the old copy briefly
runs on the new structure. The first super admin was created on the server with `dist/create-super-admin.js`;
everyone else is invited. `hope-erp/docs/deployment-vps.md` is the earlier dedicated-server plan, kept for
background only.

## Everyday commands

```powershell
npm run typecheck ; npm run lint ; npm test   # must be green before a task is "done"
npm run db:migrate                            # after adding hope-erp/db/migrations/000N_*.sql
npm run db:introspect                         # regenerate backend/src/db/schema.ts (never hand-edit)
```

Backend tests start a throwaway `postgres:18` container, so Docker Desktop must be running.

## Database roles

| Role | Used by | Notes |
|---|---|---|
| `hope_migrator` | `npm run db:migrate` | owns database `hope_erp` and schema `app` |
| `hope_app` | API | SELECT/INSERT/UPDATE only; cannot delete financial rows or touch the audit log |
| `hope_readonly` | reporting | SELECT only |

`hope-erp/db/bootstrap/roles.sql` creates the login roles **without passwords**, so no usable credential is ever stored in the repository. Local development gets the development-only passwords `hope_app_dev` / `hope_migrator_dev` from `db/setup-local.sql` (throwaway test databases from `backend/scripts/lib/dev-roles.ts`); production sets real passwords on first start (`deploy/hostinger/initdb/hope-erp-init.sh`, from the server's `.env`).
