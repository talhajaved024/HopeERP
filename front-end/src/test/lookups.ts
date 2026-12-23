import type { Lookups } from "@hope/shared";

/**
 * What GET /v1/lookups returns for an administrator on a freshly migrated database (migration
 * 0007). Test data only: the portal itself never holds these lists.
 */
export const TEST_LOOKUPS: Lookups = {
  roles: [
    { code: "admin", label: "Manager Operations", description: "Runs day-to-day operations: users, lookups, announcements and the audit log.", mfaRequired: true, isSuper: false, dataScope: "all" },
    { code: "finance", label: "Finance", description: "Donors, donations, payments, allocations and receipts.", mfaRequired: true, isSuper: false, dataScope: "all" },
    { code: "project_manager", label: "Project manager", description: "Adds and updates donors, donations, payments, projects and completion reports, assigns donations to projects and issues receipts. Cannot remove records, reverse payments or void receipts.", mfaRequired: false, isSuper: false, dataScope: "role" },
    { code: "viewer", label: "Viewer", description: "Read-only access to donors, donations and projects.", mfaRequired: false, isSuper: false, dataScope: "own" },
  ],
  paymentMethods: [
    { code: "bank_transfer", label: "Bank transfer" },
    { code: "card", label: "Card" },
    { code: "cash", label: "Cash" },
    { code: "cheque", label: "Cheque" },
    { code: "online_gateway", label: "Online gateway" },
    { code: "other", label: "Other" },
    { code: "hc_ubl", label: "HC UBL" },
  ],
  projectNames: [
    { code: "water", label: "Water" },
    { code: "gaza", label: "Gaza" },
  ],
  projectTypes: [{ code: "water_bottles", label: "Water Bottles", projectCode: "water", serialSeries: null }],
  donationSources: [
    { code: "whatsapp_direct", label: "WhatsApp - Direct" },
    { code: "regular_donor", label: "Regular donor" },
  ],
  statuses: {
    portal_access: [
      { code: "none", label: "No portal account", tone: "neutral" },
      { code: "code_issued", label: "Setup code given", tone: "info" },
      { code: "pending", label: "Waiting for confirmation", tone: "warning" },
      { code: "active", label: "Portal account active", tone: "success" },
      { code: "inactive", label: "Portal account switched off", tone: "danger" },
    ],
    donor_link_status: [
      { code: "pending", label: "Waiting for confirmation", tone: "warning" },
      { code: "confirmed", label: "Confirmed", tone: "success" },
      { code: "rejected", label: "Rejected", tone: "danger" },
      { code: "cancelled", label: "Cancelled", tone: "neutral" },
    ],
    donor_journey_step: [
      { code: "recorded", label: "Donation received", tone: "primary" },
      { code: "paid", label: "Payment received", tone: "success" },
      { code: "allocated", label: "Assigned to a project", tone: "info" },
      { code: "in_progress", label: "Work under way", tone: "info" },
      { code: "completed", label: "Project completed", tone: "success" },
    ],
    data_scope: [
      { code: "all", label: "All records", tone: "primary" },
      { code: "role", label: "Shared within the role", tone: "info" },
      { code: "own", label: "Own records", tone: "neutral" },
    ],
    payment_status: [
      { code: "pending", label: "Pending", tone: "warning" },
      { code: "partially_paid", label: "Partial", tone: "warning" },
      { code: "paid", label: "Paid", tone: "success" },
      { code: "refunded", label: "Refunded", tone: "danger" },
      { code: "failed", label: "Failed", tone: "danger" },
    ],
    project_status: [
      { code: "planned", label: "Planned", tone: "neutral" },
      { code: "funded", label: "Funded", tone: "info" },
      { code: "in_progress", label: "In progress", tone: "info" },
      { code: "completed", label: "Completed", tone: "success" },
      { code: "cancelled", label: "Cancelled", tone: "danger" },
    ],
    receipt_status: [
      { code: "issued", label: "Issued", tone: "success" },
      { code: "emailed", label: "Emailed", tone: "success" },
      { code: "voided", label: "Voided", tone: "danger" },
    ],
    image_stage: [
      { code: "before", label: "Before", tone: "neutral" },
      { code: "during", label: "During", tone: "info" },
      { code: "after", label: "After", tone: "success" },
    ],
    import_status: [],
    activity: [],
    audit_table: [],
    audit_action: [],
    timeline_event: [],
    security_event: [],
    anomaly_kind: [],
    anomaly_severity: [],
    gender: [
      { code: "female", label: "Female", tone: "neutral" },
      { code: "male", label: "Male", tone: "neutral" },
    ],
    payment_mode: [
      { code: "full", label: "Full payment", tone: "success" },
      { code: "installment", label: "Installment", tone: "warning" },
    ],
    submission_status: [
      { code: "pending", label: "Waiting for a check", tone: "warning" },
      { code: "accepted", label: "Accepted", tone: "success" },
      { code: "rejected", label: "Rejected", tone: "danger" },
    ],
    message_status: [
      { code: "waiting", label: "Waiting", tone: "neutral" },
      { code: "sending", label: "Sending", tone: "info" },
      { code: "sent", label: "Sent", tone: "success" },
      { code: "partial", label: "Partly sent", tone: "warning" },
      { code: "unconfirmed", label: "Not sure it arrived", tone: "warning" },
      { code: "failed", label: "Not sent", tone: "danger" },
      { code: "cancelled", label: "Cancelled", tone: "neutral" },
    ],
    review_status: [
      { code: "processing", label: "Being prepared", tone: "neutral" },
      { code: "pending", label: "Waiting for review", tone: "warning" },
      { code: "approved", label: "Approved", tone: "success" },
      { code: "rejected", label: "Rejected", tone: "danger" },
      { code: "failed", label: "Not usable", tone: "danger" },
    ],
  },
};
