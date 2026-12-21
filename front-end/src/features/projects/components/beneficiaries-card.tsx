"use client";

import { useCan } from "@/components/shell/session-context";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { Lock, Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import {
  beneficiaryCreateSchema,
  beneficiaryUpdateSchema,
  type Beneficiary,
  type BeneficiaryCreate,
  type BeneficiaryUpdate,
} from "@hope/shared";
import { QueryError } from "@/components/query-error";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { TableSkeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCaption, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import {
  useBeneficiaries,
  useCreateBeneficiary,
  useDeleteBeneficiary,
  useUpdateBeneficiary,
} from "@/features/projects/hooks/use-projects";

interface BeneficiaryFormValues {
  headOfFamily: string;
  familyCount: string;
  peopleCount: string;
  contact: string;
  notes: string;
}

const FIELDS = ["headOfFamily", "familyCount", "peopleCount", "contact", "notes"] as const;

function BeneficiaryForm({
  projectId,
  beneficiary,
  onClose,
}: {
  projectId: string;
  beneficiary: Beneficiary | null;
  onClose: () => void;
}) {
  const isEdit = beneficiary !== null;
  const create = useCreateBeneficiary(projectId);
  const update = useUpdateBeneficiary(projectId, beneficiary?.id ?? "");

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<BeneficiaryFormValues, unknown, BeneficiaryCreate | BeneficiaryUpdate>({
    resolver: isEdit
      ? schemaResolver<BeneficiaryFormValues, typeof beneficiaryUpdateSchema>(beneficiaryUpdateSchema)
      : schemaResolver<BeneficiaryFormValues, typeof beneficiaryCreateSchema>(beneficiaryCreateSchema),
    defaultValues: {
      headOfFamily: beneficiary?.headOfFamily ?? "",
      familyCount: String(beneficiary?.familyCount ?? 1),
      peopleCount: beneficiary?.peopleCount?.toString() ?? "",
      contact: beneficiary?.contact ?? "",
      notes: beneficiary?.notes ?? "",
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      if (isEdit) await update.mutateAsync(values as BeneficiaryUpdate);
      else await create.mutateAsync(values as BeneficiaryCreate);
      toast.success(isEdit ? "Beneficiary updated" : "Beneficiary added");
      onClose();
    } catch (error) {
      if (applyProblemToForm(error, setError, FIELDS) === 0) toastProblem(error, "Couldn't save the beneficiary");
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>{isEdit ? "Edit beneficiary" : "Add beneficiary"}</DialogTitle>
        <DialogDescription>A family, or a group of families, served by this project.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <Field label="Head of family" optional error={errors.headOfFamily?.message}>
          {(control) => <Input {...control} autoComplete="off" autoFocus {...register("headOfFamily")} />}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Families" required error={errors.familyCount?.message}>
            {(control) => <Input {...control} type="number" inputMode="numeric" min={1} step={1} className="tabular" {...register("familyCount")} />}
          </Field>
          <Field label="People" optional error={errors.peopleCount?.message}>
            {(control) => <Input {...control} type="number" inputMode="numeric" min={1} step={1} className="tabular" {...register("peopleCount")} />}
          </Field>
        </div>
        <Field label="Contact" optional error={errors.contact?.message} hint="Stored encrypted. Only visible to staff who can edit projects.">
          {(control) => <Input {...control} autoComplete="off" {...register("contact")} />}
        </Field>
        <Field label="Notes" optional error={errors.notes?.message}>
          {(control) => <Textarea {...control} rows={3} {...register("notes")} />}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting} disabled={isEdit && !isDirty}>
          {isEdit ? "Save changes" : "Add beneficiary"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Beneficiaries editor on the project page (docs/01-frontend.md §4, `/projects/[id]`). */
export function BeneficiariesCard({ projectId, canWrite }: { projectId: string; canWrite: boolean }) {
  const canRemove = useCan("records:remove") && canWrite;
  const query = useBeneficiaries(projectId);
  const remove = useDeleteBeneficiary(projectId);
  const [form, setForm] = useState<{ beneficiary: Beneficiary | null } | null>(null);
  const [deleting, setDeleting] = useState<Beneficiary | null>(null);

  const beneficiaries = query.data?.data ?? [];
  const families = beneficiaries.reduce((sum, b) => sum + b.familyCount, 0);

  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(deleting.id, {
      onSuccess: () => {
        toast.success("Beneficiary removed");
        setDeleting(null);
      },
      onError: (error) => toastProblem(error, "Couldn't remove the beneficiary"),
    });
  };

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Beneficiaries</CardTitle>
          <CardDescription>
            {beneficiaries.length > 0
              ? `${families} ${families === 1 ? "family" : "families"} served.`
              : "Families served by this project."}
          </CardDescription>
        </div>
        {canWrite ? (
          <Button variant="secondary" size="sm" onClick={() => setForm({ beneficiary: null })}>
            <Plus aria-hidden="true" />
            Add
          </Button>
        ) : null}
      </CardHeader>

      {query.isPending ? (
        <TableSkeleton rows={3} columns={4} />
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : beneficiaries.length === 0 ? (
        <EmptyState icon={UsersRound} title="No beneficiaries yet" description="Record the families this project serves." />
      ) : (
        <TableContainer>
          <Table>
            <TableCaption>Beneficiaries</TableCaption>
            <TableHeader>
              <tr>
                <TableHead>Head of family</TableHead>
                <TableHead className="text-end">Families</TableHead>
                <TableHead className="hidden text-end sm:table-cell">People</TableHead>
                <TableHead className="hidden md:table-cell">Contact</TableHead>
                {canWrite ? (
                  <TableHead className="w-24">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                ) : null}
              </tr>
            </TableHeader>
            <TableBody>
              {beneficiaries.map((beneficiary) => (
                <TableRow key={beneficiary.id}>
                  <TableCell>
                    <span className="font-medium">{beneficiary.headOfFamily ?? "—"}</span>
                    {beneficiary.notes ? <p className="max-w-md truncate text-xs text-muted">{beneficiary.notes}</p> : null}
                  </TableCell>
                  <TableCell className="tabular text-end">{beneficiary.familyCount}</TableCell>
                  <TableCell className="tabular hidden text-end sm:table-cell">{beneficiary.peopleCount ?? "—"}</TableCell>
                  <TableCell className="hidden md:table-cell">
                    {beneficiary.contact ? (
                      <span className="tabular">{beneficiary.contact}</span>
                    ) : beneficiary.hasContact ? (
                      <span className="inline-flex items-center gap-1 text-muted">
                        <Lock className="size-3.5" aria-hidden="true" />
                        On file
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </TableCell>
                  {canWrite ? (
                    <TableCell className="text-end whitespace-nowrap">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit beneficiary ${beneficiary.headOfFamily ?? ""}`.trim()}
                        onClick={() => setForm({ beneficiary })}
                      >
                        <Pencil aria-hidden="true" />
                      </Button>
                      {canRemove && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove beneficiary ${beneficiary.headOfFamily ?? ""}`.trim()}
                          onClick={() => setDeleting(beneficiary)}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {canWrite ? (
        <>
          <Dialog open={form !== null} onOpenChange={(open) => !open && setForm(null)}>
            <DialogContent>
              {form ? <BeneficiaryForm projectId={projectId} beneficiary={form.beneficiary} onClose={() => setForm(null)} /> : null}
            </DialogContent>
          </Dialog>
          {canRemove && (
            <ConfirmDialog
              open={deleting !== null}
              onOpenChange={(open) => !open && setDeleting(null)}
              title="Remove this beneficiary?"
              description={`${deleting?.headOfFamily ?? "This record"} will be removed from the project. This cannot be undone.`}
              confirmLabel="Remove"
              destructive
              loading={remove.isPending}
              onConfirm={confirmDelete}
            />
          )}
        </>
      ) : null}
    </Card>
  );
}
