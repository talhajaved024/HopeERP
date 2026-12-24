"use client";

import { SearchableSelect } from "@/components/ui/combobox";
import { DatePicker } from "@/components/ui/date-picker";
import { useEditConflict } from "@/features/use-edit-conflict";
import { fetchProject } from "../api";
import { useState } from "react";
import { isApiError } from "@/lib/problem";
import { ProjectVendorField, useVendorOptions } from "./project-vendor-field";
import { Controller, useForm, useWatch } from "react-hook-form";
import {
  COMPLETION_REASON_MAX,
  DEFAULT_CURRENCY,
  INITIAL_PROJECT_STATUSES,
  checkProjectStatus,
  projectTypesFor,
  projectCreateSchema,
  projectUpdateSchema,
  type Project,
  type ProjectCreate,
  type ProjectUpdate,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { Field, FormAlert } from "@/components/ui/form";
import { Input, NumberInput } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useLookups } from "@/components/shell/lookups-context";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { useCreateProject, useUpdateProject } from "@/features/projects/hooks/use-projects";

interface ProjectFormValues {
  title: string;
  projectType: string;
  vendorId: string;
  representative: string;
  deploymentArea: string;
  address: string;
  mapsUrl: string;
  latitude: string;
  longitude: string;
  estimatedCost: string;
  currency: string;
  status: string;
  progressPct: string;
  startDate: string;
  completionDate: string;
  completionReason: string;
}

const FIELDS = [
  "title",
  "projectType",
  "vendorId",
  "representative",
  "deploymentArea",
  "address",
  "mapsUrl",
  "latitude",
  "longitude",
  "estimatedCost",
  "currency",
  "status",
  "progressPct",
  "startDate",
  "completionDate",
  "completionReason",
] as const;

function toFormValues(project: Project | null): ProjectFormValues {
  return {
    title: project?.title ?? "",
    projectType: project?.projectType ?? "",
    vendorId: project?.vendor?.id ?? "",
    representative: project?.representative ?? "",
    deploymentArea: project?.deploymentArea ?? "",
    address: project?.address ?? "",
    mapsUrl: project?.mapsUrl ?? "",
    latitude: project?.latitude?.toString() ?? "",
    longitude: project?.longitude?.toString() ?? "",
    estimatedCost: project?.estimatedCost ?? "",
    currency: project?.currency ?? DEFAULT_CURRENCY,
    status: project?.status ?? "planned",
    progressPct: String(project?.progressPct ?? 0),
    startDate: project?.startDate ?? "",
    completionDate: project?.completionDate ?? "",
    completionReason: "",
  };
}

interface ProjectFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present = edit that project; absent = create. */
  project?: Project | null;
  onSaved?: (project: Project) => void;
}

