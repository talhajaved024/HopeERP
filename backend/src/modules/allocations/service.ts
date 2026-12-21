import {
  isProjectClosed,
  type Allocation,
  type AllocationCreate,
  type AllocationListQuery,
  type AllocationUpdate,
  type Paginated,
} from "@hope/shared";
import { db } from "../../db/client";
import { withAuditTx, type Actor } from "../../db/tx";
import { toIso } from "../../lib/dates";
import { money } from "../../lib/money";
import { decodeCursor, toPage } from "../../lib/pagination";
import { forbidden, notFound, unprocessable, validationFailed } from "../../lib/problem";
import * as donationsRepo from "../donations/repository";
import * as projectsRepo from "../projects/repository";
import type { RecordScope } from "../access/scope";
import * as repo from "./repository";
import type { AllocationRow } from "./repository";

const CURSOR_SCOPE = "allocations";

function toAllocation(row: AllocationRow): Allocation {
  return { ...row, allocatedAt: toIso(row.allocatedAt) };
}

const projectClosed = () =>
  unprocessable(
    "project-closed",
    "Project is closed",
    "Completed or cancelled projects cannot receive new allocations",
    [{ path: "projectId", message: "This project is completed or cancelled" }],
  );

export async function listAllocations(query: AllocationListQuery, scope: RecordScope): Promise<Paginated<Allocation>> {
  const rows = await repo.list(db, query, decodeCursor(CURSOR_SCOPE, query.cursor), scope);
  return toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.allocatedAt, r.id], toAllocation);
}

/**
 * Links part of a donation to a project. The ceiling (allocations ≤ donation amount) is enforced
 * by the `allocations_guard` trigger, which serialises on the donation row; its check_violation
 * surfaces as 422 allocation-exceeds-donation. Rules checked here:
 *  - completed / cancelled projects cannot receive new allocations;
 *  - donation and project must share a currency (amounts are never converted implicitly).
 * A second allocation of the same donation to the same project is a 409 (unique constraint);
 * change the existing one with PATCH instead.
 */
export function createAllocation(
  input: AllocationCreate,
  actor: Actor & { id: string },
): Promise<Allocation> {
  return withAuditTx(actor, async (tx) => {
    const donation = await donationsRepo.lockById(tx, input.donationId);
    if (!donation) throw validationFailed([{ path: "donationId", message: "Donation not found" }]);
    const project = await projectsRepo.lockById(tx, input.projectId);
    if (!project) throw validationFailed([{ path: "projectId", message: "Project not found" }]);

    if (isProjectClosed(project.status)) throw projectClosed();
    if (donation.currency !== project.currency) {
      throw unprocessable(
        "currency-mismatch",
        "Currency mismatch",
        `The donation is in ${donation.currency} but the project is budgeted in ${project.currency}`,
        [{ path: "projectId", message: "Donation and project use different currencies" }],
      );
    }

    const id = await repo.insert(tx, {
      donationId: input.donationId,
      projectId: input.projectId,
      amount: input.amount,
      allocatedBy: actor.id,
    });
    const created = await repo.findById(tx, id);
    if (!created) throw new Error("Created allocation could not be read back");
    return toAllocation(created);
  });
}

/**
 * Changes the allocated amount.
 *  - Increasing counts as new money for the project, so it is refused once the project is
 *    completed or cancelled.
 *  - Reducing is refused when the project is Funded or Completed and the reduction would leave
 *    its allocations below its estimated cost: those statuses were given because the money was
 *    there (owner's rule, 29 Nov 2026). A project completed below its estimate (with a written
 *    reason) cannot lose any more. To take money out, the project is moved back first.
 *  - Reducing takes money away from a project, so it needs `allocations:reduce` (`mayReduce`); a
 *    project manager may only add (owner's rule, 21 Dec 2026).
 */
export function updateAllocation(
  id: string,
  patch: AllocationUpdate,
  actor: Actor,
  mayReduce: boolean,
): Promise<Allocation> {
  return withAuditTx(actor, async (tx) => {
    const current = await repo.lockById(tx, id);
    if (!current) throw notFound("Allocation");

    // Same lock order as createAllocation (donation, then project) so the two cannot deadlock.
    await donationsRepo.lockById(tx, current.donationId);
    const project = await projectsRepo.lockById(tx, current.projectId);
    const change = money(patch.amount).minus(current.amount);
    if (change.lessThan(0) && !mayReduce) {
      throw forbidden("You can add money to this allocation, but not lower it");
    }
    if (change.greaterThan(0)) {
      if (project && isProjectClosed(project.status)) throw projectClosed();
    }
    if (change.lessThan(0) && project && (project.status === "funded" || project.status === "completed") && project.estimatedCost) {
      const after = money(await projectsRepo.allocatedTotal(tx, project.id)).plus(change);
      if (after.lessThan(project.estimatedCost)) {
        const label = project.status === "funded" ? "Funded" : "Completed";
        const message = `This project is ${label}: its allocations cannot go below its estimated cost (${project.estimatedCost}). Move the project back to Planned or In progress first.`;
        throw unprocessable("project-needs-funds", "Project would lose its funding", message, [{ path: "amount", message }]);
      }
    }

    await repo.updateAmount(tx, id, patch.amount);
    const updated = await repo.findById(tx, id);
    if (!updated) throw new Error("Updated allocation could not be read back");
    return toAllocation(updated);
  });
}
