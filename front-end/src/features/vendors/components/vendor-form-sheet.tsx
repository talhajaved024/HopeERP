"use client";

import { useEditConflict } from "@/features/use-edit-conflict";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/problem";
import { useForm } from "react-hook-form";
import {
  vendorCreateSchema,
  vendorUpdateSchema,
  type Vendor,
  type VendorCreateInput,
  type VendorCreate,
} from "@hope/shared";
import { useCan } from "@/components/shell/session-context";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { createVendor, updateVendor, vendorKeys, fetchVendor } from "../api";
import { useVendorSaved } from "../use-vendors";
import {
  pictures,
  uploadPicture,
  VendorPicture,
  type PictureChoice,
  type PictureField,
} from "./vendor-picture";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vendor?: Vendor;
}

const bankFields = [
  { name: "bankName", label: "Bank name", max: 120 },
  { name: "accountTitle", label: "Account title", max: 160 },
  { name: "accountNumber", label: "Account number", max: 60 },
] as const;

export function VendorFormSheet({ open, onOpenChange, vendor }: Props) {
  const canWrite = useCan("vendors:manage");
  const [busy, setBusy] = useState(false);
  if (!canWrite) return null;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <SheetContent hideClose={busy}>
        <VendorForm vendor={vendor} onClose={() => onOpenChange(false)} setBusy={setBusy} />
      </SheetContent>
    </Sheet>
  );
}

// Keep image links in the active vendor query. Only editable text and the revision belong in the draft.
function snapshot(vendor: Vendor) {
  return {
    id: vendor.id,
    revision: vendor.revision,
    fields: {
      name: vendor.name,
      phone: vendor.phone,
      bankName: vendor.bankName ?? "",
      accountTitle: vendor.accountTitle ?? "",
      accountNumber: vendor.accountNumber ?? "",
    },
  };
}

function VendorForm({
  vendor,
  onClose,
  setBusy,
}: {
  vendor?: Vendor;
  onClose: () => void;
  setBusy: (busy: boolean) => void;
}) {
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const saved = useVendorSaved();
  const [choices, setChoices] = useState<Partial<Record<PictureField, PictureChoice>>>({});
  // Keys live for this form only. Replacing or removing a file discards its key.
  const uploaded = useRef<Partial<Record<PictureField, string>>>({});
  const form = useForm<VendorCreateInput, unknown, VendorCreate>({
    resolver: schemaResolver(vendorCreateSchema),
    defaultValues: vendor
      ? snapshot(vendor).fields
      : { name: "", phone: "", bankName: "", accountTitle: "", accountNumber: "" },
  });
  const conflict = useEditConflict(
    vendor && snapshot(vendor),
    form,
    async ({ id }) => {
      const fresh = await fetchVendor(id, new AbortController().signal);
      client.setQueriesData({ queryKey: vendorKeys.detail(id) }, fresh);
      return snapshot(fresh);
    },
    (current) => current.fields,
  );
  const {
    register,
    handleSubmit,
    setError,
    clearErrors,
    formState: { errors, isSubmitting },
  } = form;
  const submit = async (values: VendorCreate) => {
    setBusy(true);
    try {
      const removed: Partial<Record<PictureField, null>> = {};
      for (const { slot, field, label } of pictures) {
        const choice = choices[field];
        if (choice === null) removed[field] = null;
        if (!choice) continue;
        try {
          uploaded.current[field] ??= await uploadPicture(slot, choice.file);
        } catch {
          setError(field, {
            message:
              "Could not upload " +
              (slot === "photo" ? "the vendor picture" : label) +
              ". Try again or choose another image.",
          });
          return;
        }
      }
      const body = { ...values, ...uploaded.current };
      const result = vendor
        ? await updateVendor(
            vendor.id,
            vendorUpdateSchema.parse({
              ...body,
              ...removed,
              expectedRevision: conflict.revision,
              bankName: values.bankName ?? null,
              accountTitle: values.accountTitle ?? null,
              accountNumber: values.accountNumber ?? null,
            }),
          )
        : await createVendor(body, idempotencyKey);
      await saved(result);
      toast.success(vendor ? "Vendor updated" : "Vendor added");
      onClose();
    } catch (error) {
      if (conflict.handle(error)) return;
      if (!vendor && isApiError(error) && error.slug === "idempotency-key-reused") {
        setError("root", { message: error.problem.detail ?? error.problem.title });
        void client.invalidateQueries({ queryKey: vendorKeys.lists() });
        return;
      }
      if (
        !applyProblemToForm(error, setError, [
          "name",
          "phone",
          "bankName",
          "accountTitle",
          "accountNumber",
          "photoKey",
          "cnicFrontKey",
          "cnicBackKey",
        ])
      )
        toastProblem(error, "Couldn't save the vendor");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => void handleSubmit(submit)(event)}
      noValidate
      autoComplete="off"
    >
      <SheetHeader>
        <SheetTitle>{vendor ? "Edit vendor" : "Add vendor"}</SheetTitle>
        <SheetDescription>
          {vendor ? vendor.vendorCode : "The vendor ID is given when you save."}
        </SheetDescription>
      </SheetHeader>
      <SheetBody className="space-y-5">
        {conflict.notice}
        <fieldset className="grid gap-3" disabled={isSubmitting}>
          <legend className="mb-2 text-sm font-semibold text-heading">Vendor</legend>
          <Field
            label="Name"
            required
            latest={conflict.latest("name")}
            error={errors.name?.message}
          >
            {(control) => (
              <Input {...control} {...register("name")} required maxLength={160} autoFocus />
            )}
          </Field>
          <Field
            label="Phone"
            required
            latest={conflict.latest("phone")}
            error={errors.phone?.message}
          >
            {(control) => <Input {...control} {...register("phone")} type="tel" required />}
          </Field>
        </fieldset>
        <fieldset className="space-y-3 border-t border-border">
          <legend className="pe-3 text-sm font-semibold text-heading">Pictures</legend>
          <p className="text-xs text-muted">Optional. Choose JPEG, PNG or WebP images.</p>
          {pictures.map(({ label, field, image }) => (
            <VendorPicture
              key={field}
              label={label}
              current={vendor?.[image]?.thumbUrl}
              choice={choices[field]}
              showLatest={conflict.loaded && choices[field] !== undefined}
              error={errors[field]?.message}
              disabled={isSubmitting}
              onChange={(choice) => {
                delete uploaded.current[field];
                clearErrors(field);
                setChoices((prev) => ({ ...prev, [field]: choice }));
              }}
            />
          ))}
        </fieldset>
        <fieldset disabled={isSubmitting} className="grid gap-3 border-t border-border pt-3">
          <legend className="pe-3 text-sm font-semibold text-heading">
            Bank details <span className="text-xs font-normal text-muted">Optional</span>
          </legend>
          {bankFields.map(({ name, label, max }) => (
            <Field
              key={name}
              label={label}
              latest={conflict.latest(name)}
              error={errors[name]?.message}
            >
              {(control) => <Input {...control} {...register(name)} maxLength={max} />}
            </Field>
          ))}
        </fieldset>
      </SheetBody>
      {errors.root?.message && <FormAlert className="mx-4">{errors.root.message}</FormAlert>}
      <SheetFooter>
        <Button variant="secondary" disabled={isSubmitting} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting || conflict.loading}>
          {vendor ? "Save changes" : "Save vendor"}
        </Button>
      </SheetFooter>
    </form>
  );
}
