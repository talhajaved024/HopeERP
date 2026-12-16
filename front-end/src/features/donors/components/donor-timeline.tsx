import Link from "@/components/shell/portal-link";
import { Banknote, HandCoins, History, Layers, ReceiptText, type LucideIcon } from "lucide-react";
import type { DonorTimelineEvent } from "@hope/shared";
import { CodeText } from "@/components/ui/code-text";
import { EmptyState } from "@/components/ui/empty-state";
import { Money } from "@/components/ui/money";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate } from "@/lib/format";
import { PaymentMethodName, useLookups } from "@/components/shell/lookups-context";
import { cn } from "@/lib/utils";

/** Icons are presentation; the label and tone of each kind come from the database (timeline_event). */
const EVENT_ICON: Record<DonorTimelineEvent["type"], LucideIcon> = {
  donation: HandCoins,
  payment: Banknote,
  receipt: ReceiptText,
  allocation: Layers,
};

function EventDetails({ event }: { event: DonorTimelineEvent }) {
  switch (event.type) {
    case "donation":
      return (
        <>
          <StatusBadge status={event.status} />
          {event.purpose ? <span className="min-w-0 truncate text-muted">{event.purpose}</span> : null}
        </>
      );
    case "payment":
      return (
        <>
          <StatusBadge status={event.isReversed ? "reversed" : "received"} />
          <span className="text-muted"><PaymentMethodName code={event.method} /></span>
          {event.transactionRef ? <CodeText className="max-w-40 truncate text-xs text-muted">{event.transactionRef}</CodeText> : null}
        </>
      );
    case "receipt":
      return (
        <>
          <StatusBadge status={event.status} />
          <CodeText className="text-xs">{event.receiptNo}</CodeText>
        </>
      );
    case "allocation":
      return (
        <>
          <StatusBadge status="allocated" />
          <span className="min-w-0 truncate text-muted">
            <CodeText className="me-1.5 text-xs">{event.projectCode}</CodeText>
            {event.projectTitle}
          </span>
        </>
      );
  }
}

/** Donations → payments → receipts → allocations, newest first. */
export function DonorTimelineList({ events }: { events: readonly DonorTimelineEvent[] }) {
  const lookups = useLookups();
  if (events.length === 0) {
    return (
      <EmptyState
        icon={History}
        title="No activity yet"
        description="Donations, payments, receipts and allocations will appear here."
      />
    );
  }

  return (
    <ol className="relative flex flex-col px-5 pb-5">
      {events.map((event, index) => {
        const meta = lookups.status(event.type, "timeline_event");
        const Icon = EVENT_ICON[event.type];
        const struck = event.type === "payment" && event.isReversed;
        return (
          <li key={`${event.type}-${event.id}`} className="relative flex gap-4 pb-5 last:pb-0">
            {index < events.length - 1 ? (
              <span aria-hidden="true" className="absolute start-4 top-9 bottom-0 w-px -translate-x-1/2 bg-border rtl:translate-x-1/2" />
            ) : null}
            <span className={cn("tone-soft relative z-10 inline-flex size-8 shrink-0 items-center justify-center rounded-full border", `tone-${meta.tone}`)}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <p className="text-sm font-medium">
                  <Link
                    href={`/donations/${event.donationId}`}
                    className="rounded-sm underline-offset-4 hover:text-primary-text hover:underline"
                  >
                    {meta.label}
                  </Link>
                  <span className="ms-2 font-normal text-muted">{formatDate(event.at)}</span>
                </p>
                <Money
                  amount={event.amount}
                  currency={event.currency}
                  className={cn("text-sm font-semibold", struck && "text-muted line-through")}
                />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
                <EventDetails event={event} />
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
