"use client";

import { lazyOnOpen } from "@/lib/lazy-on-open";

/**
 * Every form sheet and dialog used by the list and detail screens, loaded on first open.
 * Screens import them from here; the real components keep their own files and tests.
 */
export const DonorFormSheet = lazyOnOpen(
  () => import("@/features/donors/components/donor-form-sheet").then((m) => m.DonorFormSheet),
  (props) => props.open,
);

export const NewDonationSheet = lazyOnOpen(
  () => import("@/features/donations/components/new-donation-sheet").then((m) => m.NewDonationSheet),
  (props) => props.open,
);

export const ProjectMessageSheet = lazyOnOpen(
  () => import("@/features/project-messages/send-sheet").then((m) => m.SendSheet),
  (props) => !!props.draft,
);

export const RejectDialog = lazyOnOpen(
  () => import("@/features/submissions/reject-dialog").then((m) => m.RejectDialog),
  (props) => props.open,
);

export const DonationProofViewer = lazyOnOpen(
  () => import("@/features/payment-proofs/proof-viewer").then((m) => m.DonationProofViewer),
  (props) => props.open,
);

export const AddProofDialog = lazyOnOpen(
  () => import("@/features/payment-proofs/add-proof-dialog").then((m) => m.AddProofDialog),
  (props) => props.open,
);

export const EditDonationSheet = lazyOnOpen(
  () => import("@/features/donations/components/edit-donation-sheet").then((m) => m.EditDonationSheet),
  (props) => !!props.donation,
);

export const CorrectPaymentDialog = lazyOnOpen(
  () => import("@/features/payments/components/correct-payment-dialog").then((m) => m.CorrectPaymentDialog),
  (props) => !!props.payment,
);

export const ChangeAllocationDialog = lazyOnOpen(
  () => import("@/features/allocations/components/change-allocation-dialog").then((m) => m.ChangeAllocationDialog),
  (props) => !!props.allocation,
);

export const RecordPaymentDialog = lazyOnOpen(
  () => import("@/features/payments/components/record-payment-dialog").then((m) => m.RecordPaymentDialog),
  (props) => props.open,
);

export const ReversePaymentDialog = lazyOnOpen(
  () => import("@/features/payments/components/reverse-payment-dialog").then((m) => m.ReversePaymentDialog),
  (props) => props.payment !== null,
);

export const SetNumber = lazyOnOpen(
  () => import("@/features/lookups/components/set-number").then((m) => m.SetNumber),
  (props) => !!props.series,
);

export const ProjectTypeDialog = lazyOnOpen(
  () => import("@/features/lookups/components/project-type-dialog").then((m) => m.ProjectTypeDialog),
  (props) => !!props.target,
);

export const VendorFormSheet = lazyOnOpen(
  () => import("@/features/vendors/components/vendor-form-sheet").then((m) => m.VendorFormSheet),
  (props) => props.open,
);

export const ProjectFormSheet = lazyOnOpen(
  () => import("@/features/projects/components/project-form-sheet").then((m) => m.ProjectFormSheet),
  (props) => props.open,
);

export const IssueReceiptDialog = lazyOnOpen(
  () => import("@/features/receipts/components/receipt-dialogs").then((m) => m.IssueReceiptDialog),
  (props) => props.open,
);

export const ReceiptWhatsappDialog = lazyOnOpen(
  () => import("@/features/receipts/components/receipt-whatsapp-dialog").then((m) => m.ReceiptWhatsappDialog),
  (props) => !!props.receiptId,
);

export const VoidReceiptDialog = lazyOnOpen(
  () => import("@/features/receipts/components/receipt-dialogs").then((m) => m.VoidReceiptDialog),
  (props) => props.receipt !== null,
);

export const ReceiptPreviewDialog = lazyOnOpen(
  () => import("@/features/receipts/components/receipt-dialogs").then((m) => m.ReceiptPreviewDialog),
  (props) => props.receipt !== null,
);

export const NewUserSheet = lazyOnOpen(
  () => import("@/features/users/components/new-user-sheet").then((m) => m.NewUserSheet),
  (props) => props.open,
);

export const EditUserSheet = lazyOnOpen(
  () => import("@/features/users/components/edit-user-sheet").then((m) => m.EditUserSheet),
  (props) => props.user !== null,
);

export const ResetPasswordDialog = lazyOnOpen(
  () => import("@/features/users/components/reset-password-dialog").then((m) => m.ResetPasswordDialog),
  (props) => props.user !== null,
);
