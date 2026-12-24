"use client";

import { useEditConflict } from "@/features/use-edit-conflict";
import { fetchDonor } from "../api";
import { Controller, useForm } from "react-hook-form";
import { donorCreateSchema, donorUpdateSchema, type Donor, type DonorCreate, type DonorUpdate } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { CodeText } from "@/components/ui/code-text";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useLookups } from "@/components/shell/lookups-context";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { useCreateDonor, useUpdateDonor } from "@/features/donors/hooks/use-donors";

interface DonorFormValues {
  fullName: string;
  gender: string;
  email: string;
  phone: string;
  city: string;
  country: string;
  notes: string;
}

const FIELDS = ["fullName", "gender", "email", "phone", "city", "country", "notes"] as const;

function toFormValues(donor?: Donor | null, initialName = ""): DonorFormValues {
  return {
    fullName: donor?.fullName ?? initialName,
    gender: donor?.gender ?? "",
    email: donor?.email ?? "",
    phone: donor?.phone ?? "",
    city: donor?.city ?? "",
    country: donor?.country ?? "",
    notes: donor?.notes ?? "",
  };
}

interface DonorFormSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present = edit that donor; absent = create. */
  donor?: Donor | null;
  /** Prefills the name when creating from a search box. */
  initialName?: string;
  onSaved?: (donor: Donor) => void;
}

export function DonorFormSheet({ open, onOpenChange, donor, initialName, onSaved }: DonorFormSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        {/* Mounted only while open, so every opening starts from fresh values. */}
        <DonorForm donor={donor ?? null} initialName={initialName} onSaved={onSaved} onClose={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function DonorForm({
  donor,
  initialName,
  onSaved,
  onClose,
}: {
  donor: Donor | null;
  initialName?: string;
  onSaved?: (donor: Donor) => void;
  onClose: () => void;
}) {
  const genders = useLookups().statuses("gender");
  const isEdit = donor !== null;
  const create = useCreateDonor();
  const update = useUpdateDonor(donor?.id ?? "");

  const form = useForm<DonorFormValues, unknown, DonorCreate | DonorUpdate>({
    // "" clears a field on edit (→ null) and means "not provided" on create (→ undefined).
    resolver: isEdit
      ? schemaResolver<DonorFormValues, typeof donorUpdateSchema>(donorUpdateSchema)
      : schemaResolver<DonorFormValues, typeof donorCreateSchema>(donorCreateSchema),
    defaultValues: toFormValues(donor, initialName),
  });
  const conflict = useEditConflict(donor, form, current => fetchDonor(current.id), toFormValues);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = form;

  const onSubmit = handleSubmit(async (values) => {
    try {
      const saved = isEdit
        ? await update.mutateAsync({ ...values as DonorUpdate, expectedRevision: conflict.revision })
        : await create.mutateAsync(values as DonorCreate);
      toast.success(isEdit ? "Donor updated" : "Donor created", {
        description: `${saved.fullName} · ${saved.donorCode}`,
      });
      onSaved?.(saved);
      onClose();
    } catch (error) {
      if (conflict.handle(error)) return;
      if (applyProblemToForm(error, setError, FIELDS) === 0) toastProblem(error, "Couldn't save the donor");
    }
  });

  return (
    <form
      onSubmit={(event) => {
        // This sheet can sit on top of another form (New donation): keep the submit local.
        event.stopPropagation();
        void onSubmit(event);
      }}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
    >
      <SheetHeader>
        <SheetTitle>{isEdit ? "Edit donor" : "New donor"}</SheetTitle>
        <SheetDescription>
          {isEdit ? (
            <>
              Editing <CodeText>{donor.donorCode}</CodeText>. Changes are recorded in the audit log.
            </>
          ) : (
            "The donor code is generated automatically when you save."
          )}
        </SheetDescription>
      </SheetHeader>

      <SheetBody className="flex flex-col gap-4">
        {conflict.notice}
        <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
          <Field label="Full name" required latest={conflict.latest("fullName")} error={errors.fullName?.message}>
            {(control) => <Input {...control} autoComplete="off" autoFocus {...register("fullName")} />}
          </Field>
          <Field label="Gender" optional latest={conflict.latest("gender", genders.find(g => g.code === conflict.record?.gender)?.label)} error={errors.gender?.message}>
            {(control) => (
              <Controller
                name="gender"
                control={form.control}
                render={({ field }) => (
                  <Select {...control} {...field}>
                    <option value="">Not recorded</option>
                    {genders.map((gender) => (
                      <option key={gender.code} value={gender.code}>
                        {gender.label}
                      </option>
                    ))}
                  </Select>
                )}
              />
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email" optional latest={conflict.latest("email")} error={errors.email?.message}>
            {(control) => (
              <Input {...control} type="email" inputMode="email" autoComplete="off" spellCheck={false} {...register("email")} />
            )}
          </Field>
          <Field label="Phone" required latest={conflict.latest("phone")} error={errors.phone?.message}>
            {(control) => (
              <Input {...control} type="tel" inputMode="tel" autoComplete="off" placeholder="+92 300 1234567" {...register("phone")} />
            )}
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <Field label="City" optional latest={conflict.latest("city")} error={errors.city?.message}>
            {(control) => <Input {...control} autoComplete="off" {...register("city")} />}
          </Field>
          <Field label="Country" optional latest={conflict.latest("country")} error={errors.country?.message} hint="2-letter code, e.g. PK">
            {(control) => (
              <Input {...control} autoComplete="off" maxLength={2} className="uppercase placeholder:normal-case" placeholder="PK" {...register("country")} />
            )}
          </Field>
        </div>
        <Field label="Notes" optional latest={conflict.latest("notes")} error={errors.notes?.message} hint="Internal only — never shown on receipts.">
          {(control) => <Textarea {...control} rows={4} {...register("notes")} />}
        </Field>
      </SheetBody>

      <SheetFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting || conflict.loading} disabled={isEdit && !isDirty}>
          {isEdit ? "Save changes" : "Create donor"}
        </Button>
      </SheetFooter>
    </form>
  );
}
