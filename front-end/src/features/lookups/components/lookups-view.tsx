"use client";

import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Banknote, FolderKanban, ListChecks, Megaphone, Pencil, Plus, type LucideIcon } from "lucide-react";
import { useQueryState } from "nuqs";
import { LOOKUP_LABEL_MAX, type LookupItem, type LookupItemUpdate, type LookupList } from "@hope/shared";
import { ProjectSerials } from "./project-serials";
import { fetchProjectSeries, projectSeriesKey } from "../api";
import { ProjectGroups } from "./project-groups";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { useCan, useSession } from "@/components/shell/session-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { toastProblem } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";
import { createLookupItem, fetchLookupItems, lookupItemsKey, updateLookupItem } from "@/features/lookups/api";

interface TabInfo {
  list: LookupList;
  label: string;
  icon: LucideIcon;
  /** One entry, in words: "project name", "account". */
  noun: string;
  description: string;
  usedIn: string;
  placeholder: string;
  bankDetails: boolean;
}

/** The tabs, in the order the owner listed them. */
const TABS: readonly TabInfo[] = [
  {
    list: "project_names",
    label: "Projects",
    icon: FolderKanban,
    noun: "project",
    description: "These names appear in the Title list on the project form.",
    usedIn: "Choose a project to see or add its types.",
    placeholder: "e.g. Water",
    bankDetails: false,
  },
  {
    list: "payment_methods",
    label: "Paid Via",
    icon: Banknote,
    noun: "payment option",
    description: "Where money is received: bank accounts, wallets and other ways of paying, with their bank details.",
    usedIn: "Offered as Paid Via when a payment is recorded.",
    placeholder: "e.g. HC UBL",
    bankDetails: true,
  },
  {
    list: "donation_sources",
    label: "Source",
    icon: Megaphone,
    noun: "source",
    description: "Where a donation came from.",
    usedIn: "Offered as the Source when a donation is recorded.",
    placeholder: "e.g. WhatsApp - Instagram",
    bankDetails: false,
  },
];

interface Draft {
  label: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  details: string;
}

const toDraft = (item?: LookupItem): Draft => ({
  label: item?.label ?? "",
  bankName: item?.bankName ?? "",
  accountTitle: item?.accountTitle ?? "",
  accountNumber: item?.accountNumber ?? "",
  details: item?.details ?? "",
});

