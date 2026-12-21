import type { Payment, PaymentListItem } from "@hope/shared";
import { toIso } from "../../lib/dates";
import type { PaymentListRow, PaymentRow } from "./repository";

export function toPayment(row: PaymentRow): Payment {
  return {
    id: row.id,
    donationId: row.donationId,
    method: row.method,
    amount: row.amount,
    currency: row.currency,
    paymentDate: row.paymentDate,
    transactionRef: row.transactionRef,
    isReversed: row.isReversed,
    createdAt: toIso(row.createdAt),
    revision: row.revision,
  };
}

export function toPaymentListItem(row: PaymentListRow): PaymentListItem {
  return {
    ...toPayment(row),
    donorId: row.donorId,
    donorName: row.donorName,
    donorCode: row.donorCode,
  };
}
