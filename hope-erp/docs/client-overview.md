# HOPE Club ERP — System Overview

What the system does, and how it performed in load and security testing.

First prepared 29 November 2026; description of the system updated 22 December 2026. The system has been live since 16 December 2026. Load and security figures were measured before that, on a development laptop, and are taken from the project's load test report (26 November 2026), security audit (26 November 2026) and test report (29 November 2026). They have not been repeated on the live server.

## 1. At a glance

HOPE Club ERP replaces the club's spreadsheets with one secure web system that follows every donation from the donor to the finished project:

**Donor → Donation → Payment → Receipt → Project allocation → Project completion → Completion report**

| | |
|---|---|
| Who it is for | Club staff (administration, finance, project managers, read-only viewers) and the donors themselves |
| Two portals | A staff portal for running the work, and a separate donor portal where each donor sees their own donations |
| Capacity tested | 1,000 staff using it at the same moment, with **0 failed requests** |
| Security tested | Source-code security audit and attack testing: **no Critical or High finding**, no way in found without a valid session |
| Quality checks | 1,152 automated tests and 49 full browser tests, all passing (22 December 2026) |
| Records | Nothing financial is ever deleted; every change and every viewing of personal data is logged |

## 2. Who uses it

Each person signs in with their own account. What they can see and do depends on their role.

| Role | What they do |
|---|---|
| Super admin | Everything, including security monitoring, granting the super admin role and choosing which records each role sees |
| Manager Operations | Donors, money, projects and vendors; manages users and lookup lists, imports data, writes announcements to donors, reads the audit log |
| Finance | Donors, donations, payments, allocations and receipts, including reversing and voiding |
| Project manager | Adds and updates donors, donations, payments, projects and reports, and issues receipts. Cannot remove, reverse or void anything |
| Viewer | Read only |
| Donor | Their own donations, receipts and project progress, in the donor portal only |

Each role sees either all records or only the ones its members recorded themselves. Today the super admin and Finance see all; the other roles see their own donations and donor contacts, while projects are shared.

Roles and their permissions are stored as data, so they can be adjusted without changing the software.

## 3. Staff portal

### 3.1 Dashboard

- Key figures: collected this month, outstanding amount, active projects and families served.
- Charts: pledged and collected amounts per month, and projects by status.
- Figures are always live from the database, and can also be shown as a table.

### 3.2 Donors

- A record for each donor with contact details, gender, city and a timeline of their donations.
- A phone number is required, and one phone number belongs to one donor. Duplicate checks also run on imports.
- Search by name, donor code, or a full email address or phone number.
- A donor can be removed from the lists; their donations and receipts stay.

### 3.3 Donations

- The New donation form follows the club's own tracking sheet column by column: record number (given by the system, starting at 1), date, amount, project, source, HopeClub number, beneficiary name, reference code, purpose and notes.
- Payment mode: full payment, instalment, or no payment yet (a pledge).
- The outstanding amount is worked out by the system, never typed.
- The form asks which project the donation is for, then its type. Choosing a specific project record allocates the donation to it straight away; that can also be decided later.
- The form warns when the donor still has unpaid earlier donations.
- The form asks before saving when the donor already has a donation of the same amount and date.
- The person signed in is recorded as the representative.
- The donor's bank slip or screenshot can be attached as a payment proof, and opened by clicking the amount in the list.
- **Donation form for donors:** each staff member has a link to share, for example on WhatsApp. The donor enters a phone number and is recognised if already registered; otherwise they give their details. They then send the donation with its reference number and payment proof.
- Nothing a donor sends is recorded until staff have checked it and accepted it. A reference number that was already used is refused.

### 3.4 Payments

- Payments are recorded against a donation with the account it was paid into (for example a bank account, JazzCash or Easypaisa), a transaction ID and the date of payment.
- A donation can be paid in instalments. Payments can never add up to more than the donation.
- A wrong date, account or transaction ID can be corrected. A wrong payment is reversed with a reason, never deleted.

