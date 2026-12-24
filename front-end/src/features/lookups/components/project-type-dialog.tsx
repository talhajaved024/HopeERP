"use client";

import { SearchableSelect } from "@/components/ui/combobox";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { Controller, useForm, useWatch } from "react-hook-form";
import {
  lookupItemCreateSchema,
  LOOKUP_LABEL_MAX,
  serialSeriesFor,
  projectSeriesSchema,
  type LookupItemCreate,
  type LookupItemCreateInput,
  type ProjectSeriesInfo,
  type LookupItem,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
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
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { createLookupItem, lookupItemsKey, updateLookupItem } from "../api";

export type TypeTarget =
  { project: LookupItem; type?: never } | { type: LookupItem; project?: never };

export function ProjectTypeDialog({
  target,
  projects,
  series,
  onClose,
}: {
  target: TypeTarget;
  projects: LookupItem[];
  series: ProjectSeriesInfo[];
  onClose: (saved?: LookupItem) => void;
}) {
  const { type, project } = target;
  const router = useRouter();
  const client = useQueryClient();
  const {
    register,
    control,
    clearErrors,
    setValue,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LookupItemCreateInput, unknown, LookupItemCreate>({
    resolver: schemaResolver(lookupItemCreateSchema),
    defaultValues: {
      label: type?.label ?? "",
      serialSeries: type?.serialSeries,
      projectCode: project?.code ?? type?.projectCode ?? "",
    },
  });
  // Undefined follows the name. Null is an explicit choice of no serial.
  const choice = useWatch({ control, name: "serialSeries" });
  const name = useWatch({ control, name: "label" });
  const serialSeries = choice === undefined ? serialSeriesFor(name) : choice;
  const submit = handleSubmit(async ({ label, projectCode }) => {
    try {
      const saved = type
        ? await updateLookupItem("project_types", type.code, { label, projectCode, serialSeries })
        : await createLookupItem("project_types", { label, projectCode, serialSeries });
      toast.success(type ? "Type updated" : "Type added");
      void client.invalidateQueries({ queryKey: lookupItemsKey("project_types") });
      router.refresh();
      onClose(saved);
    } catch (error) {
      if (!applyProblemToForm(error, setError, ["label", "projectCode", "serialSeries"]))
        toastProblem(error, "Couldn't save the type");
    }
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
          <DialogHeader>
            <DialogTitle className="break-words">
              {project ? "Add a type to " + project.label : "Edit type"}
            </DialogTitle>
            <DialogDescription>
              {type
                ? "Changing the name or project leaves existing project records unchanged."
                : "This type belongs to the selected project name."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            <Field label="Name" required error={errors.label?.message}>
              {(control) => (
                <Input
                  {...control}
                  autoFocus
                  autoComplete="off"
                  maxLength={LOOKUP_LABEL_MAX.project_types}
                  {...register("label")}
                />
              )}
            </Field>
            <Field label="Project" required error={errors.projectCode?.message}>
              {(c) => (
                <Controller
                  name="projectCode"
                  control={control}
                  render={({ field }) => (
                    <SearchableSelect {...c} {...field} disabled={!!project}>
                      {!project && !type.projectCode && (
                        <option value="" disabled>
                          Choose project
                        </option>
                      )}
                      {projects.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.label}
                          {!p.isActive ? " (switched off)" : ""}
                        </option>
                      ))}
                    </SearchableSelect>
                  )}
                />
              )}
            </Field>
            <Field
              label="Serial"
              error={errors.serialSeries?.message}
              hint={type ? "Applies to projects added from now on." : undefined}
            >
              {(field) => (
                <Select
                  {...field}
                  value={serialSeries ?? ""}
                  onChange={next => {
                    setValue(
                      "serialSeries",
                      projectSeriesSchema.safeParse(next).data ?? null,
                    );
                    clearErrors("serialSeries");
                  }}
                >
                  <option value="">None (HP-…)</option>
                  {series.map((row) => (
                    <option key={row.code} value={row.code}>
                      {row.prefix}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" disabled={isSubmitting} onClick={() => onClose()}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              {type ? "Save changes" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
