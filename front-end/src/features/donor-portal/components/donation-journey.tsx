import { Check, Download } from "lucide-react";
import type { DonorDonationDetail, DonorJourneyEvent } from "@hope/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { reportDownloadUrl } from "@/lib/donor-client";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

function eventText(event: DonorJourneyEvent) {
  switch (event.type) {
    case "donation_recorded":
      return `Donation of ${formatMoney(event.amount, event.currency)} received`;
    case "payment_received":
      return (
        `Payment of ${formatMoney(event.amount, event.currency)} received` +
        (event.paidVia ? ` (${event.paidVia})` : "")
      );
    case "receipt_issued":
      return `Receipt ${event.receiptNo} issued`;
    case "allocated":
      return `${formatMoney(event.amount, event.currency)} assigned to ${event.projectTitle}`;
    case "project_status":
      return `${event.projectTitle}: ${event.statusLabel.label}`;
    case "media_added": {
      const media = [
        event.photos && `${event.photos} photo${event.photos === 1 ? "" : "s"}`,
        event.videos && `${event.videos} video${event.videos === 1 ? "" : "s"}`,
      ]
        .filter(Boolean)
        .join(" and ");
      return (
        media +
        " added" +
        (event.projectTitle ? " — " + event.projectTitle : "") +
        (event.stageLabel ? ` (${event.stageLabel})` : "")
      );
    }
    case "completion_report":
      return `Completion report ${event.reportNo} ready — ${event.projectTitle}`;
  }
}

type JourneyData = Pick<DonorDonationDetail, "journey" | "currentStep" | "completionReports">;

export function DonationJourney({ donation }: { donation: JourneyData }) {
  const { journey, currentStep, completionReports } = donation;
  return (
    <Card className="mb-4">
      <CardHeader>
        <CardTitle>Donation journey</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5 text-sm [overflow-wrap:anywhere]">
        <ol className="grid gap-2 md:grid-cols-5">
          {journey.steps.map((step, i) => {
            const current = currentStep.key === step.key;
            return (
              <li
                key={step.key}
                aria-current={current ? "step" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-input border p-3 md:flex-col md:text-center",
                  current ? "border-primary bg-primary/5 text-primary-text" : "border-border",
                  !step.reachedAt && "text-muted",
                )}
              >
                <span
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-full border text-xs",
                    step.reachedAt && "border-primary bg-primary-solid text-primary-solid-fg",
                  )}
                >
                  {step.reachedAt ? <Check className="size-4" aria-label="Reached" /> : i + 1}
                </span>
                <span className="font-medium">{step.label}</span>
                {step.reachedAt && (
                  <time className="ms-auto text-xs text-fg md:ms-0" dateTime={step.reachedAt}>
                    {formatDate(step.reachedAt)}
                  </time>
                )}
              </li>
            );
          })}
        </ol>
        <section>
          <h3 className="font-display font-semibold">History</h3>
          <ol className="mt-2 divide-y divide-border">
            {journey.events.map((event, index) => (
              <li key={index} className="grid gap-1 py-2 sm:grid-cols-[8rem_1fr]">
                <time className="tabular text-muted" dateTime={event.at}>
                  {formatDate(event.at)}
                </time>
                <span>{eventText(event)}</span>
              </li>
            ))}
          </ol>
        </section>
        {completionReports.length > 0 && (
          <section>
            <h3 className="font-display font-semibold">Completion report</h3>
            {completionReports.map((report) => (
              <a
                key={report.projectId}
                href={reportDownloadUrl(report.projectId)}
                download
                className="flex items-center gap-2 py-2 font-medium text-primary-text hover:underline"
              >
                <Download aria-hidden="true" className="size-4 shrink-0" />
                Download {report.projectTitle} ({report.reportNo})
              </a>
            ))}
          </section>
        )}
      </CardContent>
    </Card>
  );
}
