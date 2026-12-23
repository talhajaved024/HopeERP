"use client";

import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { vendorFamilySchema, type VendorFamily, type VendorFamilyInput } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { schemaResolver } from "@/lib/form-resolver";
import { vendorRequest } from "@/lib/vendor-client";

export function FamilyForm({ path, close, refresh }: { path: string; close: () => void; refresh: () => void }) {
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const sending = useRef(false);
  const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<VendorFamilyInput, unknown, VendorFamily>({
    resolver: schemaResolver(vendorFamilySchema), defaultValues: { familyCount: 1 },
  });
  const submit = (event: React.FormEvent<HTMLFormElement>) => handleSubmit(async body => {
    if (sending.current) return;
    sending.current = true;
    try {
      await vendorRequest(path, { method: "POST", body, idempotencyKey });
      close();
    } catch (error) {
      if (!applyProblemToForm(error, setError, ["headOfFamily", "familyCount", "peopleCount", "contact", "notes"]))
        toastProblem(error, "Couldn’t add this family");
    } finally {
      sending.current = false;
      refresh();
    }
  })(event);
  return (
    <form noValidate method="post" className="grid gap-3" onSubmit={submit}>
      <Field required label="Head of family" error={errors.headOfFamily?.message}>
        {control => <Input {...control} className="h-11 text-base" {...register("headOfFamily")} />}
      </Field>
      <Field label="Number of families" error={errors.familyCount?.message}>
        {control => <Input {...control} className="h-11 text-base" inputMode="numeric" {...register("familyCount")} />}
      </Field>
      <Field label="Number of people" optional error={errors.peopleCount?.message}>
        {control => <Input {...control} className="h-11 text-base" inputMode="numeric" {...register("peopleCount")} />}
      </Field>
      <Field label="Contact" optional error={errors.contact?.message}>
        {control => <Input {...control} className="h-11 text-base" {...register("contact")} />}
      </Field>
      <Field label="Notes" optional error={errors.notes?.message}>
        {control => <Textarea {...control} className="text-base" {...register("notes")} />}
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" className="h-11" disabled={isSubmitting} onClick={close}>Cancel</Button>
        <Button type="submit" className="h-11" loading={isSubmitting}>Send family</Button>
      </div>
    </form>
  );
}
