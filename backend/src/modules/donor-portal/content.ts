import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import {
  DONOR_JOURNEY_STEPS,
  type DonorCompletionReport,
  type DonorDonation,
  type DonorDonationDetail,
  type DonorJourney,
  type DonorJourneyEvent,
  type DonorJourneyStep,
  type DonorJourneyStepKey,
  type DonorMediaItem,
  type DonorProject,
  type DonorReceipt,
  type DonorStatusLabel,
  type ImageStage,
  type MediaKind,
  type ProjectStatus,
} from "@hope/shared";
import { db } from "../../db/client";
import {
  campaigns,
  completionReports,
  donationAllocations,
  donationMedia,
  donations,
  payments,
  projectImages,
  projectVideos,
  projectStatusHistory,
  projects,
  receipts,
} from "../../db/tables";
import { audit } from "../../db/tx";
import { toIso } from "../../lib/dates";
import { subtractMoney } from "../../lib/money";
import { conflict, notFound } from "../../lib/problem";
import { getStorage, isStorageConfigured } from "../../lib/storage";
import { variantKeys } from "../images/service";
import { getCatalog, type Catalog } from "../lookups/catalog";

/**
 * Everything a donor can read. Every query starts from `donor_id = <the signed-in donor>`: a
 * record that belongs to someone else is "not found", never "forbidden". Deliberately left out:
 * other donors, project budgets and funding totals, beneficiaries, staff names and notes.
 */
const MAX_DONATIONS = 200;
/** Long enough to watch a video or leave the page open; the bucket itself stays private. */
const MEDIA_URL_SECONDS = 60 * 60;
const RECEIPT_URL_SECONDS = 60;
/** The order photos of a project are shown in: the result first. */
const STAGE_ORDER: Record<ImageStage, number> = { after: 0, during: 1, before: 2 };

const prettify = (code: string) => code.charAt(0).toUpperCase() + code.slice(1).replace(/_/g, " ");

/** Wording and tone of a status, from the database (the same labels staff see). */
function labelOf(
  catalog: Catalog,
  kind: "payment_status" | "project_status" | "image_stage" | "donor_journey_step",
  code: string,
): DonorStatusLabel {
  const found = catalog.statuses[kind]?.find((option) => option.code === code);
  return { label: found?.label ?? prettify(code), tone: found?.tone ?? "neutral" };
}

interface MediaRow {
  id: string;
  kind: MediaKind;
  storageKey: string;
  /** The still picture of a project video. */
  posterKey?: string;
  mimeType: string;
  caption: string | null;
  widthPx: number | null;
  heightPx: number | null;
  createdAt: string;
  source: "donation" | "project";
  /** The donation (source "donation") or the project (source "project") it belongs to. */
  ownerId: string;
  stage: ImageStage | null;
}

async function donationRows(donorId: string, donationId?: string) {
  return db
    .select({
      id: donations.id,
      donationDate: donations.donationDate,
      amount: donations.amount,
      amountPaid: donations.amountPaid,
      currency: donations.currency,
      status: donations.status,
      purpose: donations.purpose,
      campaignName: campaigns.name,
    })
    .from(donations)
    .leftJoin(campaigns, eq(campaigns.id, donations.campaignId))
    .where(and(eq(donations.donorId, donorId), donationId ? eq(donations.id, donationId) : undefined))
    .orderBy(desc(donations.donationDate), desc(donations.id))
    .limit(MAX_DONATIONS);
}

async function projectsByDonation(donationIds: string[], catalog: Catalog): Promise<Map<string, DonorProject[]>> {
  const byDonation = new Map<string, DonorProject[]>();
  if (donationIds.length === 0) return byDonation;
  const rows = await db
    .select({
      donationId: donationAllocations.donationId,
      amount: donationAllocations.amount,
      currency: donations.currency,
      id: projects.id,
      projectCode: projects.projectCode,
      title: projects.title,
      projectType: projects.projectType,
      deploymentArea: projects.deploymentArea,
      status: projects.status,
      progressPct: projects.progressPct,
      startDate: projects.startDate,
      completionDate: projects.completionDate,
    })
    .from(donationAllocations)
    .innerJoin(donations, eq(donations.id, donationAllocations.donationId))
    .innerJoin(projects, eq(projects.id, donationAllocations.projectId))
    .where(inArray(donationAllocations.donationId, donationIds))
    .orderBy(asc(donationAllocations.allocatedAt));
  for (const { donationId, ...project } of rows) {
    const labelled = { ...project, statusLabel: labelOf(catalog, "project_status", project.status) };
    byDonation.set(donationId, [...(byDonation.get(donationId) ?? []), labelled]);
  }
  return byDonation;
}