### 3.5 Receipts

- Receipts are produced as PDF documents with the club's name, address and logo, and a receipt number that is never reused.
- Receipts can be previewed, downloaded and sent to the donor by email or WhatsApp.
- A wrong receipt is voided with a reason and a new one is issued.

### 3.6 Projects

- A project board shows every project by stage: Planned, In progress, Funded, Completed or Cancelled. Cards are moved between stages by dragging.
- Projects can carry the club's own serials, such as FH01178-026, continuing the numbering of the Excel files.
- A project can name the vendor who carries it out. Vendors have their own records with identity card images and bank details, open only to managers.
- Each project has a type, an estimated cost, a funding bar, progress, beneficiaries, and before and after photos.
- The project page shows how much has been allocated and how much of that has actually been received from donors.

### 3.7 Allocations

- A donation is assigned to a project by dragging it onto the project, and can be split across several projects.
- A donation can never be allocated beyond its amount.
- Completed and cancelled projects cannot receive more money.

### 3.8 Completion reports

- When a project is completed and has at least one "after" photo, staff write a short summary and the system generates a completion report as a PDF.

### 3.9 Working faster

- **Search everywhere:** press Ctrl K to jump to a page or find a donor, project or receipt.
- **Live notifications:** a bell tells administrators at once about new donors, donations, payments, projects and imports, and tells staff when a donor sends a donation form.
- **Spreadsheet import:** upload the old sheet as a CSV file. The system first shows what will be created, which donors were matched, possible duplicates and rejected rows. Nothing is saved until Import is pressed, and then every row is imported or none is.
- **Exports:** data can be exported to CSV or Excel; every export is logged.
- **Lists:** 20 rows per page with Previous and Next; date filters start on the current month.
- **Comfort:** light and dark themes, keyboard shortcuts, and screens checked against the WCAG 2.2 AA accessibility standard.

### 3.10 Administration

| Screen | What it is for |
|---|---|
| Users | Invite staff by email (each person sets their own password), set roles, reset two-step verification, deactivate someone who has left, set a profile picture |
| Roles | Whether each role sees all records or only its own (super admins) |
| Announcements | Messages to every donor, shown in the donor portal |
| Lookups | The lists behind the dropdowns: approved project names with their types and serial numbers, paid-via accounts and donation sources. Entries are switched off, never deleted |
| Import | The spreadsheet import described above |
| Audit log | Who did what, when and from where, with the values before and after. Nobody can edit it, including administrators |
| Impersonation | An administrator can open a colleague's view of the portal for up to 15 minutes to help them. Every such view is recorded |
| Anomalies | Security monitoring for super admins (section 6) |

## 4. Donor portal

Donors have their own area, fully separate from the staff portal.

- **Sign-in:** with an email address or Donor ID and a password, or with a Google account where that is switched on. New donors register themselves and confirm their email address. Donors without email can use a one-time setup code from staff.
- **What a donor sees:** their own donations, each donation's journey step by step, what has been received, the projects each donation funds and their progress, their receipts and project completion reports to download, and the club's announcements.
- **Recording a donation:** a donor can send a new donation with its payment proof. It shows as waiting until staff confirm it.
- **Photos and videos:** staff can share photos and videos on a donation, and donors see the photos of the projects their donation supports.
- **Privacy:** a donor never sees other donors, project budgets, beneficiaries or staff names.
- **Linking to the right record:** a confirmed account is linked to the donor's existing record by email address. Otherwise the donor enters a phone number. If it is already on a record, staff confirm that it is the same person before anything is shown; if not, a new donor record is created and staff are notified.

## 5. Rules that protect the money

These rules are enforced by the system itself, not only by the screens, and each one is covered by an automated test.

