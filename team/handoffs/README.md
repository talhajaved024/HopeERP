# Front-end handoffs (Claude → Codex)

One file per piece of front-end work: `FE-NNN-<short-slug>.md`, numbered in order (`FE-001`, `FE-002`,
…). A follow-up to a reviewed handoff adds a letter: `FE-004b`. New handoffs start from
[`_TEMPLATE.md`](_TEMPLATE.md). The process and the statuses are in [`../README.md`](../README.md).

Claude adds a row when a handoff is written and keeps the status column up to date. Codex updates the
status of its own row to **In progress**, **Blocked** or **Done, in review**.

| ID | Title | Status | Written | Done | Accepted |
|---|---|---|---|---|---|
| [FE-001](FE-001-donor-identity.md) | Donor identity: phone step, staff setup codes, link requests, donation journey | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-001b](FE-001b-browser-tests.md) | Make the browser tests pass (FE-001 review) | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-001c](FE-001c-last-browser-failures.md) | The last three browser-test failures | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-002](FE-002-staff-invitations.md) | Staff invitations by email, emailed password resets, donor home redirect | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-002b](FE-002b-browser-test-timing.md) | Browser tests click the Users menu before the page is ready | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-003](FE-003-receipt-whatsapp.md) | Send a receipt to the donor on WhatsApp | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-003b](FE-003b-browser-test-fixes.md) | Two browser-test lookups that match twice | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-004](FE-004-mfa-qr-and-code-boxes.md) | Two-step verification: QR code and one box per digit | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-005](FE-005-new-version-notice.md) | "A new version is available" notice after a deployment | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-004b](FE-004b-dark-badge-contrast.md) | Red count badges are too faint in dark theme | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-005b](FE-005b-screens-order.md) | The accessibility file now runs last: make its WhatsApp check order-proof | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-006](FE-006-own-password-reset-link.md) | Send a password reset link to your own account (row menu and Edit sheet) | Accepted | 2026-12-16 | 2026-12-16 | 2026-12-16 |
| [FE-007](FE-007-project-manager-adds-and-updates.md) | Project managers add and update, but never remove; edit a donation, correct a payment, change an allocation | Accepted | 2026-12-21 | 2026-12-21 | 2026-12-21 |
| [FE-008](FE-008-project-types-under-projects.md) | Lookups: project types belong to a project | Accepted | 2026-12-21 | 2026-12-21 | 2026-12-21 |
| [FE-009](FE-009-vendors.md) | Vendors: a Vendors screen for managers, and a vendor on projects | Accepted | 2026-12-21 | 2026-12-21 | 2026-12-21 |
| [FE-010](FE-010-project-serials.md) | Project serials: the counts and each type's serial in Lookups | Accepted | 2026-12-21 | 2026-12-21 | 2026-12-21 |
| [FE-011](FE-011-donation-project-type.md) | New Donation: Project, then its types, then the project's serial | Accepted | 2026-12-21 | 2026-12-21 | 2026-12-21 |
| [FE-012](FE-012-no-duplicate-records.md) | Save once, and ask before saving what may already be recorded | Accepted | 2026-12-21 | 2026-12-21 | 2026-12-21 |
| [FE-013](FE-013-edit-conflicts.md) | Tell the second person when a record changed while they edited it | Accepted | 2026-12-21 | 2026-12-21 | 2026-12-21 |
| [FE-014](FE-014-payment-proofs.md) | Payment proof on donations: upload in New Donation, open it from the amount | Accepted | 2026-12-22 | 2026-12-22 | 2026-12-22 |
| [FE-015](FE-015-donation-form.md) | Public donation form, each staff member's link, and Donor submissions | Accepted | 2026-12-22 | 2026-12-22 | 2026-12-22 |
| [FE-016](FE-016-donor-portal-donation.md) | Donor portal: a donor records their own donation | Accepted | 2026-12-22 | 2026-12-22 | 2026-12-22 |
| [FE-017](FE-017-access-and-whatsapp-number.md) | Assistant Manager, shared records, and "Send from" on WhatsApp | Accepted | 2026-12-23 | 2026-12-23 | 2026-12-23 |
| [FE-018](FE-018-vendor-portal.md) | Vendor portal, and giving a vendor access | Accepted | 2026-12-23 | 2026-12-23 | 2026-12-23 |
| [FE-019](FE-019-media-review.md) | Review of photos, videos and families; videos on the project page | Accepted | 2026-12-23 | 2026-12-23 | 2026-12-23 |
| [FE-020](FE-020-whatsapp-to-project-donors.md) | A project's photos, videos and completion report to its donors on WhatsApp | Accepted | 2026-12-23 | 2026-12-24 | 2026-12-24 |
| [FE-021](FE-021-ui-kit-controls.md) | Our own dropdowns, calendars, checkboxes and other controls everywhere (after FE-019, before FE-020) | Accepted | 2026-12-23 | 2026-12-23 | 2026-12-24 |
| [FE-021b](FE-021b-date-editing.md) | Editing part of a date (before FE-020) | Accepted | 2026-12-23 | 2026-12-23 | 2026-12-24 |

**24 Dec 2026:** every handoff up to FE-021b is accepted and live (`6e05229`). None is open. The next number is **FE-022**.
