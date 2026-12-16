"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import {
  donorLinkRejectSchema,
  type DonorAccessCodeIssued,
  type DonorLinkReject,
  type DonorLinkRequest,
  type DonorPortalAccess,
} from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { useReadOnly } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/form";
import { DetailRowsSkeleton, SkeletonGroup } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { bffPost } from "@/lib/bff-client";
import { formatDateTime } from "@/lib/format";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { donorKeys, donorPaths, fetchAccess } from "../api";

type Action =
  { type: "issue"; reset: boolean } | { type: "revoke" } | { type: "confirm" | "reject"; request: DonorLinkRequest };

function AccessDialog({
  id,
  action,
  close,
  refresh,
}: {
  id: string;
  action: Action;
  close: () => void;
  refresh: () => void;
}) {
  // Never use a query or mutation cache for the one-time response. Closing unmounts this component.
  const [issued, setIssued] = useState<DonorAccessCodeIssued | null>(null);
  const [copyState, setCopyState] = useState("");
  const {
    register,
    setError,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<DonorLinkReject>({
    resolver: schemaResolver(donorLinkRejectSchema),
  });
  const submit = handleSubmit(async (values) => {
    try {
      if (action.type === "issue") {
        setIssued(await bffPost<DonorAccessCodeIssued>(donorPaths.access(id) + "/code"));
      } else {
        if (action.type === "revoke") await bffPost(donorPaths.access(id) + "/code/revoke");
        else
          await bffPost(
            `/donor-link-requests/${encodeURIComponent(action.request.id)}/${action.type}`,
            action.type === "reject" ? values : undefined,
          );
        close();
      }
    } catch (error) {
      if (!applyProblemToForm(error, setError, ["note"])) {
        close();
        toastProblem(error);
      }
    } finally {
      refresh();
    }
  });
  const title = { issue: "Give setup code", revoke: "Cancel code", confirm: "Confirm", reject: "Reject" }[action.type];
  const message = issued
    ? `Your HOPE Club donor ID is ${issued.donorCode} and your setup code is ${issued.code}. Open ${window.location.origin}/donor/setup to choose your password. The code works once, until ${formatDateTime(issued.expiresAt)}.`
    : "";
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopyState("Copied");
    } catch {
      setCopyState("Select the message above and copy it manually.");
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSubmitting) close();
      }}
    >
      <DialogContent hideClose={isSubmitting}>
        {issued ? (
          <>
            <DialogHeader>
              <DialogTitle className="[overflow-wrap:anywhere]">Setup code for {issued.fullName}</DialogTitle>
              <DialogDescription>Copy this now. The code won&apos;t be shown again.</DialogDescription>
            </DialogHeader>
            <DialogBody className="grid gap-3 text-sm [overflow-wrap:anywhere]">
              <div className="grid gap-2 rounded-input bg-muted p-4 text-center">
                <span>Donor ID</span>
                <code className="select-all text-xl">{issued.donorCode}</code>
                <span>Setup code</span>
                <code className="select-all text-2xl font-bold tracking-wider">{issued.code}</code>
              </div>
              <p className="select-all">{message}</p>
              <p role="status">{copyState}</p>
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={close}>
                Done
              </Button>
              <Button onClick={() => void copy()}>Copy message</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="flex min-h-0 flex-col">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription className="[overflow-wrap:anywhere]">
                {action.type === "issue" && "The code works once. A new code cancels any previous code."}
                {action.type === "revoke" && "The donor will no longer be able to use this code."}
                {"request" in action &&
                  `${title} the request from ${action.request.requestedName} for ${action.request.donorName} (${action.request.donorCode})?`}
              </DialogDescription>
            </DialogHeader>
            {action.type === "issue" && action.reset && (
              <DialogBody className="text-sm">
                This sets a new password for the donor&apos;s account and signs them out.
              </DialogBody>
            )}
            {action.type === "reject" && (
              <DialogBody>
                <Field label="Note (optional)" hint="The donor will see this note." error={errors.note?.message}>
                  {(control) => <Textarea {...control} maxLength={500} {...register("note")} />}
                </Field>
              </DialogBody>
            )}
            <DialogFooter>
              <Button variant="secondary" disabled={isSubmitting} onClick={close}>
                Back
              </Button>
              <Button type="submit" loading={isSubmitting}>
                {title}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AccessDetails({ access, act }: { access: DonorPortalAccess; act: (action: Action) => void }) {
  const { account, code, pendingRequests } = access;
  const readOnly = useReadOnly();
  const manage = access.canManage && !readOnly;
  return (
    <CardContent className="grid grid-cols-1 gap-3 text-sm [overflow-wrap:anywhere]">
      <StatusBadge status={access.status} kind="portal_access" className="justify-self-start" />
      {access.status === "none" && <p>No portal access yet</p>}
      {account && (
        <div className="grid gap-1">
          {account.email && <p>{account.email}</p>}
          <p>
            Sign-in methods ·{" "}
            {[account.google && "Google", account.hasPassword && "Password"].filter(Boolean).join(", ") || "—"}
          </p>
          <p>Set up with a code · {account.setUpWithCode ? "Yes" : "No"}</p>
          <p>Last sign-in · {account.lastLoginAt ? formatDateTime(account.lastLoginAt) : "Never"}</p>
        </div>
      )}
      {code && (
        <div className="grid gap-1 rounded-input border border-border p-3">
          <strong>Live setup code</strong>
          <p>
            Created {formatDateTime(code.createdAt)} by {code.createdByName ?? "—"}
          </p>
          <p>Expires {formatDateTime(code.expiresAt)}</p>
          <p>Tries left · {code.attemptsLeft}</p>
        </div>
      )}
      {manage && (
        <div className="flex flex-wrap gap-2">
          {account?.isActive !== false && (
            <Button onClick={() => act({ type: "issue", reset: !!account })}>
              {account || code ? "New setup code" : "Give setup code"}
            </Button>
          )}
          {code && (
            <Button variant="secondary" onClick={() => act({ type: "revoke" })}>
              Cancel code
            </Button>
          )}
        </div>
      )}
      {pendingRequests.map((request) => (
        <section key={request.id} className="grid gap-2 border-t border-border pt-3">
          <StatusBadge kind="donor_link_status" status={request.status} className="justify-self-start" />
          <p className="font-medium">{request.requestedName}</p>
          {request.requestedEmail && <p>{request.requestedEmail}</p>}
          <p>
            {request.signInMethod === "google" ? "Google" : "Password"} · {formatDateTime(request.createdAt)}
          </p>
          {manage && (
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => act({ type: "confirm", request })}>Confirm</Button>
              <Button variant="secondary" onClick={() => act({ type: "reject", request })}>
                Reject
              </Button>
            </div>
          )}
        </section>
      ))}
    </CardContent>
  );
}

export function PortalAccessCard({ id }: { id: string }) {
  const client = useQueryClient();
  const [action, setAction] = useState<Action | null>(null);
  const query = useQuery({ queryKey: donorKeys.access(id), queryFn: ({ signal }) => fetchAccess(id, signal) });
  function refresh() {
    void client.invalidateQueries({ queryKey: donorKeys.access(id) });
    void client.invalidateQueries({ queryKey: donorKeys.requests() });
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Portal access</CardTitle>
      </CardHeader>
      {query.isPending ? (
        <SkeletonGroup label="portal access" className="p-4">
          <DetailRowsSkeleton />
        </SkeletonGroup>
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <AccessDetails access={query.data} act={setAction} />
      )}
      {action && <AccessDialog id={id} action={action} close={() => setAction(null)} refresh={refresh} />}
    </Card>
  );
}
