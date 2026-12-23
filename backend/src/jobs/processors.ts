import { refreshDashboard } from "../modules/dashboard/service";
import { purgeFamilies } from "../modules/media-review/families";
import { processOldImageJob, processUpload, purgeUploads, type OldImageJob, type UploadJob, type UploadJobResult } from "../modules/media-review/uploads";
import { processDonationMedia, type DonationMediaJob, type DonationMediaJobResult } from "../modules/donation-media/service";
import { purgeRejectedSubmissions } from "../modules/donation-form/submissions";
import { sweepImpersonations } from "../modules/impersonations/service";
import { purgeSecurityEvents } from "../modules/security/monitor";
import { purgeNotifications } from "../modules/notifications/service";
import { purgeAbandonedUploads } from "../lib/quarantine-sweep";
import { analyseImport, commitImport, type ImportJob } from "../modules/imports/service";
import { sendWaiting } from "../modules/project-messages/sender";
import { generateReceiptPdf, type ReceiptJob } from "../modules/receipts/service";
import { generateReportPdf, type ReportJob } from "../modules/reports/service";
import { emailProcessor } from "./email.worker";
import { registerProcessor } from "./queue";

/**
 * Maintenance: recalculate the dashboard's monthly figures; record the end of stopped
 * impersonations; purge old security events and notifications; delete abandoned uploads and old
 * rejected submissions, photos, videos and families.
 */
export interface MaintenanceJob {
  task: "refresh-dashboard" | "sweep-impersonations" | "security-maintenance" | "purge-notifications" | "purge-uploads" | "purge-submissions";
}

export const DASHBOARD_REFRESH_MS = 10 * 60_000;

/** Wires every queue to its processor. Loaded by the worker process, or lazily when jobs run in-process. */
export function registerAllProcessors(): void {
  registerProcessor<ReceiptJob, { receiptId: string }>("receipts", async (data, ctx) => {
    await ctx.progress(10);
    const result = await generateReceiptPdf(data);
    await ctx.progress(100);
    return result;
  });
  registerProcessor("email", emailProcessor);
  registerProcessor<MaintenanceJob, unknown>("maintenance", (data) =>
    data.task === "sweep-impersonations"
      ? sweepImpersonations()
      : data.task === "security-maintenance"
        ? purgeSecurityEvents()
        : data.task === "purge-notifications"
          ? purgeNotifications()
          : data.task === "purge-uploads"
            ? purgeAbandonedUploads()
            : data.task === "purge-submissions"
              ? Promise.all([purgeRejectedSubmissions(), purgeUploads(), purgeFamilies()])
              : refreshDashboard(),
  );
  registerProcessor<ImportJob, { importId: string; status: string }>("imports", (data) =>
    data.kind === "analyse" ? analyseImport(data.importId) : commitImport(data.importId, data.actorId, data.onBehalfOf ?? null),
  );
  // One queue for uploads that are checked and published: project photos, and donation media.
  registerProcessor<UploadJob | OldImageJob | DonationMediaJob, UploadJobResult | DonationMediaJobResult>("images", (data, ctx) =>
    data.target === "donation" ? processDonationMedia(data) : data.target === "project" ? processUpload(data, ctx) : processOldImageJob(data, ctx),
  );
  registerProcessor<UploadJob, UploadJobResult>("videos", processUpload);
  registerProcessor("whatsapp", sendWaiting);
  registerProcessor<ReportJob, { projectId: string; reportNo: string }>("reports", async (data, ctx) => {
    await ctx.progress(10);
    const result = await generateReportPdf(data);
    await ctx.progress(100);
    return result;
  });
}