| Rule | What it prevents |
|---|---|
| Payments cannot exceed the donation; allocations cannot exceed the donation | Money being counted twice, even when two people save at the same moment |
| Donations, payments, allocations and receipts cannot be deleted | Loss of financial history. Payments are reversed and receipts voided, each with a reason |
| No receipt without a payment; one active receipt per donation | Receipts for money that was not received |
| A payment cannot be reversed while its receipt is active | A valid receipt for money that is no longer recorded |
| A project needs allocated donations to move to In progress, and must reach its estimated cost to be Funded | Projects shown as funded without the money |
| Completing a project below its estimated cost needs a written reason | Unexplained shortfalls |
| A Funded or Completed project cannot have its money taken out | A finished project losing its funding afterwards |
| A transaction ID can be used once among active payments with the same payment method | The same bank transfer being recorded twice |
| A form is saved once, however often it is sent | Double entries from a double click or a slow connection |
| A record someone else changed meanwhile is not overwritten | One colleague silently undoing another's correction |

## 6. Security and data protection

| Area | How the system protects it |
|---|---|
| Sign-in | Every staff member uses two-step verification with an authenticator app, with ten one-time recovery codes |
| Passwords | Stored only in a strongly hashed form. Password-reset links expire after 5 minutes |
| Sessions | Access ends within seconds when someone signs out, is deactivated or has their role changed |
| Personal data | Donor, vendor and beneficiary contact details, and vendors' bank account numbers, are encrypted in the database (AES-256) |
| Audit | Every change is logged, and so is every viewing or download of donor records, receipts and reports |
| Files | Photos and documents are private and served only through short-lived links. Uploaded images are checked and cleaned of location data. Uploaded PDFs are scanned for viruses |
| Attack detection | The system watches for password guessing, injection attempts and request flooding, and blocks the source address automatically |
| Separation | Donor accounts cannot reach any staff function, and staff accounts cannot reach donor functions |

## 7. Load testing

### 7.1 How it was tested

The test simulated staff behaving like real people: sign in, open a page, read it for 5 to 15 seconds, open the next one. Finance staff also saved new donors and donations with payments. The database held 5,000 donors, 20,000 donations, 15,000 payments and 300 projects.

This is deliberately heavier than real use: every one of the 1,000 users clicking every 10 seconds, all at the same time. In a real working day, activity is spread out.

### 7.2 Results with 1,000 simultaneous users (26 November 2026)

| Part of the system | Result | Target | Status |
|---|---|---|---|
| Staff portal, full page loads | 24,401 pages served, **0 failures**. Half of pages in 42 ms; 95 % under 148 ms | 95 % under 500 ms | Pass |
| Application server | 75,322 requests, **0 failures**. 95 % of screen reads under 6 ms, saves under 13 ms | 120 ms reads, 250 ms saves | Pass |
| Database | 16 % of one processor core at about 290 transactions per second | — | Pass |
| Live notifications | 40 live connections, none dropped, every notification delivered | None lost | Pass |
| Memory | Stable throughout, within production limits | — | Pass |

With 200 users, half of pages loaded in 20 ms and 95 % in under 43 ms.

### 7.3 Re-test after new features (29 November 2026)

The 1,000-user test was repeated after the donor portal and the new donation form were added.

| Part of the system | Result | Status |
|---|---|---|
| Application server | 75,185 requests, **0 failures**. 95 % of saves under 27 ms | Pass |
| Staff portal | 24,186 pages, **0 failures**. Half of pages in 139 ms; 95 % under 378 ms | Pass |

All targets were met again with no failures. Pages were slower than in the first run. The development system was running on the same laptop during this run and the donation list now shows more information per row; the cause was not separated, so this test will be repeated on the production server.

### 7.4 What the testing improved

Load testing found and fixed ten problems before any user met them, including:

- a memory leak that would have crashed the portal under load;
- list screens that became slower as records were added. They now take the same time however much data there is;
- donor search, measured at 200,000 donors: from 173 ms down to 6 ms.

### 7.5 What this means in practice

