import { and, eq } from "drizzle-orm";
import type { Executor } from "../db/client";
import { createRequests } from "../db/tables";
import { requestLookup } from "../modules/donors/contacts";
import { HttpProblem } from "./problem";

/** The form a new project or vendor was sent from. */
export interface CreateRequest {
  /** One per opened form (the Idempotency-Key header). Undefined: sent by a client without one. */
  key: string | undefined;
  kind: "project" | "vendor";
  userId: string;
  /** The validated body: the same key with another body is refused. */
  body: unknown;
}

export const keyReused = () =>
  new HttpProblem({
    status: 409,
    slug: "idempotency-key-reused",
    title: "Idempotency-Key already used",
    detail: "This form was already saved with other details. Check the list before entering it again.",
  });

/** The record this form already created, if any. Refuses a key used by someone else or with other details. */
export async function createdBefore(ex: Executor, request: CreateRequest): Promise<string | undefined> {
  if (!request.key) return undefined;
  const [earlier] = await ex.select().from(createRequests).where(eq(createRequests.idempotencyKey, request.key)).limit(1);
  if (!earlier?.recordId) return undefined;
  const same =
    earlier.kind === request.kind &&
    earlier.userId === request.userId &&
    Buffer.compare(Buffer.from(earlier.requestHash), requestLookup(JSON.stringify(request.body))) === 0;
  if (!same) throw keyReused();
  return earlier.recordId;
}

/**
 * Runs `create` once per form, inside the caller's transaction. A second request with the same key
 * waits here until the first one ends: it then gets the first one's record, or, when the first one
 * failed, creates it itself.
 */
export async function createOnce(tx: Executor, request: CreateRequest, create: () => Promise<string>): Promise<{ id: string; replayed: boolean }> {
  if (!request.key) return { id: await create(), replayed: false };
  const claimed = await tx
    .insert(createRequests)
    .values({
      idempotencyKey: request.key,
      kind: request.kind,
      userId: request.userId,
      requestHash: requestLookup(JSON.stringify(request.body)),
    })
    .onConflictDoNothing()
    .returning({ key: createRequests.idempotencyKey });
  if (claimed.length === 0) {
    const id = await createdBefore(tx, request);
    if (!id) throw new Error("An idempotency key was claimed without a record");
    return { id, replayed: true };
  }
  const id = await create();
  await tx
    .update(createRequests)
    .set({ recordId: id })
    .where(and(eq(createRequests.idempotencyKey, request.key), eq(createRequests.userId, request.userId)));
  return { id, replayed: false };
}