async function mediaRows(donationIds: string[], projectIds: string[]): Promise<MediaRow[]> {
  const own =
    donationIds.length === 0
      ? []
      : await db
          .select()
          .from(donationMedia)
          .where(inArray(donationMedia.donationId, donationIds))
          .orderBy(asc(donationMedia.sortOrder), asc(donationMedia.createdAt));
  const ofProjects =
    projectIds.length === 0
      ? []
      : await db
          .select()
          .from(projectImages)
          .where(inArray(projectImages.projectId, projectIds))
          .orderBy(asc(projectImages.sortOrder), asc(projectImages.createdAt));
  const videos =
    projectIds.length === 0
      ? []
      : await db
          .select()
          .from(projectVideos)
          .where(inArray(projectVideos.projectId, projectIds))
          .orderBy(asc(projectVideos.sortOrder), asc(projectVideos.createdAt));
  return [
    ...own.map(
      (m): MediaRow => ({
        id: m.id,
        kind: m.kind === "video" ? "video" : "image",
        storageKey: m.storageKey,
        mimeType: m.mimeType,
        caption: m.caption,
        widthPx: m.widthPx,
        heightPx: m.heightPx,
        createdAt: m.createdAt,
        source: "donation",
        ownerId: m.donationId,
        stage: null,
      }),
    ),
    ...ofProjects
      .map(
        (p): MediaRow => ({
          id: p.id,
          kind: "image",
          storageKey: p.storageKey,
          mimeType: p.mimeType,
          caption: p.caption,
          widthPx: p.widthPx,
          heightPx: p.heightPx,
          createdAt: p.createdAt,
          source: "project",
          ownerId: p.projectId,
          stage: p.stage,
        }),
      )
      .concat(
        videos.map((v) => ({
          id: v.id,
          kind: "video",
          storageKey: v.storageKey,
          posterKey: v.posterKey,
          mimeType: "video/mp4",
          caption: v.caption,
          widthPx: v.widthPx,
          heightPx: v.heightPx,
          createdAt: v.createdAt,
          source: "project",
          ownerId: v.projectId,
          stage: v.stage,
        })),
      )
      .sort((a, b) => STAGE_ORDER[a.stage ?? "before"] - STAGE_ORDER[b.stage ?? "before"]),
  ];
}

const sign = (key: string) => getStorage().signedGetUrl(key, MEDIA_URL_SECONDS);

/** What this donation's donor may see: its own media first, then photos of the projects it funds. */
function mediaOf(donationId: string, projectList: DonorProject[], all: MediaRow[]): MediaRow[] {
  const projectIds = new Set(projectList.map((p) => p.id));
  return all.filter((m) => (m.source === "donation" ? m.ownerId === donationId : projectIds.has(m.ownerId)));
}

function toDonation(
  row: Awaited<ReturnType<typeof donationRows>>[number],
  projectList: DonorProject[],
  media: MediaRow[],
  coverUrl: string | null,
  catalog: Catalog,
  currentStep: DonorJourneyStep,
): DonorDonation {
  return {
    id: row.id,
    donationDate: row.donationDate,
    amount: row.amount,
    amountPaid: row.amountPaid,
    amountRemaining: subtractMoney(row.amount, row.amountPaid),
    currency: row.currency,
    status: row.status,
    statusLabel: labelOf(catalog, "payment_status", row.status),
    purpose: row.purpose,
    campaignName: row.campaignName,
    projects: projectList,
    mediaCount: media.length,
    coverUrl,
    currentStep,
  };
}

