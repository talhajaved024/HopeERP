import Link from "next/link";
import { ArrowRight, Images, MapPin } from "lucide-react";
import type { DonorDonation, DonorProject } from "@hope/shared";
import { CodeText } from "@/components/ui/code-text";
import { ToneBadge } from "@/components/ui/status-badge";
import { donorDonationUrl } from "@/lib/donor-routes";
import { formatDate, formatMoney, parseMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Share of `part` in `whole`, 0–100, for a progress bar (display only, never stored). */
export function percentOf(part: string, whole: string): number {
  const total = parseMoney(whole);
  const amount = parseMoney(part);
  if (!amount || !total?.gt(0)) return 0;
  return amount.div(total).times(100).clamp(0, 100).toNumber();
}

/** A labelled progress bar that also says its value in words. */
export function Meter({
  label,
  percent,
  valueText,
  tone = "primary",
  className,
}: {
  label: string;
  percent: number;
  valueText: string;
  tone?: "primary" | "success";
  className?: string;
}) {
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-valuetext={valueText}
      className={cn("h-2 w-full overflow-hidden rounded-full bg-border", className)}
    >
      <span className={cn("block h-full rounded-full", tone === "success" ? "bg-success" : "bg-primary")} style={{ width: `${percent}%` }} />
    </div>
  );
}

/** One funded project: what it is, where, how far along, and how much of the donation went to it. */
export function ProjectProgress({ project, compact = false }: { project: DonorProject; compact?: boolean }) {
  const done = project.status === "completed";
  return (
    <div className={cn(!compact && "rounded-input border border-border p-4")}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className={cn("font-medium", compact ? "text-sm" : "text-base")}>{project.title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
            <CodeText className="text-xs">{project.projectCode}</CodeText>
            {project.projectType && <span>{project.projectType}</span>}
            {project.deploymentArea ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3" aria-hidden="true" />
                {project.deploymentArea}
              </span>
            ) : null}
          </p>
        </div>
        <ToneBadge label={project.statusLabel.label} tone={project.statusLabel.tone} />
      </div>
      <Meter
        className="mt-3"
        label={`Progress of ${project.title}`}
        percent={project.progressPct}
        valueText={`${project.progressPct}% complete`}
        tone={done ? "success" : "primary"}
      />
      <p className="tabular mt-1.5 flex flex-wrap justify-between gap-x-3 text-xs text-muted">
        <span>
          {project.progressPct}% complete
          {done && project.completionDate ? ` · finished ${formatDate(project.completionDate)}` : ""}
          {!done && project.startDate ? ` · started ${formatDate(project.startDate)}` : ""}
        </span>
        {compact ? null : <span>{formatMoney(project.amount, project.currency)} of this donation</span>}
      </p>
    </div>
  );
}

/** A donation on the donor's home page: picture, amount, what has been received, where it went. */
export function DonationCard({ donation }: { donation: DonorDonation }) {
  const paid = percentOf(donation.amountPaid, donation.amount);
  const money = (amount: string) => formatMoney(amount, donation.currency);
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-card border border-border bg-surface shadow-soft transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-primary sm:flex-row">
      <div className="relative aspect-[16/9] w-full shrink-0 bg-muted sm:aspect-auto sm:w-56">
        {donation.coverUrl ? (
          // Signed storage URLs change on every load, so next/image cannot cache them.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={donation.coverUrl}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 grid place-items-center text-muted">
            <Images className="size-8 opacity-50" aria-hidden="true" />
          </div>
        )}
        {donation.mediaCount > 0 ? (
          <span className="absolute start-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-overlay px-2 py-0.5 text-xs font-medium text-white">
            <Images className="size-3.5" aria-hidden="true" />
            {donation.mediaCount}
          </span>
        ) : null}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-display tabular text-xl font-semibold tracking-tight">
              <Link href={donorDonationUrl(donation.id)} className="rounded-sm after:absolute after:inset-0">
                {money(donation.amount)}
              </Link>
            </h3>
            <p className="text-sm text-muted">
              {formatDate(donation.donationDate)}
              {donation.purpose ? ` · ${donation.purpose}` : ""}
            </p>
          </div>
          <div className="grid justify-items-end gap-1 text-end">
            <ToneBadge label={donation.statusLabel.label} tone={donation.statusLabel.tone} />
            <span className="text-xs font-medium text-primary-text">{donation.currentStep.label}</span>
          </div>
        </div>

        <div>
          <Meter label="Share of this donation received" percent={paid} valueText={`${money(donation.amountPaid)} of ${money(donation.amount)} received`} tone="success" />
          <p className="tabular mt-1.5 text-xs text-muted">
            {money(donation.amountPaid)} received
            {parseMoney(donation.amountRemaining)?.gt(0) ? ` · ${money(donation.amountRemaining)} to come` : ""}
          </p>
        </div>

        {donation.projects.length > 0 ? (
          <ul className="flex flex-col gap-3 border-t border-border pt-3">
            {donation.projects.slice(0, 2).map((project) => (
              <li key={project.id}>
                <ProjectProgress project={project} compact />
              </li>
            ))}
            {donation.projects.length > 2 ? <li className="text-xs text-muted">and {donation.projects.length - 2} more</li> : null}
          </ul>
        ) : (
          <p className="border-t border-border pt-3 text-sm text-muted">Not yet assigned to a project. You will see it here when it is.</p>
        )}

        <p className="mt-auto inline-flex items-center gap-1 text-sm font-medium text-primary-text">
          View details
          <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5 rtl:-scale-x-100" aria-hidden="true" />
        </p>
      </div>
    </article>
  );
}