/** Add or edit one entry. `item` absent = add. */
function ItemDialog({ tab, item, onClose }: { tab: TabInfo; item?: LookupItem; onClose: () => void }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => toDraft(item));
  const [labelError, setLabelError] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  const save = useMutation({
    mutationFn: () => {
      const bank = tab.bankDetails
        ? {
            bankName: draft.bankName.trim() || null,
            accountTitle: draft.accountTitle.trim() || null,
            accountNumber: draft.accountNumber.trim() || null,
            details: draft.details.trim() || null,
          }
        : {};
      if (item) return updateLookupItem(tab.list, item.code, { label: draft.label.trim(), ...bank });
      // Creating: empty details are simply left out.
      const filled = Object.fromEntries(Object.entries(bank).filter(([, value]) => value !== null));
      return createLookupItem(tab.list, { label: draft.label.trim(), ...filled });
    },
    onSuccess: (saved) => {
      toast.success(item ? "Saved" : `${saved.label} added`, { description: item ? undefined : "It is now offered in the forms." });
      void queryClient.invalidateQueries({ queryKey: lookupItemsKey(tab.list) });
      // The forms read their lists from the page's lookups: load them again.
      router.refresh();
      onClose();
    },
    onError: (error) => {
      const message = isApiError(error) ? error.problem.errors?.find((e) => e.path.replace(/^body\./, "") === "label")?.message : undefined;
      if (message) setLabelError(message);
      else toastProblem(error, "Couldn't save the entry");
    },
  });

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setLabelError(null);
    if (draft.label.trim().length < 2) {
      setLabelError("Enter a name of at least 2 characters");
      return;
    }
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={onSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>{item ? `Edit ${tab.noun}` : `Add ${tab.noun}`}</DialogTitle>
            <DialogDescription>
              {item ? "Renaming changes the wording everywhere it is shown. Records that use it keep pointing to it." : tab.usedIn}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            <Field label="Name" required error={labelError ?? undefined}>
              {(control) => (
                <Input
                  {...control}
                  autoFocus
                  autoComplete="off"
                  maxLength={LOOKUP_LABEL_MAX[tab.list]}
                  placeholder={tab.placeholder}
                  value={draft.label}
                  onChange={(event) => set({ label: event.target.value })}
                />
              )}
            </Field>
            {tab.bankDetails ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Bank or provider" optional>
                    {(control) => (
                      <Input {...control} autoComplete="off" maxLength={120} placeholder="e.g. United Bank Limited" value={draft.bankName} onChange={(event) => set({ bankName: event.target.value })} />
                    )}
                  </Field>
                  <Field label="Account title" optional>
                    {(control) => (
                      <Input {...control} autoComplete="off" maxLength={160} value={draft.accountTitle} onChange={(event) => set({ accountTitle: event.target.value })} />
                    )}
                  </Field>
                </div>
                <Field label="Account number or IBAN" optional hint="The club's own receiving account, as given to donors.">
                  {(control) => (
                    <Input
                      {...control}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={60}
                      className="font-mono"
                      value={draft.accountNumber}
                      onChange={(event) => set({ accountNumber: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Other details" optional hint="Branch, mobile wallet number, or instructions.">
                  {(control) => <Textarea {...control} rows={2} maxLength={500} value={draft.details} onChange={(event) => set({ details: event.target.value })} />}
                </Field>
              </>
            ) : null}
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {item ? "Save changes" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ItemsTable({ tab, readOnly }: { tab: TabInfo; readOnly: boolean }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const query = useQuery({ queryKey: lookupItemsKey(tab.list), queryFn: ({ signal }) => fetchLookupItems(tab.list, signal) });
  const grouped = tab.list === "project_names";
  const series = useQuery({
    queryKey: projectSeriesKey,
    queryFn: ({ signal }) => fetchProjectSeries(signal),
    enabled: grouped,
  });
  const types = useQuery({
    queryKey: lookupItemsKey("project_types"),
    queryFn: ({ signal }) => fetchLookupItems("project_types", signal),
    enabled: grouped,
  });
  const [editing, setEditing] = useState<LookupItem | null>(null);
  const [adding, setAdding] = useState(false);
  const items = query.data?.data ?? [];

  const change = useMutation({
    mutationFn: ({ code, patch }: { code: string; patch: LookupItemUpdate }) => updateLookupItem(tab.list, code, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: lookupItemsKey(tab.list) });
      router.refresh();
    },
    onError: (error) => toastProblem(error, "Couldn't save the change"),
  });

  /** Swaps an entry with its neighbour: the order here is the order in every form. */
  const move = (index: number, by: -1 | 1) => {
    const a = items[index];
    const b = items[index + by];
    if (!a || !b) return;
    // Positions, not the stored numbers, so equal numbers still swap.
    change.mutate({ code: a.code, patch: { sortOrder: index + by } });
    change.mutate({ code: b.code, patch: { sortOrder: index } });
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{tab.label}</CardTitle>
          <CardDescription>
            {tab.description} {tab.usedIn}
          </CardDescription>
        </div>
        {readOnly ? null : (
          <Button onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            Add {tab.noun}
          </Button>
        )}
      </CardHeader>

      {grouped && series.data && <ProjectSerials series={series.data.data} readOnly={readOnly} />}
      {query.isPending || (grouped && (types.isPending || series.isPending)) ? (
        <TableSkeleton rows={5} columns={tab.bankDetails ? 4 : 3} label={tab.label} />
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : grouped && series.isError ? (
        <QueryError error={series.error} onRetry={() => void series.refetch()} />
      ) : grouped && types.isError ? (
        <QueryError error={types.error} onRetry={() => void types.refetch()} />
      ) : grouped && (items.length > 0 || types.data?.data.length) ? (
        <ProjectGroups series={series.data?.data ?? []} projects={items} types={types.data?.data ?? []} readOnly={readOnly} onEdit={setEditing} />
      ) : items.length === 0 ? (
        <EmptyState icon={ListChecks} title="Nothing in this list yet" description={`Add the first ${tab.noun}; it is then offered in the forms.`} />
      ) : (
        <TableContainer>
          <Table>
            <TableCaption>{tab.label}</TableCaption>
            <TableHeader>
              <tr>
                <TableHead>Name</TableHead>
                {tab.bankDetails ? <TableHead className="hidden md:table-cell">Bank details</TableHead> : null}
                <TableHead>Status</TableHead>
                {readOnly ? null : (
                  <TableHead className="text-end">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                )}
              </tr>
            </TableHeader>
            <TableBody>
              {items.map((item, index) => (
                <TableRow key={item.code} className={cn(!item.isActive && "text-muted")}>
                  <TableCell className="font-medium">{item.label}</TableCell>
                  {tab.bankDetails ? (
                    <TableCell className="hidden md:table-cell">
                      {item.bankName || item.accountTitle || item.accountNumber ? (
                        <div className="text-sm">
                          <p>{[item.bankName, item.accountTitle].filter(Boolean).join(" · ")}</p>
                          {item.accountNumber ? <p className="font-mono text-xs text-muted">{item.accountNumber}</p> : null}
                        </div>
                      ) : (
                        <span className="text-muted">No bank details</span>
                      )}
                    </TableCell>
                  ) : null}
                  <TableCell>
                    <Badge tone={item.isActive ? "success" : "neutral"}>{item.isActive ? "In use" : "Switched off"}</Badge>
                  </TableCell>
                  {readOnly ? null : (
                    <TableCell className="text-end">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="icon-sm" disabled={index === 0 || change.isPending} onClick={() => move(index, -1)} aria-label={`Move ${item.label} up`}>
                          <ArrowUp aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={index === items.length - 1 || change.isPending}
                          onClick={() => move(index, 1)}
                          aria-label={`Move ${item.label} down`}
                        >
                          <ArrowDown aria-hidden="true" />
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setEditing(item)} aria-label={`Edit ${item.label}`}>
                          <Pencil aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={change.isPending}
                          onClick={() => change.mutate({ code: item.code, patch: { isActive: !item.isActive } })}
                          aria-label={item.isActive ? `Switch off ${item.label}` : `Switch on ${item.label}`}
                        >
                          {item.isActive ? "Switch off" : "Switch on"}
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      <p className="border-t border-border px-5 py-3 text-xs text-muted">
        Entries are switched off, never deleted: records that already use one keep it. A switched-off entry is no longer offered in the forms.
      </p>

      {!readOnly && adding ? <ItemDialog tab={tab} onClose={() => setAdding(false)} /> : null}
      {!readOnly && editing ? <ItemDialog key={editing.code} tab={tab} item={editing} onClose={() => setEditing(null)} /> : null}
    </Card>
  );
}

/** Admin → Lookups: the lists behind the dropdowns of the project, payment and donation forms. */
export function LookupsView() {
  const { permissions } = useSession();
  const readOnly = !useCan("settings:manage");
  const [selected, setSelected] = useQueryState("tab", { defaultValue: TABS[0]?.list ?? "project_names", history: "replace" });
  const tab = TABS.find((t) => t.list === selected) ?? TABS[0];
  if (!tab || !permissions.includes("settings:manage")) return null;

  return (
    <>
      <PageHeader title="Lookups" description="Manage projects, payment options and donation sources. Each project type belongs to one project." />
      <div role="tablist" aria-label="Lookup lists" className="mb-4 flex gap-1 overflow-x-auto rounded-input border border-border bg-muted p-1 sm:inline-flex">
        {TABS.map(({ list, label, icon: Icon }) => {
          const active = list === tab.list;
          return (
            <button
              key={list}
              type="button"
              role="tab"
              id={`lookup-tab-${list}`}
              aria-selected={active}
              aria-controls="lookup-panel"
              onClick={() => void setSelected(list)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center gap-2 rounded-[6px] px-3 text-sm font-medium whitespace-nowrap transition-colors",
                active ? "border border-border bg-surface text-fg shadow-xs" : "text-fg/75 hover:text-fg",
              )}
            >
              <Icon className="hidden size-4 sm:block" aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>
      <div id="lookup-panel" role="tabpanel" aria-labelledby={`lookup-tab-${tab.list}`}>
        {/* Keyed: each list has its own data and its own open dialogs. */}
        <ItemsTable key={tab.list} tab={tab} readOnly={readOnly} />
      </div>
    </>
  );
}