// ---------- The donation's journey: from the gift to the finished project ----------

const earliest = (values: (string | null | undefined)[]) =>
  values.filter((v): v is string => Boolean(v)).sort()[0] ?? null;
const latest = (values: string[]) => [...values].sort().at(-1) ?? null;
/** Statuses that mean work has started on a project. */
const WORK_STARTED: readonly ProjectStatus[] = ["in_progress", "completed"];

interface JourneyData {
  payments: { donationId: string; paymentDate: string; amount: string; method: string }[];
  receipts: { donationId: string; issuedOn: string; receiptNo: string }[];
  allocations: { donationId: string; projectId: string; amount: string; allocatedAt: string }[];
  history: { projectId: string; status: ProjectStatus; changedAt: string }[];
  reports: { projectId: string; reportNo: string; generatedAt: string }[];
}

/** Everything the journeys of these donations need, in a few queries. Reversed payments and voided receipts are left out. */
async function journeyData(donationIds: string[], projectIds: string[]): Promise<JourneyData> {
  if (donationIds.length === 0) return { payments: [], receipts: [], allocations: [], history: [], reports: [] };
  const [paymentRows, receiptRows, allocationRows, historyRows, reportRows] = await Promise.all([
    db
      .select({ donationId: payments.donationId, paymentDate: payments.paymentDate, amount: payments.amount, method: payments.method })
      .from(payments)
      .where(and(inArray(payments.donationId, donationIds), eq(payments.isReversed, false)))
      .orderBy(asc(payments.paymentDate), asc(payments.createdAt)),
    db
      .select({ donationId: receipts.donationId, issuedOn: receipts.issuedOn, receiptNo: receipts.receiptNo })
      .from(receipts)
      .where(and(inArray(receipts.donationId, donationIds), ne(receipts.status, "voided")))
      .orderBy(asc(receipts.createdAt)),
    db
      .select({
        donationId: donationAllocations.donationId,
        projectId: donationAllocations.projectId,
        amount: donationAllocations.amount,
        allocatedAt: donationAllocations.allocatedAt,
      })
      .from(donationAllocations)
      .where(inArray(donationAllocations.donationId, donationIds))
      .orderBy(asc(donationAllocations.allocatedAt)),
    projectIds.length === 0
      ? []
      : db
          .select({ projectId: projectStatusHistory.projectId, status: projectStatusHistory.status, changedAt: projectStatusHistory.changedAt })
          .from(projectStatusHistory)
          .where(inArray(projectStatusHistory.projectId, projectIds))
          .orderBy(asc(projectStatusHistory.changedAt), asc(projectStatusHistory.id)),
    projectIds.length === 0
      ? []
      : db
          .select({ projectId: completionReports.projectId, reportNo: completionReports.reportNo, generatedAt: completionReports.generatedAt })
          .from(completionReports)
          // Only once the donors' copy (without other donors' names) is stored.
          .where(and(inArray(completionReports.projectId, projectIds), isNotNull(completionReports.donorSha256))),
  ]);
  return {
    payments: paymentRows,
    receipts: receiptRows,
    allocations: allocationRows.map((a) => ({ ...a, allocatedAt: toIso(a.allocatedAt) })),
    history: historyRows.map((h) => ({ ...h, changedAt: toIso(h.changedAt) })),
    reports: reportRows.map((r) => ({ ...r, generatedAt: toIso(r.generatedAt) })),
  };
}

