"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { roleScopeUpdateSchema, type DataScope, type RoleSummary } from "@hope/shared";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useLookups } from "@/components/shell/lookups-context";
import { useReadOnly } from "@/components/shell/session-context";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { fetchRoles, rolesKey, updateRoleScope } from "@/features/roles/api";

interface PendingChange {
  role: RoleSummary;
  dataScope: DataScope;
}

const accounts = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "account" : "accounts"}`;

const confirmLabels: Record<DataScope, string> = {
  all: "Show all records",
  role: "Share within the role",
  own: "Show own records only",
};

/** What switching means, in words, for the confirmation. */
function consequence({ role, dataScope }: PendingChange): string {
  if (dataScope === "role") {
    return `${accounts(role.activeUsers)} with this role will see the donors and donations added by anyone with this role, with their payments, receipts and allocations. Other people's records disappear from their screens.`;
  }
  return dataScope === "all"
    ? `${accounts(role.activeUsers)} with this role will see every donor's contact details and every donation, payment, receipt and allocation, whoever recorded them.${role.permissions.includes("users:manage") ? " They can also open a read-only view of other users' portals." : ""}`
    : `${accounts(role.activeUsers)} with this role will see only the donors they added and the donations they recorded, with their payments, receipts and allocations. Other people's records disappear from their screens at once.`;
}

/** Admin → Roles: which records each role sees (migration 0043). Super admins only. */
export function RolesView() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const readOnly = useReadOnly();
  const { statuses, statusLabel } = useLookups();
  const query = useQuery({ queryKey: rolesKey, queryFn: ({ signal }) => fetchRoles(signal) });
  const [pending, setPending] = useState<PendingChange | null>(null);
  const scopes = statuses("data_scope");

  const save = useMutation({
    mutationFn: ({ role, dataScope }: PendingChange) => updateRoleScope(role.code, { dataScope }),
    onSuccess: (saved) => {
      toast.success(
        `${saved.label} now sees ${statusLabel(saved.dataScope, "data_scope").toLowerCase()}`,
        {
          description: "The change applies within a few seconds, without signing anyone out.",
        },
      );
      void queryClient.invalidateQueries({ queryKey: rolesKey });
      // The role list in the page's lookups carries the setting too.
      router.refresh();
      setPending(null);
    },
    onError: (error) => toastProblem(error, "Couldn't change what the role sees"),
  });

  const roles = query.data ?? [];

  return (
    <>
      <PageHeader
        title="Roles"
        description="Choose all records, shared within the role or own records for each role."
      />
      <Card>
        <CardHeader>
          <div>
            <CardTitle>What each role sees</CardTitle>
            <CardDescription>
              <strong className="font-medium text-fg">All records</strong> includes every donor’s contact details and every donation.
              {" "}<strong className="font-medium text-fg">Shared within the role</strong> includes records added by anyone with the same role.
              {" "}<strong className="font-medium text-fg">Own records</strong> limits each person to records they added.
              Payments, receipts, allocations and photos follow the donation. Donor names, codes and projects stay visible to everyone.
              A super admin always sees all records.
            </CardDescription>
          </div>
        </CardHeader>

        {query.isPending ? (
          <TableSkeleton rows={5} columns={3} label="Roles" />
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : roles.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No roles"
            description="Roles are set up by the database migrations."
          />
        ) : (
          <TableContainer>
            <Table className="max-sm:block">
              <TableCaption>Roles and the records they see</TableCaption>
              <TableHeader className="max-sm:sr-only">
                <tr>
                  <TableHead>Role</TableHead>
                  <TableHead className="hidden sm:table-cell">Accounts</TableHead>
                  <TableHead>Sees</TableHead>
                </tr>
              </TableHeader>
              <TableBody className="max-sm:block">
                {roles.map((role) => (
                  <TableRow key={role.code} className="max-sm:block">
                    <TableCell className="max-sm:block max-sm:pb-0">
                      <p className="font-medium">{role.label}</p>
                      <p className="max-w-prose text-xs text-muted">{role.description}</p>
                    </TableCell>
                    <TableCell className="hidden text-sm tabular-nums sm:table-cell">
                      {accounts(role.activeUsers)}
                    </TableCell>
                    <TableCell className="max-sm:block sm:w-56">
                      {role.isSuper || readOnly ? (
                        <Badge tone={role.dataScope === "all" ? "primary" : "neutral"}>
                          {statusLabel(role.dataScope, "data_scope")}
                        </Badge>
                      ) : (
                        <Select
                          aria-label={`Records ${role.label} sees`}
                          value={role.dataScope}
                          disabled={save.isPending}
                          onChange={(event) => {
                            const result = roleScopeUpdateSchema.safeParse({ dataScope: event.target.value });
                            if (result.success) setPending({ role, ...result.data });
                          }}
                        >
                          {scopes.map((scope) => (
                            <option key={scope.code} value={scope.code}>
                              {scope.label}
                            </option>
                          ))}
                        </Select>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        <p className="border-t border-border px-5 py-3 text-xs text-muted">
          Each change is recorded in the audit log. Opening another user&apos;s portal requires
          access to all records and permission to manage staff accounts.
        </p>
      </Card>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => (open ? undefined : setPending(null))}
        title={
          pending
            ? `${pending.role.label}: ${statusLabel(pending.dataScope, "data_scope").toLowerCase()}?`
            : ""
        }
        description={pending ? consequence(pending) : ""}
        confirmLabel={pending ? confirmLabels[pending.dataScope] : "Confirm"}
        loading={save.isPending}
        onConfirm={() => (pending ? save.mutate(pending) : undefined)}
      />
    </>
  );
}
