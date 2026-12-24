import {
  INITIAL_PROJECT_STATUSES,
  checkProjectStatus,
  projectTypesFor,
} from "@hope/shared";
import type {
  Paginated,
  Project,
  ProjectCreate,
  ProjectDetail,
  ProjectFunding,
  ProjectListQuery,
  ProjectSeries,
  ProjectUpdate,
} from "@hope/shared";
import { db } from "../../db/client";
import { audit, withAuditTx, type Actor } from "../../db/tx";
import { toIso } from "../../lib/dates";
import { decodeCursor, toPage } from "../../lib/pagination";
import { createdBefore, createOnce, type CreateRequest } from "../../lib/once";
import { assertUnchanged, notFound, unprocessable, validationFailed } from "../../lib/problem";
import { getCatalog } from "../lookups/catalog";
import { notify } from "../notifications/events";
import { assertVendorOffered } from "../vendors/service";
import { takeSerial } from "./series";
import * as repo from "./repository";
import type { ProjectRow } from "./repository";

const CURSOR_SCOPE = "projects";

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    projectCode: row.projectCode,
    projectType: row.projectType,
    title: row.title,
    vendor: row.vendorId && row.vendorCode && row.vendorName ? { id: row.vendorId, vendorCode: row.vendorCode, name: row.vendorName } : null,
    representative: row.representative,
    deploymentArea: row.deploymentArea,
    address: row.address,
    mapsUrl: row.mapsUrl,
    // Coordinates are not money: numeric(9,6) is exactly representable as a JS number.
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    estimatedCost: row.estimatedCost,
    currency: row.currency,
    status: row.status,
    progressPct: row.progressPct,
    startDate: row.startDate,
    completionDate: row.completionDate,
    completionNote: row.completionNote,
    allocated: row.allocated,
    fundingGap: row.fundingGap,
    donorCount: row.donorCount,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    revision: row.revision,
  };
}

export async function listProjects(query: ProjectListQuery): Promise<Paginated<Project>> {
  const rows = await repo.list(db, query, decodeCursor(CURSOR_SCOPE, query.cursor));
  return toPage(rows, query.limit, CURSOR_SCOPE, (r) => [r.createdAt, r.id], toProject);
}

export async function getProject(id: string): Promise<ProjectDetail> {
  const [row, familiesServed, allocatedReceived] = await Promise.all([
    repo.findById(db, id),
    repo.familiesServed(db, id),
    repo.allocatedReceived(db, id),
  ]);
  if (!row) throw notFound("Project");
  return { ...toProject(row), familiesServed, allocatedReceived };
}

export async function getFunding(id: string): Promise<ProjectFunding> {
  const row = await repo.findById(db, id);
  if (!row) throw notFound("Project");
  return {
    projectId: row.id,
    estimatedCost: row.estimatedCost,
    currency: row.currency,
    allocated: row.allocated,
    fundingGap: row.fundingGap,
    donorCount: row.donorCount,
  };
}

/**
 * A type belongs to its project (Admin → Lookups; owner's rule, 21 Dec 2026). Returns the type to
 * store, in the list's own wording (null for a project that has no types), and its serial series.
 */
async function typeForTitle(title: string, type: string | null): Promise<{ label: string | null; series: ProjectSeries | null }> {
  const fail = (message: string) => validationFailed([{ path: "projectType", message }]);
  const types = projectTypesFor(await getCatalog(), title);
  // Not in the Projects list (older records): any wording, as before.
  if (!types) {
    if (!type) throw fail("Enter a project type");
    return { label: type, series: null };
  }
  if (types.length === 0) {
    if (type) throw fail(`${title} has no project types. Leave the type empty.`);
    return { label: null, series: null };
  }
  if (!type) throw fail("Choose a project type");
  const match = types.find((t) => t.label.toLowerCase() === type.toLowerCase());
  if (!match) throw fail(`Choose one of the types of ${title}`);
  return { label: match.label, series: match.serialSeries };
}

/** The code (a serial such as `FH00178-026`, or `HP-YYYY-NNNN`) is given inside the same transaction.
 * One project per opened form (`idempotencyKey`), so a form sent twice uses one serial number. */
export async function createProject(
  input: ProjectCreate,
  actor: Actor & { id: string },
  idempotencyKey?: string,
): Promise<{ project: Project; replayed: boolean }> {
  const request: CreateRequest = { key: idempotencyKey, kind: "project", userId: actor.id, body: input };
  // Before the checks: the form may be sent again after the type or vendor was switched off.
  const earlier = await createdBefore(db, request);
  if (earlier) return { project: await getProject(earlier), replayed: true };
  // Nothing can be allocated to a project that does not exist yet, so it cannot start out
  // funded, in progress or completed (see checkProjectStatus).
  if (!INITIAL_PROJECT_STATUSES.includes(input.status)) {
    throw validationFailed([
      { path: "status", message: "A new project starts as Planned. It can move on once donations are allocated to it." },
    ]);
  }
  const type = await typeForTitle(input.title, input.projectType ?? null);
  return withAuditTx(actor, async (tx) => {
    const { id, replayed } = await createOnce(tx, request, async () => {
      if (input.vendorId) await assertVendorOffered(tx, input.vendorId);
      const serial = type.series ? { series: type.series, ...(await takeSerial(tx, type.series)) } : null;
      return repo.insert(tx, { ...input, projectType: type.label ?? undefined }, actor.id, serial);
    });
    const created = await repo.findById(tx, id);
    if (!created) throw new Error("Created project could not be read back");
    if (replayed) return { project: toProject(created), replayed };
    await notify(tx, {
      kind: "project_created",
      actorId: actor.id,
      entity: { type: "project", id },
      summary: { subject: created.title, code: created.projectCode },
    });
    return { project: toProject(created), replayed };
  });
}