function journeySteps(
  row: { id: string; donationDate: string },
  projectList: DonorProject[],
  data: JourneyData,
  catalog: Catalog,
): DonorJourneyStep[] {
  const allocations = data.allocations.filter((a) => a.donationId === row.id);
  /** When each funded project's history counts from: this donation's first allocation to it. */
  const since = new Map<string, string>();
  for (const a of allocations) if (!since.has(a.projectId)) since.set(a.projectId, a.allocatedAt);
  const historyOf = (projectId: string) =>
    data.history.filter((h) => h.projectId === projectId && h.changedAt >= (since.get(projectId) ?? ""));

  // A project already under way or completed when this donation joined it counts from the allocation.
  const firstReached = (projectId: string, statuses: readonly ProjectStatus[]) => {
    const project = projectList.find((p) => p.id === projectId);
    const entry = historyOf(projectId).find((h) => statuses.includes(h.status));
    if (entry) return entry.changedAt;
    return project && statuses.includes(project.status) ? (since.get(projectId) ?? null) : null;
  };
  const projectIds = [...since.keys()];
  const completedAt = projectIds.map((id) => firstReached(id, ["completed"]));
  const allCompleted =
    projectIds.length > 0 &&
    projectList.filter((p) => since.has(p.id)).every((p) => p.status === "completed") &&
    completedAt.every((v) => v !== null);

  const reached: Record<DonorJourneyStepKey, string | null> = {
    recorded: row.donationDate,
    paid: earliest(data.payments.filter((p) => p.donationId === row.id).map((p) => p.paymentDate)),
    allocated: allocations[0]?.allocatedAt ?? null,
    in_progress: earliest(projectIds.map((id) => firstReached(id, WORK_STARTED))),
    completed: allCompleted ? latest(completedAt as string[]) : null,
  };
  return DONOR_JOURNEY_STEPS.map((key) => ({ key, label: labelOf(catalog, "donor_journey_step", key).label, reachedAt: reached[key] }));
}

/** The last step reached (the first step is always reached: the donation was recorded). */
const currentStepOf = (steps: DonorJourneyStep[]): DonorJourneyStep =>
  [...steps].reverse().find((step) => step.reachedAt !== null) ?? (steps[0] as DonorJourneyStep);

/** The day part of an ISO time, for grouping photos added on one day. */
const dayOf = (iso: string) => iso.slice(0, 10);

function journeyEvents(
  row: { id: string; donationDate: string; amount: string; currency: string },
  projectList: DonorProject[],
  media: MediaRow[],
  data: JourneyData,
  catalog: Catalog,
): DonorJourneyEvent[] {
  const title = (projectId: string) => projectList.find((p) => p.id === projectId)?.title ?? "";
  const allocations = data.allocations.filter((a) => a.donationId === row.id);
  const since = new Map<string, string>();
  for (const a of allocations) if (!since.has(a.projectId)) since.set(a.projectId, a.allocatedAt);
  const methodLabel = (code: string) => catalog.paymentMethods.find((m) => m.code === code)?.label ?? prettify(code);

  const events: DonorJourneyEvent[] = [{ type: "donation_recorded", at: row.donationDate, amount: row.amount, currency: row.currency }];
  for (const p of data.payments.filter((x) => x.donationId === row.id)) {
    events.push({ type: "payment_received", at: p.paymentDate, amount: p.amount, currency: row.currency, paidVia: methodLabel(p.method) });
  }
  for (const r of data.receipts.filter((x) => x.donationId === row.id)) {
    events.push({ type: "receipt_issued", at: r.issuedOn, receiptNo: r.receiptNo });
  }
  for (const a of allocations) {
    events.push({ type: "allocated", at: a.allocatedAt, projectId: a.projectId, projectTitle: title(a.projectId), amount: a.amount, currency: row.currency });
  }
  for (const h of data.history) {
    const from = since.get(h.projectId);
    // Only what happened to the project after this donation was assigned to it.
    if (!from || h.changedAt < from) continue;
    events.push({
      type: "project_status",
      at: h.changedAt,
      projectId: h.projectId,
      projectTitle: title(h.projectId),
      status: h.status,
      statusLabel: labelOf(catalog, "project_status", h.status),
    });
  }
  // Photos and videos, one entry per day (and per project and stage).
  const groups = new Map<string, Extract<DonorJourneyEvent, { type: "media_added" }>>();
  for (const m of media) {
    const createdAt = toIso(m.createdAt);
    const projectId = m.source === "project" ? m.ownerId : null;
    const key = [dayOf(createdAt), projectId ?? "-", m.stage ?? "-"].join("|");
    const group = groups.get(key) ?? {
      type: "media_added" as const,
      at: createdAt,
      projectId,
      projectTitle: projectId ? title(projectId) : null,
      stage: m.stage,
      stageLabel: m.stage ? labelOf(catalog, "image_stage", m.stage).label : null,
      photos: 0,
      videos: 0,
    };
    if (m.kind === "video") group.videos += 1;
    else group.photos += 1;
    if (createdAt < group.at) group.at = createdAt;
    groups.set(key, group);
  }
  events.push(...groups.values());
  for (const r of data.reports.filter((x) => since.has(x.projectId))) {
    events.push({ type: "completion_report", at: r.generatedAt, projectId: r.projectId, projectTitle: title(r.projectId), reportNo: r.reportNo });
  }
  // Oldest first; on the same moment, in the order things happen.
  const order: DonorJourneyEvent["type"][] = [
    "donation_recorded",
    "payment_received",
    "receipt_issued",
    "allocated",
    "project_status",
    "media_added",
    "completion_report",
  ];
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => (a.event.at === b.event.at ? order.indexOf(a.event.type) - order.indexOf(b.event.type) || a.index - b.index : a.event.at < b.event.at ? -1 : 1))
    .map(({ event }) => event);
}

