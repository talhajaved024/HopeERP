"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Share2 } from "lucide-react";
import type { DonationFormLink } from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { Card, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { bffGet, bffPost } from "@/lib/bff-client";
import { toastProblem } from "@/lib/form-errors";
import { submissionKeys, submissionPath } from "./api";

export function FormLink() {
  const [action, confirm] = useState<"replace" | "close">();
  const client = useQueryClient();
  const queryKey = submissionKeys.link;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => bffGet<DonationFormLink>(submissionPath.link, signal),
    gcTime: 0,
  });
  const update = useMutation({
    mutationFn: (close: boolean) =>
      bffPost<DonationFormLink>(submissionPath.link + (close ? "/close" : ""), {}),
    onSuccess: (data) => {
      client.setQueryData(queryKey, data);
      confirm(undefined);
    },
    onError: (error) => toastProblem(error, "Couldn’t update your link"),
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  const url = query.data?.link?.url;
  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied");
    } catch {
      toast.error("Select the address and copy it manually.");
    }
  }
  return (
    <Card className="mb-4 space-y-3 p-4">
      <CardTitle>Your link</CardTitle>
      {query.isPending ? (
        <Skeleton role="status" aria-label="Loading your link" className="h-10" />
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : !url ? (
        <>
          <p className="text-sm text-muted">
            Create a reusable donation form link to share with donors.
          </p>
          <Button loading={update.isPending} onClick={() => update.mutate(false)}>
            Create my link
          </Button>
        </>
      ) : (
        <>
          <p
            className="rounded-input bg-muted p-3 font-mono text-sm break-all select-all"
            dir="ltr"
          >
            {url}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={copy}>
              <Copy aria-hidden="true" /> Copy
            </Button>
            <Button asChild>
              <a
                href={"https://wa.me/?text=" + encodeURIComponent(url)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Share2 aria-hidden="true" /> Share on WhatsApp
              </a>
            </Button>
            <Button
              className="sm:ms-auto"
              variant="secondary"
              disabled={update.isPending}
              onClick={() => confirm("replace")}
            >
              New link
            </Button>
            <Button
              variant="danger-ghost"
              disabled={update.isPending}
              onClick={() => confirm("close")}
            >
              Switch off
            </Button>
          </div>
          <ConfirmDialog
            open={!!action}
            onOpenChange={(open) => {
              if (!open) confirm(undefined);
            }}
            title={action === "close" ? "Switch off your link?" : "Create a new link?"}
            description={
              action === "close"
                ? "Donors will no longer be able to send donations through this link."
                : "The old link stops working at once. Donors who have it will need the new one."
            }
            destructive
            confirmLabel={action === "close" ? "Switch off" : "New link"}
            loading={update.isPending}
            onConfirm={() => update.mutate(action === "close")}
          />
        </>
      )}
    </Card>
  );
}