- Day-to-day use should feel fast: a page should usually appear in well under half a second, most of which is the user's own internet connection.
- Performance should not drift down as years of donations accumulate.
- Recommended server: 4 processor cores and 16 GB of memory as a minimum, or 8 cores and 32 GB if most staff may work at the same moment. Two copies of the portal run side by side, so one keeps serving while the other restarts.

## 8. Security testing

Security was tested in two ways: a review of the source code, and attack testing against the running system. Both were carried out by the development team.

### 8.1 Source-code security audit (26 November 2026)

Every path by which user input reaches the database, files, documents and web pages was traced by hand, with SQL injection as the first priority.

| Severity | Found | Open now |
|---|---|---|
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 3 | 0 (all fixed and re-tested) |
| Low | 5 | 1 |
| Informational | 1 | 1 |

- **No SQL injection was found.**
- Verdict: **Conditional Pass**. Nothing open blocks release.
- The two open items are low risk and are deliberate trade-offs:
  - someone who knows a staff email address can lock that account for up to 15 minutes by guessing passwords. This lock is also what stops password guessing;
  - one browser security setting is relaxed for the positioning of pop-up menus. Scripts stay fully locked down.
- Third-party software components: **0 known vulnerabilities** in 1,208 packages at the time. On 22 December 2026 the components used in production again had none.

### 8.2 Attack testing (29 November 2026)

Attack requests were sent to the running system. All 24 checks now run automatically with every future change.

| Attack tried | Result |
|---|---|
| Reading or writing any data without signing in (46 addresses) | Refused every time; no data returned |
| Each role trying screens and actions outside its permissions | Refused |
| A read-only user trying to make changes (12 kinds) | All refused |
| An administrator trying to create or change a super admin, or anyone changing their own role | Refused |
| Forged or altered sign-in tokens | All refused |
| SQL injection, script injection, path traversal and oversized input in 13 search boxes and filters (130 requests) | Treated as plain text: no error, no extra data, no delay |
| Sending fields a user must not set (status, amount paid, receipt number) | Ignored; the system's own values are kept |
| Requests from another website using the victim's browser | Refused; nothing written |
| Reading another user's session or background job | Not found |
| Guessing passwords | Cut off after five attempts |
| Spreadsheet formula hidden in a donor's name, then exported | Neutralised |
| Error pages | Reveal no technical details |

One defect was found and fixed: a special character in a search box caused a server error. Nothing leaked and nothing was changed; such input is now refused cleanly.

### 8.3 Independent testing

The audit and the attack tests were written by the team that built the system. A further security assessment, dated 1 December 2026, reported nine findings. Eight were fixed; the ninth, how a locked account treats its real owner, waits for a decision. A penetration test of the live system by an outside firm has not been carried out, and is recommended.

## 9. Overall test results (29 November 2026)

| Test | Result |
|---|---|
| Automated tests (server, portal, shared rules) | 643, all pass |
| Browser tests of the real screens, as each role | 26, all pass |
| Business logic review | 6 gaps between screens found and closed, each with a permanent test |
| Accessibility scan of every screen, light and dark | 2 contrast defects found and fixed |
| Load, 1,000 users | 0 failures |
| Security | No way in found; 1 low-risk defect found and fixed |

## 10. Since go-live

Live since 16 December 2026: automatic updates that pass every test first, nightly database backups, live email and staff invitations.

Still to do:

| Step | Why |
|---|---|
| Keep a copy of the backups on another machine, and rehearse a restore | The backups are on the same server as the live data today |
| Repeat both load tests on the production server | The tests ran on a development laptop; this confirms the figures on the real hardware |
| Move email to a dedicated sending service on the club's own domain | Email goes out through a Gmail account, which sends about 500 messages a day |
| Penetration test by an outside firm | An outside view of the security (section 8.3) |
| Decide the open security items (sections 8.1 and 8.3) | Fix them or formally accept them |
| Import the club's existing tracking sheet | The current records are not yet loaded |
| Watch the server during the first weeks | Confirms capacity during the busiest hours |