function completionReportsOf(donationId: string, projectList: DonorProject[], data: JourneyData): DonorCompletionReport[] {
  const funded = new Set(data.allocations.filter((a) => a.donationId === donationId).map((a) => a.projectId));
  return data.reports
    .filter((r) => funded.has(r.projectId))
    .map((r) => ({ projectId: r.projectId, projectTitle: projectList.find((p) => p.id === r.projectId)?.title ?? "", reportNo: r.reportNo, generatedAt: r.generatedAt }));
}

export async function listDonations(donorId: string): Promise<{ data: DonorDonation[] }> {
  const catalog = await getCatalog();
  const rows = await donationRows(donorId);
  const projectMap = await projectsByDonation(rows.map((r) => r.id), catalog);
  const projectIds = [...new Set([...projectMap.values()].flat().map((p) => p.id))];
  const [media, journeys] = await Promise.all([mediaRows(rows.map((r) => r.id), projectIds), journeyData(rows.map((r) => r.id), projectIds)]);
  const canSign = isStorageConfigured();

  const data = await Promise.all(
    rows.map(async (row) => {
      const projectList = projectMap.get(row.id) ?? [];
      const own = mediaOf(row.id, projectList, media);
      const cover = own.find((m) => m.kind === "image");
      const step = currentStepOf(journeySteps(row, projectList, journeys, catalog));
      return toDonation(row, projectList, own, cover && canSign ? await sign(variantKeys(cover.storageKey).thumb) : null, catalog, step);
    }),
  );
  return { data };
}

async function toMediaItem(row: MediaRow, projectList: DonorProject[], catalog: Catalog): Promise<DonorMediaItem> {
  const project = row.source === "project" ? projectList.find((p) => p.id === row.ownerId) : undefined;
  const keys = row.kind === "image" ? variantKeys(row.storageKey) : undefined;
  const [thumbUrl, url] = await Promise.all([keys ? sign(keys.thumb) : row.posterKey ? sign(row.posterKey) : null, sign(keys ? keys.medium : row.storageKey)]);
  return {
    id: row.id,
    kind: row.kind,
    caption: row.caption,
    source: row.source,
    projectId: project?.id ?? null,
    projectTitle: project?.title ?? null,
    stage: row.stage,
    stageLabel: row.stage ? labelOf(catalog, "image_stage", row.stage).label : null,
    widthPx: row.widthPx,
    heightPx: row.heightPx,
    thumbUrl,
    url,
    mimeType: row.mimeType,
    createdAt: toIso(row.createdAt),
  };
}

