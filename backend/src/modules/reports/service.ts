import type { CompletionReport, CompletionReportQueued } from "@hope/shared";
import { getEnv } from "../../config/env";
import { db } from "../../db/client";
import { withAuditTx, type Actor } from "../../db/tx";
import { enqueue } from "../../jobs/queue";
import { renderPdf } from "../../lib/browser-pool";
import { sha256 } from "../../lib/crypto";
import { toIso } from "../../lib/dates";
import { conflict, notFound, unprocessable } from "../../lib/problem";
import { getStorage, isStorageConfigured, storageUnavailable } from "../../lib/storage";
import { renderTemplate, type TemplateData } from "../../lib/template";
import { listRows as listImageRows, variantKeys } from "../images/service";
import * as projectsRepo from "../projects/repository";
import type { ProjectRow } from "../projects/repository";
import { formatDocumentDate, logoDataUri } from "../receipts/document";
import * as repo from "./repository";
import type { ReportRow } from "./repository";

const DOWNLOAD_URL_SECONDS = 60;
/** Photos printed per stage; the rest stay in the gallery. */
const PHOTOS_PER_STAGE = 4;

export interface ReportJob {
  projectId: string;
  actorId: string;
}

function toReport(row: ReportRow): CompletionReport {
  return {
    projectId: row.projectId,
    reportNo: row.reportNo,
    summary: row.summary,
    familiesServed: row.familiesServed,
    generatedAt: toIso(row.generatedAt),
    pdfReady: row.pdfReady,
  };
}

/**
 * One report per project, so its number comes from the project: `HP-2026-0042` → `CR-2026-0042`.
 * A serial's donor count can change, and its text alone is not unique (migration 0057), so the
 * count is left out: `FH01178-026` → `CR-FH-178-2026`.
 */
const reportNoFor = (p: Pick<ProjectRow, "projectCode" | "serialSeries" | "serialNo" | "serialYear">) =>
  p.serialSeries ? `CR-F${p.serialSeries}-${p.serialNo}-${p.serialYear}` : `CR-${p.projectCode.replace(/^HP-/, "")}`;

const notReady = (detail: string, path: string, message: string) =>
  unprocessable("report-not-ready", "The project is not ready for a completion report", detail, [
    { path, message },
  ]);

/** A completion report needs a completed project with at least one "after" photo (02-backend §6). */
async function loadReportable(projectId: string) {
  const project = await projectsRepo.findById(db, projectId);
  if (!project) throw notFound("Project");
  if (project.status !== "completed") {
    throw notReady("Only completed projects can have a completion report", "status", "The project is not completed");
  }
  const images = await listImageRows(db, projectId);
  if (!images.some((image) => image.stage === "after")) {
    throw notReady('Upload at least one "after" photo first', "images", 'The project has no "after" photo');
  }
  return { project, images };
}

async function photos(images: Awaited<ReturnType<typeof listImageRows>>, stage: "before" | "after"): Promise<TemplateData[]> {
  const storage = getStorage();
  const chosen = images.filter((image) => image.stage === stage).slice(0, PHOTOS_PER_STAGE);
  // Inlined as data URIs: the PDF renderer and the preview frame have no network access.
  return Promise.all(
    chosen.map(async (image) => {
      const data = await storage.get(variantKeys(image.storageKey).medium);
      return { src: `data:image/webp;base64,${data.toString("base64")}`, caption: image.caption };
    }),
  );
}

/**
 * The report as HTML — the same document for the on-screen preview and the PDF. The donors' copy
 * (`forDonors`) leaves out the "Funded by" row: a donor must not learn who else gave.
 */
