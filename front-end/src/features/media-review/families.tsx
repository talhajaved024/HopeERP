"use client";

import type { ColumnDef } from "@tanstack/react-table";
import type { FamilySubmission } from "@hope/shared";
import { DataTable } from "@/components/data-table";
import Link from "@/components/shell/portal-link";
import { useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { FormAlert } from "@/components/ui/form";
import { StatusBadge } from "@/components/ui/status-badge";
import { useDecision } from "./decisions";

export function Families({ rows }: { rows: FamilySubmission[] }) {
  const writable = useCan("media:review");
  const decision = useDecision(() => {});
  const columns: ColumnDef<FamilySubmission>[] = [
    { header: "Head of family", cell: ({ row }) => <strong>{row.original.headOfFamily}</strong> },
    { header: "Families", cell: ({ row }) => <><span className="lg:hidden">Families · </span>{row.original.familyCount}</> },
    { header: "People", cell: ({ row }) => <><span className="lg:hidden">People · </span>{row.original.peopleCount ?? "—"}</> },
    { header: "Contact", cell: ({ row }) => <><span className="lg:hidden">Contact · </span>{row.original.contact || "—"}</> },
    { header: "Notes", cell: ({ row }) => <p className="min-w-32 max-w-64 whitespace-pre-wrap [overflow-wrap:anywhere]"><span className="lg:hidden">Notes · </span>{row.original.notes || "—"}</p> },
    { header: "Project", cell: ({ row: { original: f } }) => (
      <Link className="text-primary-text hover:underline" href={"/projects/" + f.projectId}>{f.projectTitle} <CodeText>{f.projectCode}</CodeText></Link>
    ) },
    { header: "Vendor", cell: ({ row }) => <><span className="lg:hidden">Vendor · </span>{row.original.vendor.name} <CodeText>{row.original.vendor.vendorCode}</CodeText></> },
    { header: "Review", cell: ({ row: { original: f } }) => (
      <div className="grid gap-2">
        <StatusBadge kind="review_status" status={f.status} />
        {f.decisionNote && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{f.decisionNote}</p>}
        {writable && f.status === "pending" && (
          <div className="flex gap-1">
            <Button disabled={decision.busy} onClick={() => decision.approve({ family: f.id })}>Approve</Button>
            <Button disabled={decision.busy} variant="danger-ghost" onClick={() => decision.reject({ family: f.id })}>Reject…</Button>
          </div>
        )}
      </div>
    ) },
  ];
  return (
    <>
      {decision.conflict && <FormAlert className="m-3">{decision.conflict}</FormAlert>}
      <div className="max-lg:[&_thead]:sr-only max-lg:[&_tbody_tr]:grid max-lg:[&_tbody_tr]:gap-1 max-lg:[&_tbody_tr]:p-4 max-lg:[&_td]:p-0 max-lg:[&_td]:[overflow-wrap:anywhere] max-lg:[&_td:last-child]:pt-2">
        <DataTable columns={columns} data={rows} caption="Family submissions" getRowId={f => f.id}
          empty={<p className="p-5 text-sm text-muted">No families match these filters.</p>} />
      </div>
      {decision.rejection}
    </>
  );
}