export async function getDonation(donorId: string, donationId: string): Promise<DonorDonationDetail> {
  const [row] = await donationRows(donorId, donationId);
  if (!row) throw notFound("Donation");
  const catalog = await getCatalog();
  const projectList = (await projectsByDonation([row.id], catalog)).get(row.id) ?? [];
  const projectIds = projectList.map((p) => p.id);
  const [allMedia, journeys] = await Promise.all([mediaRows([row.id], projectIds), journeyData([row.id], projectIds)]);
  const media = mediaOf(row.id, projectList, allMedia);
  const steps = journeySteps(row, projectList, journeys, catalog);
  const journey: DonorJourney = { steps, events: journeyEvents(row, projectList, media, journeys, catalog) };
  const canSign = isStorageConfigured();
  const items = canSign ? await Promise.all(media.map((m) => toMediaItem(m, projectList, catalog))) : [];

  const receiptRows = await db
    .select({
      id: receipts.id,
      receiptNo: receipts.receiptNo,
      issuedOn: receipts.issuedOn,
      amount: receipts.amount,
      currency: receipts.currency,
      status: receipts.status,
      pdfReady: sql<boolean>`octet_length(${receipts.sha256}) > 0`,
    })
    .from(receipts)
    // A voided receipt is not a valid document: donors never see it.
    .where(and(eq(receipts.donationId, row.id), ne(receipts.status, "voided")))
    .orderBy(desc(receipts.createdAt));

  return {
    ...toDonation(row, projectList, media, items.find((m) => m.kind === "image")?.thumbUrl ?? null, catalog, currentStepOf(steps)),
    media: items,
    receipts: receiptRows.map((r): DonorReceipt => ({ ...r, status: r.status === "emailed" ? "emailed" : "issued" })),
    journey,
    completionReports: completionReportsOf(row.id, projectList, journeys),
  };
}

type LinkedDonor = Express.AuthDonor & { donorId: string };

/**
 * A 60-second signed link to the donors' copy of a completed project's report (no other donors'
 * names), for a project one of this donor's donations is allocated to. Anything else is "not found".
 */
export async function completionReportDownloadUrl(donor: LinkedDonor, projectId: string, ip: string | null): Promise<string> {
  const [row] = await db
    .select({ reportNo: completionReports.reportNo, donorStorageKey: completionReports.donorStorageKey })
    .from(completionReports)
    .where(
      and(
        eq(completionReports.projectId, projectId),
        isNotNull(completionReports.donorSha256),
        sql`EXISTS (SELECT 1 FROM app.donation_allocations a JOIN app.donations d ON d.id = a.donation_id
                    WHERE a.project_id = ${completionReports.projectId} AND d.donor_id = ${donor.donorId}::uuid)`,
      ),
    )
    .limit(1);
  if (!row?.donorStorageKey) throw notFound("Completion report");
  const url = await getStorage().signedGetUrl(row.donorStorageKey, RECEIPT_URL_SECONDS, { downloadName: `${row.reportNo}.pdf` });
  await audit(db, {
    action: "DONOR_REPORT_DOWNLOADED",
    actorId: null,
    ip,
    tableName: "projects",
    recordId: projectId,
    data: { donorAccountId: donor.accountId },
  });
  return url;
}

/** A 60-second signed link to the donor's own receipt PDF (never a voided one). */
export async function receiptDownloadUrl(donor: LinkedDonor, receiptId: string, ip: string | null): Promise<string> {
  const [row] = await db
    .select({
      receiptNo: receipts.receiptNo,
      storageKey: receipts.storageKey,
      pdfReady: sql<boolean>`octet_length(${receipts.sha256}) > 0`,
    })
    .from(receipts)
    .innerJoin(donations, eq(donations.id, receipts.donationId))
    .where(and(eq(receipts.id, receiptId), eq(donations.donorId, donor.donorId), ne(receipts.status, "voided")))
    .limit(1);
  if (!row) throw notFound("Receipt");
  if (!row.pdfReady) throw conflict("The receipt PDF is still being generated");
  const url = await getStorage().signedGetUrl(row.storageKey, RECEIPT_URL_SECONDS, { downloadName: `${row.receiptNo}.pdf` });
  await audit(db, {
    action: "DONOR_RECEIPT_DOWNLOADED",
    actorId: null,
    ip,
    tableName: "receipts",
    recordId: receiptId,
    data: { donorAccountId: donor.accountId },
  });
  return url;
}
