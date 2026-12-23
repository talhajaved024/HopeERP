"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Copy, Expand, IdCard, Landmark, Pencil, Phone, Power } from "lucide-react";
import type { Vendor, VendorImage } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { DetailPageSkeleton } from "@/components/page-skeletons";
import { QueryError } from "@/components/query-error";
import Link from "@/components/shell/portal-link";
import { useCan, useSession } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { CodeText } from "@/components/ui/code-text";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { StatusBadge, ToneBadge } from "@/components/ui/status-badge";
import { toast } from "@/components/ui/toaster";
import { UserAvatar } from "@/components/ui/user-avatar";
import { VendorFormSheet } from "@/features/lazy-forms";
import { toastProblem } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { can } from "@/lib/rbac";
import { fetchVendor, updateVendor, vendorKeys } from "../api";
import { imageQueryOptions, useVendorSaved } from "../use-vendors";
import { PortalAccess } from "./portal-access";
import { VendorDetailsStatus } from "./vendor-labels";

function DocumentPicture({
  label,
  image,
  code,
}: {
  label: string;
  image: VendorImage | null;
  code: string;
}) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-xs font-medium text-muted">{label}</p>
      {image ? (
        <Dialog>
          <DialogTrigger asChild>
            <button
              type="button"
              aria-label={"Enlarge " + label}
              className="group relative flex aspect-[1.6] w-full items-center justify-center overflow-hidden rounded-input border border-border bg-muted hover:border-primary"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived storage URL */}
              <img
                src={image.thumbUrl}
                alt={label}
                referrerPolicy="no-referrer"
                className="size-full object-contain"
              />
              <span className="absolute end-1.5 bottom-1.5 rounded-input bg-surface p-1.5 shadow-soft group-hover:text-primary-text">
                <Expand className="size-4" aria-hidden="true" />
              </span>
            </button>
          </DialogTrigger>
          <DialogContent size="xl">
            <DialogHeader>
              <DialogTitle>{label}</DialogTitle>
              <DialogDescription>{code}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              {/* eslint-disable-next-line @next/next/no-img-element -- do not cache CNICs through the image optimiser */}
              <img
                src={image.url}
                alt={label}
                referrerPolicy="no-referrer"
                className="max-h-[70dvh] w-full object-contain"
              />
            </DialogBody>
          </DialogContent>
        </Dialog>
      ) : (
        <div className="grid aspect-[1.6] place-items-center rounded-input border border-dashed border-border text-xs text-muted">
          Not added
        </div>
      )}
    </div>
  );
}

async function copyAccount(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success("Account number copied");
  } catch {
    toast.error("Couldn’t copy the account number");
  }
}

function BankDetails({ vendor }: { vendor: Vendor }) {
  const { bankName, accountTitle, accountNumber } = vendor;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Landmark aria-hidden="true" className="size-4 text-primary-text" />
          Bank details
        </CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="space-y-3 text-sm [overflow-wrap:anywhere]">
          <div>
            <dt className="text-xs text-muted">Bank name</dt>
            <dd>{bankName ?? "Not added"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Account title</dt>
            <dd>{accountTitle ?? "Not added"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Account number</dt>
            <dd className="flex items-center gap-2">
              {accountNumber ? (
                <>
                  <CodeText className="min-w-0 whitespace-normal select-all">
                    {accountNumber}
                  </CodeText>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Copy account number"
                    onClick={() => void copyAccount(accountNumber)}
                  >
                    <Copy aria-hidden="true" />
                  </Button>
                </>
              ) : (
                "Not added"
              )}
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

export function VendorDetailView({ id }: { id: string }) {
  const allowed = can(useSession().permissions, "vendors:manage");
  const canWrite = useCan("vendors:manage");
  const query = useQuery({
    queryKey: vendorKeys.detail(id),
    queryFn: ({ signal }) => fetchVendor(id, signal),
    enabled: allowed,
    ...imageQueryOptions,
  });
  const saved = useVendorSaved();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!allowed) return null;
  if (query.isError && (!query.data || (isApiError(query.error) && query.error.status < 500)))
    return <QueryError error={query.error} onRetry={() => void query.refetch()} />;
  const vendor = query.data;
  if (!vendor) return <DetailPageSkeleton actions={2} second="table" />;
  const toggle = async () => {
    setBusy(true);
    try {
      const changed = await updateVendor(id, { isActive: !vendor.isActive });
      await saved(changed);
      setConfirming(false);
      toast.success(changed.isActive ? "Vendor switched on" : "Vendor switched off");
    } catch (error) {
      toastProblem(error, "Couldn't change vendor status");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader
        eyebrow={
          <Link
            href="/vendors"
            className="inline-flex items-center gap-1 rounded-sm hover:text-primary-text"
          >
            Vendors <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            <UserAvatar size="lg" name={vendor.name} url={vendor.photo?.thumbUrl} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {vendor.name}
              <span className="mt-1 flex flex-wrap items-center gap-2 font-sans font-normal">
                <CodeText>{vendor.vendorCode}</CodeText>
                <ToneBadge
                  label={vendor.isActive ? "In use" : "Switched off"}
                  tone={vendor.isActive ? "success" : "neutral"}
                />
              </span>
            </span>
          </span>
        }
        actions={
          canWrite && (
            <>
              <Button
                variant="secondary"
                onClick={() => (vendor.isActive ? setConfirming(true) : void toggle())}
                disabled={busy}
              >
                <Power aria-hidden="true" />
                {vendor.isActive ? "Switch off" : "Switch on"}
              </Button>
              <Button disabled={busy} onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
                Edit
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-4">
        <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
          <p className="flex items-center gap-2 tabular-nums">
            <Phone className="size-4 text-primary-text" aria-hidden="true" />
            <span className="sr-only">Phone </span>
            {vendor.phone}
          </p>
          <VendorDetailsStatus missing={vendor.missing} />
        </Card>
        <PortalAccess key={vendor.id} vendor={vendor} canWrite={canWrite} />
        <div className="grid gap-4 md:grid-cols-2">
          <BankDetails vendor={vendor} />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <IdCard className="size-4 text-primary-text" aria-hidden="true" />
                Identity documents
              </CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3">
              <DocumentPicture
                label="CNIC front"
                image={vendor.cnicFront}
                code={vendor.vendorCode}
              />
              <DocumentPicture label="CNIC back" image={vendor.cnicBack} code={vendor.vendorCode} />
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Projects ({vendor.projectCount})</CardTitle>
          </CardHeader>
          {vendor.projects.length === 0 ? (
            <CardContent className="text-sm text-muted">No projects assigned yet.</CardContent>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {vendor.projects.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
                >
                  <Link
                    href={"/projects/" + p.id}
                    className="flex min-w-0 flex-wrap items-baseline gap-2 rounded-sm font-medium text-primary-text hover:underline"
                  >
                    <CodeText>{p.projectCode}</CodeText>
                    <span className="[overflow-wrap:anywhere]">{p.title}</span>
                  </Link>
                  <StatusBadge status={p.status} kind="project_status" />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      {canWrite && (
        <>
          <VendorFormSheet open={editing} vendor={vendor} onOpenChange={setEditing} />
          <ConfirmDialog
            title={"Switch off " + vendor.vendorCode + "?"}
            open={confirming && vendor.isActive}
            onOpenChange={setConfirming}
            description="It is no longer offered for projects. Projects that have it keep it. Switching off also ends their portal access and signs them out."
            confirmLabel="Switch off"
            loading={busy}
            onConfirm={() => void toggle()}
          />
        </>
      )}
    </>
  );
}