export function ProjectFormSheet({ open, onOpenChange, project, onSaved }: ProjectFormSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        {/* Mounted only while open, so every opening starts from fresh values. */}
        <ProjectForm
          project={project ?? null}
          onSaved={onSaved}
          onClose={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

function ProjectForm({
  project: initial,
  onSaved,
  onClose,
}: {
  project: Project | null;
  onSaved?: (project: Project) => void;
  onClose: () => void;
}) {
  const isEdit = initial !== null;
  const { statuses, projectNames, projectTypes } = useLookups();
  // Title and Type are picked from the lists an administrator manages (Admin → Lookups). A
  // project saved before the lists existed keeps its own wording as an extra option.
  const withCurrent = (options: readonly { label: string }[], current: string | undefined) => {
    const labels = Array.from(new Set(options.map((o) => o.label)));
    return current && !labels.includes(current) ? [current, ...labels] : labels;
  };
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const create = useCreateProject(idempotencyKey);
  const update = useUpdateProject(initial?.id ?? "");

  const form = useForm<ProjectFormValues, unknown, ProjectCreate | ProjectUpdate>({
    // "" clears a field on edit (→ null) and means "not provided" on create (→ undefined).
    resolver: isEdit
      ? schemaResolver<ProjectFormValues, typeof projectUpdateSchema>(projectUpdateSchema)
      : schemaResolver<ProjectFormValues, typeof projectCreateSchema>(projectCreateSchema),
    defaultValues: toFormValues(initial),
  });
  const conflict = useEditConflict(initial, form, current => fetchProject(current.id), toFormValues, ["title", "projectType"]);
  const project = conflict.record;
  const titleOptions = withCurrent(projectNames, project?.title);
  const currencyLocked = initial !== null && initial.allocated !== "0.00";
  const {
    register,
    handleSubmit,
    setValue,
    clearErrors,
    setError,
    control,
    formState: { errors, isSubmitting, isDirty },
  } = form;
  const title = useWatch({ control, name: "title" });
  const vendors = useVendorOptions();
  const vendorId = useWatch({ control, name: "vendorId" });
  const catalog = { projectNames, projectTypes };
  const available = title ? projectTypesFor(catalog, title) : [];
  const originalType = title === project?.title ? project.projectType : null;
  const typeOptions = withCurrent(available ?? projectTypes, originalType ?? undefined);
  const needsType = (available === undefined || available.length > 0) && !(title === project?.title && !project.projectType);
  const changeTitle = (next: string) => {
    const options = next ? projectTypesFor(catalog, next) : [];
    const allowed = withCurrent(options ?? projectTypes, undefined);
    // Restore the saved value when returning to the original title.
    // Equal labels on different parents represent separate types.
    const value = next === project?.title ? project.projectType : allowed.length === 1 ? allowed[0] : "";
    setValue("projectType", value ?? "", { shouldDirty: true });
    clearErrors("projectType");
  };
  const status = useWatch({ control, name: "status" });
  const estimatedCost = useWatch({ control, name: "estimatedCost" });
  // A new project has no donations allocated yet, so it starts as Planned (or Cancelled).
  const statusOptions = statuses("project_status").filter(
    (s) => isEdit || INITIAL_PROJECT_STATUSES.some((code) => code === s.code),
  );
  // What moving to the chosen status needs, by the rules the API enforces (shown before saving).
  const statusCheck =
    project && status !== project.status
      ? checkProjectStatus(status as Project["status"], {
          estimatedCost: estimatedCost.trim() || null,
          allocated: initial?.allocated ?? project.allocated,
        })
      : null;
  const needsReason = statusCheck?.ok === true && statusCheck.shortfall !== null;

  const onSubmit = handleSubmit(async (values) => {
    // Never clear a saved association because the options request failed.
    if (!vendors.isSuccess || vendorId === (project?.vendor?.id ?? "")) delete values.vendorId;
    // An unchanged older record may have no type even if its title now has types.
    if (needsType && !values.projectType) {
      setError("projectType", { message: "Choose a project type" }, { shouldFocus: true });
      return;
    }
    try {
      // The reason only belongs to a completion below the estimate; the create form has no such field.
      if (!needsReason && "completionReason" in values) delete values.completionReason;
      const saved = isEdit
        ? await update.mutateAsync({ ...values as ProjectUpdate, expectedRevision: conflict.revision })
        : await create.mutateAsync(values as ProjectCreate);
      toast.success(isEdit ? "Project updated" : "Project created", {
        description: `${saved.title} · ${saved.projectCode}`,
      });
      onSaved?.(saved);
      onClose();
    } catch (error) {
      if (conflict.handle(error)) return;
      if (!isEdit && isApiError(error) && error.slug === "idempotency-key-reused") {
        setError("root", { message: error.problem.detail ?? error.problem.title });
        return;
      }
      if (applyProblemToForm(error, setError, FIELDS) === 0)
        toastProblem(error, "Couldn't save the project");
    }
  });

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <SheetHeader>
        <SheetTitle>{isEdit ? "Edit project" : "New project"}</SheetTitle>
        <SheetDescription>
          {project ? (
            <>
              Editing <CodeText>{project.projectCode}</CodeText>. Changes are recorded in the audit
              log.
            </>
          ) : (
            "The project code is generated automatically when you save."
          )}
        </SheetDescription>
      </SheetHeader>

      <SheetBody className="flex flex-col gap-4">
        {conflict.notice}
        <Field
          label="Title"
          required
          latest={conflict.latest("title")} error={errors.title?.message}
          hint={titleOptions.length > 0 ? "From the Projects list in Admin → Lookups" : "No project names yet: an administrator adds them in Admin → Lookups"}
        >
          {(control) => (
            <Controller
              name="title"
              control={form.control}
              render={({ field }) => (
                <SearchableSelect
                  {...control}
                  autoFocus
                  {...field}
                  onChange={(value) => {
                    field.onChange(value)
                    changeTitle(value)
                  }}
                >
                  <option value="">Choose a project…</option>
                  {titleOptions.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </SearchableSelect>
              )}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Type"
            required={needsType}
            latest={conflict.latest("projectType")} error={errors.projectType?.message}
            hint={title && typeOptions.length === 0 ? title + " has no types" : undefined}
          >
            {(control) => (
              <Controller
                name="projectType"
                control={form.control}
                render={({ field }) => (
                  <SearchableSelect
                    {...control}
                    {...field}
                    required={needsType}
                    disabled={!title || typeOptions.length === 0}
                  >
                    <option value="">
                      {!title ? "Choose a project first" : typeOptions.length > 0 ? "Choose a type…" : ""}
                    </option>
                    {typeOptions.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </SearchableSelect>
                )}
              />
            )}
          </Field>
          <Field label="Deployment area" optional latest={conflict.latest("deploymentArea")} error={errors.deploymentArea?.message}>
            {(control) => <Input {...control} autoComplete="off" {...register("deploymentArea")} />}
          </Field>
        </div>
        <ProjectVendorField
          options={vendors}
          current={project?.vendor}
          value={vendorId}
          latest={conflict.latest("vendorId", project?.vendor ? project.vendor.name + " · " + project.vendor.vendorCode : "No vendor")} error={errors.vendorId?.message}
          onChange={(id) => {
            setValue("vendorId", id, { shouldDirty: true });
            clearErrors("vendorId");
          }}
        />

        <Field label="Representative" optional latest={conflict.latest("representative")} error={errors.representative?.message}>
          {(control) => <Input {...control} autoComplete="off" {...register("representative")} />}
        </Field>

        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <Field
            label="Estimated cost"
            latest={conflict.latest("estimatedCost")}
            optional={status !== "funded" && status !== "completed"}
            error={
              errors.estimatedCost?.message ??
              (statusCheck?.ok === false && statusCheck.field === "estimatedCost"
                ? statusCheck.message
                : undefined)
            }
          >
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                autoComplete="off"
                className="tabular"
                placeholder="250000"
                {...register("estimatedCost")}
              />
            )}
          </Field>
          <Field
            label="Currency"
            latest={conflict.latest("currency")} error={errors.currency?.message}
            hint={currencyLocked ? "Fixed once donations are allocated" : undefined}
          >
            {(control) => (
              <Input
                {...control}
                autoComplete="off"
                maxLength={3}
                readOnly={currencyLocked}
                className="uppercase"
                {...register("currency")}
              />
            )}
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <Field
            label="Status"
            latest={conflict.latest("status", statusOptions.find(s => s.code === project?.status)?.label)}
            error={
              errors.status?.message ??
              (statusCheck?.ok === false && statusCheck.field === "status"
                ? statusCheck.message
                : undefined)
            }
            hint={isEdit ? undefined : "Moves on once donations are allocated to it"}
          >
            {(control) => (
              <Controller
                name="status"
                control={form.control}
                render={({ field }) => (
                  <Select {...control} {...field}>
                    {statusOptions.map(({ code: value, label }) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                )}
              />
            )}
          </Field>
          <Field label="Progress %" latest={conflict.latest("progressPct")} error={errors.progressPct?.message}>
            {(control) => (
              <NumberInput
                {...control}
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                className="tabular"
                {...register("progressPct")}
              />
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date" optional latest={conflict.latest("startDate")} error={errors.startDate?.message}>
            {(control) => <Controller
              name="startDate"
              control={form.control}
              render={({ field }) => <DatePicker {...control} {...field} />}
            />}
          </Field>
          <Field
            label="Completion date"
            optional={status !== "completed"}
            latest={conflict.latest("completionDate")} error={errors.completionDate?.message}
            hint={status === "completed" ? "Left empty, today's date is used" : undefined}
          >
            {(control) => <Controller
              name="completionDate"
              control={form.control}
              render={({ field }) => <DatePicker {...control} {...field} />}
            />}
          </Field>
        </div>

        {needsReason ? (
          <Field
            label="Why is it being completed below its estimated cost?"
            required
            latest={conflict.latest("completionReason")} error={errors.completionReason?.message}
            hint="The donations allocated to this project are less than its estimated cost. The reason is kept on the project and in the audit log."
          >
            {(control) => (
              <Textarea
                {...control}
                rows={3}
                maxLength={COMPLETION_REASON_MAX}
                {...register("completionReason")}
              />
            )}
          </Field>
        ) : null}

        <Field label="Address" optional latest={conflict.latest("address")} error={errors.address?.message}>
          {(control) => <Textarea {...control} rows={2} {...register("address")} />}
        </Field>
        <Field
          label="Google Maps link"
          optional
          latest={conflict.latest("mapsUrl")} error={errors.mapsUrl?.message}
          hint="Must start with https://"
        >
          {(control) => (
            <Input
              {...control}
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              {...register("mapsUrl")}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Latitude" optional latest={conflict.latest("latitude")} error={errors.latitude?.message}>
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                autoComplete="off"
                className="tabular"
                placeholder="24.746100"
                {...register("latitude")}
              />
            )}
          </Field>
          <Field label="Longitude" optional latest={conflict.latest("longitude")} error={errors.longitude?.message}>
            {(control) => (
              <Input
                {...control}
                inputMode="decimal"
                autoComplete="off"
                className="tabular"
                placeholder="69.800000"
                {...register("longitude")}
              />
            )}
          </Field>
        </div>
      </SheetBody>

      {errors.root?.message && <FormAlert className="mx-4">{errors.root.message}</FormAlert>}
      <SheetFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting || conflict.loading} disabled={isEdit && !isDirty}>
          {isEdit ? "Save changes" : "Create project"}
        </Button>
      </SheetFooter>
    </form>
  );
}
