import { isProjectClosed, projectTypesFor } from "@hope/shared";
import type {
  Donation,
  DonationCreate,
  DonationDetail,
  DonationListQuery,
  DonationUpdate,
  Paginated,
} from "@hope/shared";
import { db } from "../../db/client";
import { withAuditTx, type Actor } from "../../db/tx";
import { longDate, toIso } from "../../lib/dates";
import { isLessThan, money, subtractMoney } from "../../lib/money";
import { assertPayable } from "../payments/service";
import { decodeCursor, toPage } from "../../lib/pagination";
import { assertUnchanged, notFound, possibleDuplicate, unprocessable, validationFailed } from "../../lib/problem";
import type { Executor } from "../../db/client";
import * as allocationsRepo from "../allocations/repository";
import { getCatalog } from "../lookups/catalog";
import * as projectsRepo from "../projects/repository";
import * as campaignsRepo from "../campaigns/repository";
import * as donorsRepo from "../donors/repository";
import * as paymentsRepo from "../payments/repository";
import { toPayment } from "../payments/mapper";
import { notify } from "../notifications/events";
import type { RecordScope } from "../access/scope";
import { discardFiles, insertProof, publishProof, type PublishedProof } from "../donation-proofs/files";
import * as repo from "./repository";
import type { DonationRow } from "./repository";

const CURSOR_SCOPE = "donations";

/**
 * `viewerIsSuper`: a super admin's name is shown only to a super admin (they are invisible to
 * everyone else), so by default the Representative of a donation they recorded is left out.
 */
export function toDonation(row: DonationRow, viewerIsSuper = false): Donation {
  return {
    id: row.id,
    recordNo: row.recordNo,
    donorId: row.donorId,
    donorName: row.donorName,
    donorCode: row.donorCode,
    campaignId: row.campaignId,
    campaignName: row.campaignName,
    donationDate: row.donationDate,
    amount: row.amount,
    currency: row.currency,
    amountPaid: row.amountPaid,
    amountRemaining: subtractMoney(row.amount, row.amountPaid),
    amountAllocated: row.amountAllocated,
    amountUnallocated: subtractMoney(row.amount, row.amountAllocated),
    status: row.status,
    purpose: row.purpose,
    beneficiaryName: row.beneficiaryName,
    notes: row.notes,
    paymentMode: row.paymentMode === "full" || row.paymentMode === "installment" ? row.paymentMode : null,
    source: row.source,
    sourceLabel: row.sourceLabel,
    referenceCode: row.referenceCode,
    receivedVia: row.receivedVia,
    projectNameCode: row.projectNameCode,
    projectNameLabel: row.projectNameLabel,
    projectTypeCode: row.projectTypeCode,
    projectTypeLabel: row.projectTypeLabel,
    projects: row.projects,
    paidVia: row.paidVia,
    receiptNo: row.receiptNo,
    proofCount: row.proofCount,
    recordedBy: row.recordedBySuper && !viewerIsSuper ? null : row.recordedByName,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    revision: row.revision,
  };
}

export async function listDonations(query: DonationListQuery, scope: RecordScope, viewerIsSuper = false): Promise<Paginated<Donation>> {
  const rows = await repo.list(db, query, decodeCursor(CURSOR_SCOPE, query.cursor), scope);
  return toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.donationDate, r.id], (row) => toDonation(row, viewerIsSuper));
}

export async function getDonation(id: string, viewerIsSuper = false): Promise<DonationDetail> {
  const row = await repo.findById(db, id);
  if (!row) throw notFound("Donation");
  const paymentRows = await paymentsRepo.listByDonation(db, id);
  return { ...toDonation(row, viewerIsSuper), payments: paymentRows.map(toPayment) };
}

/** A source must be one an administrator has switched on (Admin → Lookups). */
async function assertSource(code: string | null | undefined): Promise<void> {
  if (!code) return;
  if (!(await getCatalog()).donationSources.some((s) => s.code === code)) {
    throw validationFailed([{ path: "source", message: "Choose a source from the list" }]);
  }
}

/**
 * Payment mode says how the donation is being paid, so it must agree with the money recorded
 * with it (owner's rule, 29 Nov 2026):
 *   full         a first payment equal to the donation;
 *   installment  a first payment smaller than the donation.
 * A donation saved with no payment (a pledge) has no payment mode yet.
 */
export function assertPaymentMode(input: Pick<DonationCreate, "amount" | "paymentMode" | "payment">): void {
  if (!input.paymentMode) return;
  const fail = (message: string) => validationFailed([{ path: "paymentMode", message }]);
  if (!input.payment) {
    throw fail("A payment mode needs a first payment. Record the payment, or leave the payment mode empty for a pledge.");
  }
  const paid = money(input.payment.amount);
  const total = money(input.amount);
  if (input.paymentMode === "full" && !paid.equals(total)) {
    throw fail("Full payment means the first payment equals the donation. Choose Installment for a part payment.");
  }
  if (input.paymentMode === "installment" && !paid.lessThan(total)) {
    throw fail("Installment means part of the donation is paid now. Choose Full payment when all of it is paid.");
  }
}

