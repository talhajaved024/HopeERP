import type {
  Paginated,
  PaymentCreate,
  PaymentListItem,
  PaymentListQuery,
  PaymentResult,
  PaymentReverse,
  PaymentUpdate,
} from "@hope/shared";
import type { Permission } from "@hope/shared";
import { db, type Executor } from "../../db/client";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { decodeCursor, toPage } from "../../lib/pagination";
import { addDays, longDate } from "../../lib/dates";
import { money } from "../../lib/money";
import { assertUnchanged, conflict, HttpProblem, isUniqueViolation, notFound, possibleDuplicate, validationFailed } from "../../lib/problem";
import { getCatalog } from "../lookups/catalog";
import * as receiptsRepo from "../receipts/repository";
import * as donationsRepo from "../donations/repository";
import { toDonation } from "../donations/service";
import { toPayment, toPaymentListItem } from "./mapper";
import { notify } from "../notifications/events";
import type { RecordScope } from "../access/scope";
import * as repo from "./repository";

const CURSOR_SCOPE = "payments";
const IDEMPOTENCY_INDEX = "payments_idempotency_key_uq";

/**
 * Recording money received, wherever it is recorded: on its own, or as the first payment of a
 * new donation (security assessment SEC-001: both paths check this one permission).
 */
export const PAYMENT_WRITE: Permission = "payments:write";

export async function listPayments(query: PaymentListQuery, scope: RecordScope): Promise<Paginated<PaymentListItem>> {
  const rows = await repo.list(db, query, decodeCursor(CURSOR_SCOPE, query.cursor), scope);
  return toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.paymentDate, r.id], toPaymentListItem);
}

/** Reads back the payment and its donation after the trigger re-derived amount_paid / status. */
async function result(tx: Executor, paymentId: string, donationId: string): Promise<PaymentResult> {
  const [payment, donation] = await Promise.all([
    repo.findById(tx, paymentId),
    donationsRepo.findById(tx, donationId),
  ]);
  if (!payment || !donation) throw new Error("Payment could not be read back");
  return { payment: toPayment(payment), donation: toDonation(donation) };
}

/**
 * What every newly recorded payment must satisfy, whichever screen it comes from:
 *  - Paid Via is an entry that is switched on (Admin → Lookups). A switched-off entry stays on
 *    the payments that already use it, but takes no new ones;
 *  - the date of payment is not in the future: a payment is money already received. One day of
 *    slack covers the difference between the server's clock (UTC) and the user's.
 */
export async function assertPayable(input: Partial<Pick<PaymentCreate, "method" | "paymentDate">>, path = ""): Promise<void> {
  if (input.method !== undefined && !(await getCatalog()).paymentMethods.some((m) => m.code === input.method)) {
    throw validationFailed([{ path: `${path}method`, message: "Choose a payment method from the list" }]);
  }
  const latest = addDays(new Date(), 1).toISOString().slice(0, 10);
  if (input.paymentDate !== undefined && input.paymentDate > latest) {
    throw validationFailed([{ path: `${path}paymentDate`, message: "The date of payment cannot be in the future" }]);
  }
}

export interface RecordPaymentResult {
  result: PaymentResult;
  /** True when the Idempotency-Key was seen before and the first payment is returned. */
  replayed: boolean;
}

/** The slug the portal turns into "open the form again". */
export const IDEMPOTENCY_KEY_REUSED = "idempotency-key-reused";

/**
 * A repeated Idempotency-Key returns the payment recorded the first time, provided it is the same
 * request: same donation, same person, same payment. Anything else under a used key is refused,
 * never recorded and never answered with someone else's payment.
 */
async function replay(
  ex: Executor,
  earlier: NonNullable<Awaited<ReturnType<typeof repo.findByIdempotencyKey>>>,
  donationId: string,
  input: PaymentCreate,
  actorId: string,
): Promise<RecordPaymentResult> {
  const same =
    earlier.donationId === donationId &&
    earlier.recordedBy === actorId &&
    earlier.method === input.method &&
    money(earlier.amount).equals(money(input.amount)) &&
    earlier.paymentDate === input.paymentDate &&
    (earlier.transactionRef ?? null) === (input.transactionRef ?? null);
  if (!same) {
    throw new HttpProblem({
      status: 409,
      slug: IDEMPOTENCY_KEY_REUSED,
      title: "Idempotency-Key already used",
      detail: "This Idempotency-Key was used for a different payment. Open the form again and re-enter the payment.",
    });
  }
  return { result: await result(ex, earlier.id, earlier.donationId), replayed: true };
}

/**
 * Records money received against a donation. The limit (payments ≤ donation amount) is enforced
 * by the `payments_sync` trigger; its check_violation surfaces as 422 payment-exceeds-donation.
 *
 * Idempotent (security assessment SEC-003): the portal sends one key per opened payment form, so
 * a retry — a double click, a timeout answered late, a resent request — records one payment and
 * raises one notification. Two payments that are really two (same amount, same day) come from two
 * forms and carry two keys.
 */
