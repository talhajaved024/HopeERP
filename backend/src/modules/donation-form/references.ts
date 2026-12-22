import { sql } from "drizzle-orm";
import type { PaymentCreate } from "@hope/shared";
import type { Executor } from "../../db/client";

/**
 * Where a reference number is already used (owner's rule, 22 Dec 2026: it identifies the payment). It is
 * compared without spaces, dashes and case. Two banks can give the same number, so it counts as the same
 * payment only when the method or the amount is the same too. Reversed payments and rejected forms don't count.
 */
type Reference = Pick<PaymentCreate, "method" | "amount"> & { transactionRef: string };

/** The Record No of the donation whose payment has this reference number. */
export async function paymentWithReference(ex: Executor, p: Reference): Promise<number | undefined> {
  const { rows } = await ex.execute<{ record_no: number }>(sql`
    SELECT d.record_no::int AS record_no FROM app.payments x JOIN app.donations d ON d.id = x.donation_id
    WHERE x.transaction_ref IS NOT NULL AND NOT x.is_reversed
      AND app.reference_key(x.transaction_ref) = app.reference_key(${p.transactionRef})
      AND (x.method = ${p.method} OR x.amount = ${p.amount}::numeric)
    ORDER BY d.record_no LIMIT 1`);
  return rows[0]?.record_no;
}

/** On a recorded payment, or on a form that is still waiting. */
export async function referenceUsed(ex: Executor, p: Reference): Promise<boolean> {
  if ((await paymentWithReference(ex, p)) !== undefined) return true;
  const { rows } = await ex.execute(sql`
    SELECT 1 FROM app.donation_submissions s
    WHERE s.status = 'pending' AND app.reference_key(s.transaction_ref) = app.reference_key(${p.transactionRef})
      AND (s.payment_method = ${p.method} OR s.payment_amount = ${p.amount}::numeric)
    LIMIT 1`);
  return rows.length > 0;
}