async function reportHtml(projectId: string, summary: string | null, options: { forDonors?: boolean } = {}): Promise<string> {
  const { project, images } = await loadReportable(projectId);
  const [familiesServed, donors, before, after] = await Promise.all([
    projectsRepo.familiesServed(db, projectId),
    repo.donorNames(db, projectId),
    photos(images, "before"),
    photos(images, "after"),
  ]);
  const org = getEnv().org;
  return renderTemplate("completion-report.html", {
    logo: logoDataUri(),
    orgName: org.name,
    orgAddress: org.address,
    orgContact: org.contact,
    reportNo: reportNoFor(project),
    generatedOn: formatDocumentDate(new Date().toISOString().slice(0, 10)),
    title: project.title,
    projectCode: project.projectCode,
    projectType: project.projectType,
    familiesServed: String(familiesServed),
    deploymentArea: project.deploymentArea,
    address: project.address,
    coordinates:
      project.latitude !== null && project.longitude !== null ? `${project.latitude}, ${project.longitude}` : "",
    mapsUrl: project.mapsUrl,
    representative: project.representative,
    startDate: project.startDate ? formatDocumentDate(project.startDate) : "",
    completionDate: project.completionDate ? formatDocumentDate(project.completionDate) : "",
    donors: options.forDonors ? "" : donors.join(", "),
    summary,
    before,
    after,
  });
}

export async function getReport(projectId: string): Promise<CompletionReport> {
  const row = await repo.findByProject(db, projectId);
  if (!row) throw notFound("Completion report");
  return toReport(row);
}

/** Records the report (replacing any earlier one for the project) and queues the PDF. */
export async function generateReport(
  projectId: string,
  summary: string | null,
  actor: Actor & { id: string },
): Promise<CompletionReportQueued> {
  if (!isStorageConfigured()) throw storageUnavailable();
  const { project } = await loadReportable(projectId);
  const reportNo = reportNoFor(project);
  const year = (project.completionDate ?? "").slice(0, 4) || "undated";

  await withAuditTx(actor, async (tx) => {
    await repo.upsert(tx, {
      projectId,
      reportNo,
      summary,
      familiesServed: await projectsRepo.familiesServed(tx, projectId),
      storageKey: `reports/${year}/${reportNo}.pdf`,
      donorStorageKey: `reports/${year}/${reportNo}-donor.pdf`,
      generatedBy: actor.id,
    });
  });
  const jobId = await enqueue<ReportJob>("reports", { projectId, actorId: actor.id }, { ownerId: actor.id });
  return { reportNo, jobId };
}

/** Worker step: render both copies → store privately → record the file hashes. */
export async function generateReportPdf(job: ReportJob): Promise<{ projectId: string; reportNo: string }> {
  const row = await repo.findByProject(db, job.projectId);
  if (!row?.storageKey) throw new Error(`Completion report for project ${job.projectId} not found`);
  const pdf = await renderPdf(await reportHtml(job.projectId, row.summary));
  await getStorage().put(row.storageKey, pdf, "application/pdf");
  // Reports recorded before 16 Dec 2026 have no donors' copy key until generated again.
  const donorKey = row.donorStorageKey ?? row.storageKey.replace(/\.pdf$/, "-donor.pdf");
  const donorPdf = await renderPdf(await reportHtml(job.projectId, row.summary, { forDonors: true }));
  await getStorage().put(donorKey, donorPdf, "application/pdf");
  await withAuditTx({ id: job.actorId, ip: null }, (tx) =>
    repo.attachFile(tx, job.projectId, { sha256: sha256(pdf), donorStorageKey: donorKey, donorSha256: sha256(donorPdf) }),
  );
  return { projectId: job.projectId, reportNo: row.reportNo };
}

export async function downloadUrl(projectId: string): Promise<string> {
  const row = await repo.findByProject(db, projectId);
  if (!row?.storageKey) throw notFound("Completion report");
  if (!row.pdfReady) throw conflict("The report PDF is still being generated");
  return getStorage().signedGetUrl(row.storageKey, DOWNLOAD_URL_SECONDS, { downloadName: `${row.reportNo}.pdf` });
}

/** Preview with the summary being typed; falls back to the stored one. */
export async function previewHtml(projectId: string, summary: string | undefined): Promise<string> {
  const stored = summary === undefined ? (await repo.findByProject(db, projectId))?.summary : summary;
  return reportHtml(projectId, stored ?? null);
}