/** The project name and type a donation is for, in the lists' wording. */
interface ProjectChoice {
  name: string;
  type: string | null;
}

/** A type belongs to its project, and is required when the project has types (as on the project form). */
export async function projectChoice(nameCode: string | null, typeCode: string | null): Promise<ProjectChoice | null> {
  const fail = (path: string, message: string) => validationFailed([{ path, message }]);
  if (!nameCode) {
    if (typeCode) throw fail("projectNameCode", "Choose the project first");
    return null;
  }
  const catalog = await getCatalog();
  const name = catalog.projectNames.find((p) => p.code === nameCode);
  if (!name) throw fail("projectNameCode", "Choose a project from the list");
  const types = projectTypesFor(catalog, name.label) ?? [];
  if (!typeCode) {
    if (types.length > 0) throw fail("projectTypeCode", "Choose a project type");
    return { name: name.label, type: null };
  }
  const type = types.find((t) => t.code === typeCode);
  if (!type) throw fail("projectTypeCode", types.length > 0 ? `Choose one of the types of ${name.label}` : `${name.label} has no project types`);
  return { name: name.label, type: type.label };
}

/**
 * The form's Project field: the whole donation goes to that project, in the donation's own
 * transaction. The same rules as an allocation made on the Allocations screen.
 */
