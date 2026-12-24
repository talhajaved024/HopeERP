"use client";

import { RadioGroup, Radio } from "@/components/ui/radio-group";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  DONOR_CHOICE_NEEDED,
  type SubmissionAccept,
  type SubmissionMatch,
  type DonationSubmission,
} from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { DetailPageSkeleton } from "@/components/page-skeletons";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import Link from "@/components/shell/portal-link";
import { useReadOnly, useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardTitle, CardHeader, CardContent } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { Dialog, DialogTrigger } from "@/components/ui/dialog";
import { FormAlert } from "@/components/ui/form";
import { StatusBadge } from "@/components/ui/status-badge";
import { donationKeys } from "@/features/donations/api";
import { donorKeys } from "@/features/donors/api";
import { RejectDialog } from "@/features/lazy-forms";
import { paymentKeys } from "@/features/payments/api";
import { useDuplicateWarning } from "@/features/use-duplicate-warning";
import { bffGet, bffPost } from "@/lib/bff-client";
import { formatMoney, formatDate, formatDateTime } from "@/lib/format";
import { isApiError } from "@/lib/problem";
import { donorName, submissionKeys, submissionPath } from "./api";
import { SubmissionProof } from "./submission-proof";

function Line({ label, children }: { label: string; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2 py-2">
      <dt className="text-muted">{label}</dt>
      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function DonorLink({ match }: { match: SubmissionMatch }) {
  return (
    <Link
      className="font-medium text-primary-text hover:underline"
      href={"/donors/" + match.donorId}
    >
      <CodeText>{match.donorCode}</CodeText>, {match.fullName}
    </Link>
  );
}

function Decision({ submission: s }: { submission: DonationSubmission }) {
  const readOnly = useReadOnly();
  const canAccept = useCan("payments:write");
  const client = useQueryClient();
  const { save, dialog } = useDuplicateWarning();
  const [rejecting, setRejecting] = useState(false);
  const [choice, choose] = useState("");
  const [error, setError] = useState<string>();
  const first = s.matches[0];
  const email = first?.by === "email";
  const needsChoice = email || s.matches.length > 1;
  const withoutEmail = email && choice === "without-email";
  const selected = s.matches.find((m) => m.donorId === choice);

  function settled(result?: DonationSubmission, conflict?: string) {
    if (conflict) setError(conflict);
    if (result) {
      setError(undefined);
      client.setQueryData(submissionKeys.detail(s.id), result);
      if (result.recorded) {
        for (const queryKey of [donorKeys.all, donationKeys.all, paymentKeys.all])
          void client.invalidateQueries({ queryKey });
      }
    }
    void client.invalidateQueries({ queryKey: submissionKeys.all });
  }

  const accept = useMutation({
    mutationFn: (body: SubmissionAccept) =>
      save(body, (values) =>
        bffPost<DonationSubmission>(submissionPath.detail(s.id) + "/accept", values),
      ),
    onMutate: () => setError(undefined),
    onError: (failure) => {
      if (isApiError(failure)) {
        if (failure.slug === DONOR_CHOICE_NEEDED) choose("");
        setError(failure.problem.errors?.[0]?.message ?? failure.message);
      } else setError("Couldn’t accept this submission. Please try again.");
    },
    onSettled: (result) => settled(result),
  });
  return (
    <Card className="space-y-3 p-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>{s.status === "pending" ? "On acceptance" : "Decision"}</CardTitle>
        <StatusBadge kind="submission_status" status={s.status} />
      </div>
      {error && <FormAlert>{error}</FormAlert>}
      {s.status === "pending" ? (
        <>
          {needsChoice ? (
            <fieldset disabled={!canAccept || accept.isPending} className="min-w-0 space-y-2">
              <legend className="mb-2 font-medium">
                {email
                  ? "This email belongs to a registered donor."
                  : "Several donors have this phone number."}
              </legend>
              <RadioGroup
                name="donor"
                aria-label="Donor"
                value={choice}
                disabled={!canAccept || accept.isPending}
                onValueChange={choose}
                className="space-y-2"
              >
                {s.matches.map((match) => (
                  <div key={match.donorId} className="flex flex-wrap items-center gap-x-2">
                    {canAccept && (
                      <label className="inline-flex min-h-8 cursor-pointer items-center gap-2">
                        <Radio value={match.donorId} />
                        {email ? "Same person" : "Choose " + match.donorCode}
                      </label>
                    )}
                    <DonorLink match={match} />
                  </div>
                ))}
                {email && canAccept && (
                  <label className="flex min-h-8 cursor-pointer items-center gap-2">
                    <Radio value="without-email" /> Someone else: add without the email address
                  </label>
                )}
              </RadioGroup>
            </fieldset>
          ) : first ? (
            <p>
              Registered donor <DonorLink match={first} />
            </p>
          ) : (
            <p>New donor</p>
          )}
          <p className="text-muted">Accepting records the donation, payment and payment proof.</p>
          {!readOnly && (
            <>
              {!canAccept && (
                <p>You need permission to record payments to accept this submission.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {canAccept && (
                  <Button
                    loading={accept.isPending}
                    disabled={needsChoice && !selected && !withoutEmail}
                    onClick={() =>
                      accept.mutate(
                        !needsChoice
                          ? {}
                          : withoutEmail
                            ? { withoutEmail: true }
                            : { donorId: selected?.donorId },
                      )
                    }
                  >
                    Accept
                  </Button>
                )}
                <Dialog open={rejecting} onOpenChange={setRejecting}>
                  <DialogTrigger asChild>
                    <Button variant="danger-ghost" disabled={accept.isPending}>
                      Reject
                    </Button>
                  </DialogTrigger>
                  <RejectDialog
                    open={rejecting}
                    close={() => setRejecting(false)}
                    submission={s}
                    settled={settled}
                  />
                </Dialog>
              </div>
              {dialog}
            </>
          )}
        </>
      ) : (
        <>
          {s.decidedAt && (
            <p>
              {formatDateTime(s.decidedAt)}
              {s.decidedByName && " · " + s.decidedByName}
            </p>
          )}
          {s.decisionNote && <p className="whitespace-pre-wrap">{s.decisionNote}</p>}
          {s.recorded && (
            <Link
              className="font-medium text-primary-text underline"
              href={"/donations/" + s.recorded.donationId}
            >
              Open donation · Record No {s.recorded.recordNo}
            </Link>
          )}
        </>
      )}
    </Card>
  );
}

export function SubmissionDetail({ id }: { id: string }) {
  const { paymentMethodLabel, statusLabel } = useLookups();
  const query = useQuery({
    queryKey: submissionKeys.detail(id),
    queryFn: ({ signal }) => bffGet<DonationSubmission>(submissionPath.detail(id), signal),
  });
  if (query.isPending) return <DetailPageSkeleton second="none" />;
  if (query.isError) return <QueryError error={query.error} onRetry={() => void query.refetch()} />;
  const s = query.data;
  const { donor, payment } = s;
  return (
    <>
      <PageHeader
        title={<span className="[overflow-wrap:anywhere]">{donorName(s)}</span>}
        eyebrow={
          <Link href="/donations/submissions" className="hover:underline">
            Donor submissions
          </Link>
        }
        description={
          <>
            Sent {formatDateTime(s.createdAt)} ·{" "}
            {s.channel === "portal" ? "Donor portal" : "Donation form"}
          </>
        }
      />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Donation details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="divide-y divide-border text-sm">
              <Line label="Representative">
                {s.representative ?? "Not assigned"}
                {!s.representative && s.status === "pending" && (
                  <p className="text-muted">It will belong to whoever accepts it.</p>
                )}
              </Line>
              {s.channel === "link" && (
                <>
                  <Line label="Full name">{donor.fullName}</Line>
                  <Line label="Phone number">{donor.phone}</Line>
                  <Line label="Gender">{donor.gender && statusLabel(donor.gender, "gender")}</Line>
                  <Line label="Email">{donor.email}</Line>
                  <Line label="City">{donor.city}</Line>
                  <Line label="Country">{donor.country}</Line>
                </>
              )}
              <Line label="Amount">
                <strong className="tabular">{formatMoney(s.amount, s.currency)}</strong>
              </Line>
              <Line label="Project">{s.projectNameLabel}</Line>
              <Line label="Project type">{s.projectTypeLabel}</Line>
              <Line label="Purpose">{s.purpose}</Line>
              <Line label="Given on behalf of">{s.beneficiaryName}</Line>
              <Line label="Payment mode">{statusLabel(s.paymentMode, "payment_mode")}</Line>
              <Line label="Paid via">{paymentMethodLabel(payment.method)}</Line>
              <Line label="Amount paid">
                <span className="tabular">{formatMoney(payment.amount, s.currency)}</span>
              </Line>
              <Line label="Payment date">{formatDate(payment.paymentDate)}</Line>
              <Line label="Reference No.">
                <CodeText className="whitespace-normal">{payment.transactionRef}</CodeText>
              </Line>
            </dl>
          </CardContent>
        </Card>
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Payment proof</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <SubmissionProof submission={s} />
          </CardContent>
        </Card>
        <div className="min-w-0 lg:col-span-2">
          <Decision key={id} submission={s} />
        </div>
      </div>
    </>
  );
}