export async function recordPayment(
  donationId: string,
  input: PaymentCreate,
  idempotencyKey: string,
  actor: Actor & { id: string },
): Promise<RecordPaymentResult> {
  try {
    return await withAuditTx(actor, async (tx) => {
      const donation = await donationsRepo.lockById(tx, donationId);
      if (!donation) throw notFound("Donation");
      // Looked up under the donation's lock: a concurrent retry waits above, then finds the first.
      const earlier = await repo.findByIdempotencyKey(tx, idempotencyKey);
      if (earlier) return replay(tx, earlier, donationId, input, actor.id);

      await assertPayable(input);
      // Equal installments on one day can be real, so this asks and never blocks. With a Transaction
      // ID there is nothing to ask: the same ID is refused by the database.
      if (input.warnIfDuplicate && !input.transactionRef && (await repo.sameDetails(tx, donationId, input)) > 0) {
        throw possibleDuplicate(
          `This donation already has a payment of ${donation.currency} ${input.amount} dated ${longDate(input.paymentDate)}, and no Transaction ID was entered to tell them apart.`,
        );
      }
      const paymentId = await repo.insert(tx, donationId, input, actor.id, idempotencyKey);
      const recorded = await result(tx, paymentId, donationId);
      await notify(tx, {
        kind: "payment_recorded",
        actorId: actor.id,
        entity: { type: "payment", id: paymentId },
        summary: {
          subject: recorded.donation.donorName,
          amount: recorded.payment.amount,
          currency: recorded.payment.currency,
          method: recorded.payment.method,
          donationId,
        },
      });
      return { result: recorded, replayed: false };
    });
  } catch (err) {
    // The same key sent for two donations at once: no shared lock, so the unique index decides.
    if (isUniqueViolation(err, IDEMPOTENCY_INDEX)) {
      const earlier = await repo.findByIdempotencyKey(db, idempotencyKey);
      if (earlier) return replay(db, earlier, donationId, input, actor.id);
    }
    throw err;
  }
}

/**
 * Corrects the date, Paid Via or Transaction ID of a payment (owner's rule, 21 Dec 2026). The
 * amount never changes here: a wrong amount is reversed and recorded again.
 *
 * A receipt prints these details, so while the donation's receipt is active they cannot change:
 * the receipt is voided first, as for a reversal. The audit trigger keeps the old and new values.
 */
export function updatePayment(paymentId: string, patch: PaymentUpdate, actor: Actor): Promise<PaymentResult> {
  return withAuditTx(actor, async (tx) => {
    const payment = await repo.lockById(tx, paymentId);
    if (!payment) throw notFound("Payment");
    if (payment.isReversed) throw conflict("This payment has been reversed, so it cannot be changed");
    assertUnchanged("payment", patch.expectedRevision, payment.revision);
    // Only what really changes is checked and written: a payment made through a Paid Via entry
    // that has since been switched off can still have its date corrected.
    const changes: PaymentUpdate = {
      method: patch.method === payment.method ? undefined : patch.method,
      paymentDate: patch.paymentDate === payment.paymentDate ? undefined : patch.paymentDate,
      transactionRef: patch.transactionRef === payment.transactionRef ? undefined : patch.transactionRef,
    };
    if (Object.values(changes).every((v) => v === undefined)) return result(tx, paymentId, payment.donationId);

    // Locked so a receipt cannot be issued for this donation between the check and the change.
    await donationsRepo.lockById(tx, payment.donationId);
    const receiptNo = await receiptsRepo.activeReceiptNo(tx, payment.donationId);
    if (receiptNo) {
      throw conflict(`Receipt ${receiptNo} was issued for this donation and shows these payment details. Void the receipt first, then correct the payment.`);
    }
    await assertPayable(changes);
    await repo.updateDetails(tx, paymentId, changes);
    return result(tx, paymentId, payment.donationId);
  });
}

/**
 * Payments are reversed, never deleted. The reason is kept in the audit log.
 *
 * A donation's receipt states what was paid. While that receipt is active the payments behind it
 * cannot be reversed: the receipt is voided first, with its own reason (owner's rule, 29 Nov 2026).
 */
export function reversePayment(
  paymentId: string,
  input: PaymentReverse,
  actor: Actor & { id: string },
): Promise<PaymentResult> {
  return withAuditTx(actor, async (tx) => {
    const payment = await repo.lockById(tx, paymentId);
    if (!payment) throw notFound("Payment");
    if (payment.isReversed) throw conflict("This payment has already been reversed");
    // Locked so a receipt cannot be issued for this donation between the check and the reversal.
    await donationsRepo.lockById(tx, payment.donationId);
    const receiptNo = await receiptsRepo.activeReceiptNo(tx, payment.donationId);
    if (receiptNo) {
      throw conflict(`Receipt ${receiptNo} was issued for this donation. Void the receipt first, then reverse the payment.`);
    }

    await repo.markReversed(tx, paymentId);
    await audit(tx, {
      action: "PAYMENT_REVERSED",
      actorId: actor.id,
      ip: actor.ip,
      tableName: "payments",
      recordId: paymentId,
      data: { reason: input.reason },
    });
    return result(tx, paymentId, payment.donationId);
  });
}