async function allocateWhole(tx: Executor, donationId: string, projectId: string, amount: string, currency: string, actorId: string, choice: ProjectChoice | null): Promise<void> {
  const project = await projectsRepo.lockById(tx, projectId);
  if (!project) throw validationFailed([{ path: "projectId", message: "Project not found" }]);
  const same = (a: string | null, b: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
  if (choice && !(same(project.title, choice.name) && same(project.projectType, choice.type))) {
    throw validationFailed([{ path: "projectId", message: `Choose a ${[choice.name, choice.type].filter(Boolean).join(", ")} project` }]);
  }
  if (isProjectClosed(project.status)) {
    throw unprocessable("project-closed", "Project is closed", "Completed or cancelled projects cannot receive new allocations", [
      { path: "projectId", message: "This project is completed or cancelled" },
    ]);
  }
  if (project.currency !== currency) {
    throw unprocessable("currency-mismatch", "Currency mismatch", `The donation is in ${currency} but the project is budgeted in ${project.currency}`, [
      { path: "projectId", message: "Donation and project use different currencies" },
    ]);
  }
  await allocationsRepo.insert(tx, { donationId, projectId, amount, allocatedBy: actorId });
}

export interface CreateDonationResult {
  donation: Donation;
  /** True when the Idempotency-Key was seen before and the original donation is returned. */
  replayed: boolean;
}

/**
 * Two people may enter the same donation (owner's rule, 21 Dec 2026: ask, never block). The donor is
 * locked first, so of two forms saved at the same moment the second one is asked. The answer names
 * record numbers only: the other donation may belong to someone whose records the reader can't see.
 */
async function warnIfRecorded(tx: Executor, input: DonationCreate): Promise<void> {
  await donorsRepo.lockForNewDonation(tx, input.donorId);
  const records = await repo.sameDetails(tx, input);
  if (records.length === 0) return;
  throw possibleDuplicate(
    `This donor already has a donation of ${input.currency} ${input.amount} dated ${longDate(input.donationDate)}: Record No ${records.join(", ")}.`,
  );
}

/**
 * Records a donation, its first payment and its allocation inside the caller's transaction, with every
 * rule a new donation must satisfy. Also used when a donor's submission is accepted.
 */
export async function insertDonation(tx: Executor, input: DonationCreate, idempotencyKey: string, actor: Actor & { id: string }, ownerId: string): Promise<DonationRow> {
  if (!(await donorsRepo.findActiveById(tx, input.donorId))) throw notFound("Donor");
  if (input.warnIfDuplicate) await warnIfRecorded(tx, input);
  if (input.campaignId && !(await campaignsRepo.findById(tx, input.campaignId))) {
    throw validationFailed([{ path: "campaignId", message: "Campaign not found" }]);
  }

  await assertSource(input.source);
  assertPaymentMode(input);
  if (input.payment) await assertPayable(input.payment, "payment.");

  const choice = await projectChoice(input.projectNameCode ?? null, input.projectTypeCode ?? null);

  const id = await repo.insert(tx, input, idempotencyKey, ownerId);
  // An overpayment makes the payments trigger raise check_violation → 422, rolling back both.
  if (input.payment) await paymentsRepo.insert(tx, id, input.payment, actor.id);
  if (input.projectId) await allocateWhole(tx, id, input.projectId, input.amount, input.currency, actor.id, choice);

  const created = await repo.findById(tx, id);
  if (!created) throw new Error("Created donation could not be read back");
  await notify(tx, {
    kind: "donation_created",
    actorId: actor.id,
    entity: { type: "donation", id },
    summary: { subject: created.donorName, code: created.donorCode, amount: created.amount, currency: created.currency },
  });
  return created;
}

/**
 * Atomic and idempotent: donation plus optional first payment commit together or not at all,
 * and a repeated Idempotency-Key returns the donation created the first time.
 */
export async function createDonation(
  input: DonationCreate,
  idempotencyKey: string,
  actor: Actor & { id: string },
  /** Who the donation belongs to: the signed-in user, or the viewed user inside a view. */
  ownerId: string,
  viewerIsSuper = false,
): Promise<CreateDonationResult> {
  /** The donation this key already recorded. A key is only ever replayed to the person it was first used for. */
  const replay = async (ex: Executor): Promise<CreateDonationResult | undefined> => {
    const existing = await repo.findByIdempotencyKey(ex, idempotencyKey);
    if (!existing) return undefined;
    if (existing.createdBy !== ownerId) throw notFound("Donation");
    return { donation: toDonation(existing, viewerIsSuper), replayed: true };
  };
  // Looked up before the file too: a repeated request's upload was used up by the first one.
  const earlier = await replay(db);
  if (earlier) return earlier;
  let proof: PublishedProof | null = null;
  try {
    if (input.proofKey) proof = await publishProof(input.proofKey);
    const donation = await withAuditTx(actor, async (tx) => {
      const created = await insertDonation(tx, input, idempotencyKey, actor, ownerId);
      if (proof) await insertProof(tx, created.id, proof, actor.id);
      return { ...created, proofCount: proof ? 1 : 0 };
    });
    if (input.proofKey) await discardFiles([input.proofKey]);
    return { donation: toDonation(donation, viewerIsSuper), replayed: false };
  } catch (err) {
    if (proof) await discardFiles([proof.key]);
    // Two concurrent requests with the same key can both miss the lookup. The slower one, refused by
    // the unique index or left without its upload, returns the donation of the first.
    const winner = await replay(db);
    if (winner) return winner;
    throw err;
  }
}

export async function updateDonation(
  id: string,
  patch: DonationUpdate,
  actor: Actor,
  viewerIsSuper = false,
): Promise<Donation> {
  return withAuditTx(actor, async (tx) => {
    const current = await repo.lockById(tx, id);
    if (!current) throw notFound("Donation");
    assertUnchanged("donation", patch.expectedRevision, current.revision);

    if (patch.amount !== undefined) {
      if (isLessThan(patch.amount, current.amountPaid)) {
        throw validationFailed([
          {
            path: "amount",
            message: `Amount cannot be less than the amount already paid (${current.amountPaid})`,
          },
        ]);
      }
      const allocated = await repo.allocatedTotal(tx, id);
      if (isLessThan(patch.amount, allocated)) {
        throw validationFailed([
          {
            path: "amount",
            message: `Amount cannot be less than the amount already allocated (${allocated})`,
          },
        ]);
      }
    }
    if (patch.campaignId && !(await campaignsRepo.findById(tx, patch.campaignId))) {
      throw validationFailed([{ path: "campaignId", message: "Campaign not found" }]);
    }
    await assertSource(patch.source);
    // "Full payment" can only be said of a donation that is paid in full (after this change).
    if (patch.paymentMode === "full" && isLessThan(current.amountPaid, patch.amount ?? current.amount)) {
      throw validationFailed([{ path: "paymentMode", message: "This donation is not paid in full yet, so it cannot be marked Full payment" }]);
    }

    // Checked only when it changes, so a donation whose type was switched off since can still be edited.
    const name = patch.projectNameCode !== undefined ? patch.projectNameCode : current.projectNameCode;
    const type = name === null && patch.projectTypeCode === undefined ? null : patch.projectTypeCode !== undefined ? patch.projectTypeCode : current.projectTypeCode;
    const choiceChanged = name !== current.projectNameCode || type !== current.projectTypeCode;
    if (choiceChanged) await projectChoice(name, type);

    await repo.update(tx, id, { ...patch, ...(choiceChanged ? { projectNameCode: name, projectTypeCode: type } : {}) });
    const updated = await repo.findById(tx, id);
    if (!updated) throw new Error("Updated donation could not be read back");
    return toDonation(updated, viewerIsSuper);
  });
}
