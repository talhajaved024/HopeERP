"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound } from "lucide-react";
import type { Vendor, VendorAccessCodeIssued, VendorPortalAccess } from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { bffDelete, bffGet, bffPost } from "@/lib/bff-client";
import { toastProblem } from "@/lib/form-errors";
import { formatDateTime } from "@/lib/format";
import { vendorKeys } from "../api";

function IssuedCode({ issued, close }: { issued: VendorAccessCodeIssued; close: () => void }) {
  const message = `Open ${window.location.origin}/vendor/setup, enter Vendor ID ${issued.vendorCode} and code ${issued.code}. It works until ${formatDateTime(issued.expiresAt)}.`;
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied");
    } catch {
      toast.error("Select the text to copy it.");
    }
  }
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>Sign-in code for {issued.name}</DialogTitle>
          <DialogDescription>Copy it now. This code is shown only once.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="font-mono text-2xl tracking-wide tabular-nums select-all">{issued.code}</strong>
            <Button variant="secondary" onClick={() => copy(issued.code)}><Copy aria-hidden />Copy</Button>
          </div>
          {issued.resetsExistingAccount && <p className="text-sm">Using this code replaces the current password.</p>}
          <p className="text-sm select-all [overflow-wrap:anywhere]">{message}</p>
          <Button onClick={() => copy(message)}><Copy aria-hidden />Copy message</Button>
          <Button variant="secondary" onClick={close}>Done</Button>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function PortalAccess({ vendor, canWrite }: { vendor: Vendor; canWrite: boolean }) {
  const client = useQueryClient();
  const [issued, setIssued] = useState<VendorAccessCodeIssued>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const path = "/vendors/" + vendor.id + "/portal-access";
  const queryKey = vendorKeys.access(vendor.id);
  const query = useQuery({ queryKey, queryFn: ({ signal }) => bffGet<VendorPortalAccess>(path, signal) });
  const access = query.data;
  async function change(remove: boolean) {
    setBusy(true);
    try {
      if (remove) {
        await bffDelete(path);
        setConfirm(false);
        toast.success("Portal access removed");
      } else {
        // Never keep the one-time code in the query or mutation cache.
        setIssued(await bffPost<VendorAccessCodeIssued>(path + "/code"));
      }
    } catch (error) {
      toastProblem(error, "Couldn’t change portal access");
    } finally {
      await client.invalidateQueries({ queryKey });
      setBusy(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><KeyRound aria-hidden className="size-4 text-primary-text" />Portal access</CardTitle>
        {access && <StatusBadge kind="portal_access" status={access.status} />}
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {query.isError ? <QueryError error={query.error} onRetry={query.refetch} /> : !access ? <p role="status">Checking access…</p> : (
          <>
            <p>Last sign-in · {access.account?.lastLoginAt ? formatDateTime(access.account.lastLoginAt) : "Never"}</p>
            {access.code && (
              <div>
                <p>Code given {formatDateTime(access.code.createdAt)}{access.code.createdByName && " by " + access.code.createdByName}</p>
                <p>Expires {formatDateTime(access.code.expiresAt)} · {access.code.attemptsLeft} {access.code.attemptsLeft === 1 ? "try" : "tries"} left</p>
              </div>
            )}
            {canWrite && vendor.isActive && (
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => change(false)}>{access.account || access.code ? "Give a new code" : "Give a sign-in code"}</Button>
                {(access.status === "active" || access.code) && (
                  <Button variant="danger-ghost" disabled={busy} onClick={() => setConfirm(true)}>Remove access</Button>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
      {canWrite && issued && <IssuedCode issued={issued} close={() => setIssued(undefined)} />}
      <ConfirmDialog open={confirm && canWrite} onOpenChange={setConfirm} title="Remove access?"
        description={vendor.name + " is signed out now and can't sign in until you give a new code."}
        confirmLabel="Remove access" destructive loading={busy} onConfirm={() => change(true)} />
    </Card>
  );
}