/**
 * Rules checked against the stored row:
 *  - the type is one of the project's types (`typeForTitle`), checked when the title or type
 *    changes: a project whose type was moved or switched off since can still be edited;
 *  - a project with a serial stays in its series (H, M or Solar): its number counts there. A project
 *    with an HP code keeps that code whatever its type becomes;
 *  - a newly chosen vendor must be switched on; the current one may stay after it is switched off;
 *  - latitude and longitude are set together or not at all;
 *  - the completion date cannot precede the start date;
 *  - a completed project always has a completion date (today, when none is given);
 *  - the currency cannot change once donations are allocated (no implicit conversion);
 *  - a change of status must pass the funding checks of `checkProjectStatus` (shared): funded
 *    and completed need an estimated cost, in progress and completed need allocations, and
 *    completing with less allocated than the estimate needs a written reason, which is stored
 *    on the project and in the audit log.
 */
export async function updateProject(id: string, patch: ProjectUpdate, actor: Actor): Promise<Project> {
  return withAuditTx(actor, async (tx) => {
    const current = await repo.lockById(tx, id);
    if (!current) throw notFound("Project");
    assertUnchanged("project", patch.expectedRevision, current.revision);

    const title = patch.title ?? current.title;
    let projectType = patch.projectType !== undefined ? patch.projectType : current.projectType;
    if (title !== current.title || projectType !== current.projectType) {
      const type = await typeForTitle(title, projectType);
      if (current.serialSeries && type.series !== current.serialSeries) {
        throw validationFailed([
          { path: "projectType", message: `${current.projectCode} is numbered in the F${current.serialSeries} series, so its type must stay in that series` },
        ]);
      }
      projectType = type.label;
    }

    if (patch.vendorId && patch.vendorId !== current.vendorId) await assertVendorOffered(tx, patch.vendorId);

    const latitude = patch.latitude !== undefined ? patch.latitude : current.latitude;
    const longitude = patch.longitude !== undefined ? patch.longitude : current.longitude;
    if ((latitude === null) !== (longitude === null)) {
      throw validationFailed([
        { path: "longitude", message: "Enter both latitude and longitude, or neither" },
      ]);
    }

    const status = patch.status ?? current.status;
    const startDate = patch.startDate !== undefined ? patch.startDate : current.startDate;
    const completionDate =
      patch.completionDate !== undefined ? patch.completionDate : current.completionDate;

    // Left empty while it is being completed: today's date (completeToday below), as the form says.
    if (status === "completed" && current.status === "completed" && patch.completionDate === null) {
      throw validationFailed([
        { path: "completionDate", message: "A completed project needs a completion date" },
      ]);
    }
    if (startDate && completionDate && completionDate < startDate) {
      throw validationFailed([
        { path: "completionDate", message: "Completion date cannot be before the start date" },
      ]);
    }
    if (
      patch.currency !== undefined &&
      patch.currency !== current.currency &&
      (await repo.hasAllocations(tx, id))
    ) {
      throw validationFailed([
        {
          path: "currency",
          message: "The currency cannot change once donations are allocated to this project",
        },
      ]);
    }

    // Funding checks apply at the moment the status changes, against the figures as they will
    // be after this update (the estimate may be part of the same request).
    let completionNote: string | null | undefined;
    if (status !== current.status) {
      const estimatedCost = patch.estimatedCost !== undefined ? patch.estimatedCost : current.estimatedCost;
      const allocated = await repo.allocatedTotal(tx, id);
      const check = checkProjectStatus(status, { estimatedCost, allocated });
      if (!check.ok) throw validationFailed([{ path: check.field, message: check.message }], check.message);
      if (check.shortfall !== null) {
        if (!patch.completionReason) {
          throw unprocessable(
            "completion-reason-required",
            "A reason is needed",
            `The donations allocated to this project (${current.currency} ${allocated}) are less than its estimated cost (${current.currency} ${estimatedCost ?? "0.00"}). Say why it is being completed anyway.`,
            [{ path: "completionReason", message: "Say why the project is being completed with less allocated than its estimated cost" }],
          );
        }
        completionNote = patch.completionReason;
        await audit(tx, {
          action: "PROJECT_COMPLETED_UNDERFUNDED",
          actorId: actor.id,
          ip: actor.ip,
          tableName: "projects",
          recordId: id,
          data: { estimatedCost, allocated, shortfall: check.shortfall, currency: current.currency, reason: patch.completionReason },
        });
      } else {
        // Fully funded, or no longer completed: an earlier reason no longer describes the project.
        completionNote = null;
      }
    }

    const becomesCompleted = status === "completed" && current.status !== "completed";
    const { completionReason: _reason, ...columns } = patch;
    await repo.update(tx, id, {
      ...columns,
      ...(projectType !== current.projectType ? { projectType } : {}),
      ...(completionNote !== undefined ? { completionNote } : {}),
      completeToday: status === "completed" && completionDate === null,
      // Dragging a card to "Completed" finishes the progress bar unless a value was sent.
      ...(becomesCompleted && patch.progressPct === undefined ? { progressPct: 100 } : {}),
    });

    const updated = await repo.findById(tx, id);
    if (!updated) throw new Error("Updated project could not be read back");
    return toProject(updated);
  });
}
