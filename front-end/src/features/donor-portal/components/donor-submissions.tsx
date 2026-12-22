import type { DonorSubmission } from "@hope/shared";
import { Card } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { ToneBadge } from "@/components/ui/status-badge";
import { formatDate, formatMoney } from "@/lib/format";

export function DonorSubmissions({ submissions }: { submissions: DonorSubmission[] }) {
  if (!submissions.length) return null;
  return (
    <section aria-labelledby="submissions-heading" className="mb-6">
      <h2 id="submissions-heading" className="mb-3 text-base font-semibold tracking-tight">
        Your submissions
      </h2>
      <ul className="grid gap-3">
        {submissions.map((s) => {
          const pending = s.status === "pending";
          const project = [s.projectNameLabel, s.projectTypeLabel].filter(Boolean).join(" · ");
          return (
            <li key={s.id}>
              <Card className="space-y-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display tabular text-lg font-semibold text-heading">
                    {formatMoney(s.amount, s.currency)}
                  </h3>
                  {pending ? (
                    <ToneBadge tone="warning" label="Waiting for confirmation" />
                  ) : (
                    <ToneBadge tone="danger" label="Not accepted" />
                  )}
                </div>
                <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
                  <div>
                    <dt className="text-xs text-muted">Project</dt>
                    <dd className="break-words">{project || "No preference"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Reference No.</dt>
                    <dd>
                      <CodeText className="whitespace-normal [overflow-wrap:anywhere]">
                        {s.referenceNo}
                      </CodeText>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Payment date</dt>
                    <dd>{formatDate(s.paymentDate)}</dd>
                  </div>
                </dl>
                {!pending && (
                  <p className="border-t border-border pt-3 text-sm">
                    We could not confirm this payment. Please contact our representative.
                  </p>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
