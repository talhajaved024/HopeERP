"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { projectSeriesUpdateSchema, type ProjectSeriesInfo } from "@hope/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { schemaResolver } from "@/lib/form-resolver";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { projectSeriesKey, updateProjectSeries } from "../api";

export function SetNumber({
  series,
  description,
  onClose,
}: {
  series: ProjectSeriesInfo;
  description: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const {
    register,
    handleSubmit,
    setError,
    formState: { isSubmitting, errors },
  } = useForm({
    resolver: schemaResolver(projectSeriesUpdateSchema),
    defaultValues: { lastNumber: series.lastNumber ?? undefined },
  });
  const submit = handleSubmit(async (values) => {
    try {
      const saved = await updateProjectSeries(series.code, values);
      await client.cancelQueries({ queryKey: projectSeriesKey });
      client.setQueryData<{ data: ProjectSeriesInfo[] }>(
        projectSeriesKey,
        (old) => old && { data: old.data.map((row) => (row.code === saved.code ? saved : row)) },
      );
      onClose();
    } catch (error) {
      if (!applyProblemToForm(error, setError, ["lastNumber"]))
        toastProblem(error, "Couldn’t set the number");
    }
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !isSubmitting) onClose();
      }}
    >
      <DialogContent size="sm">
        <form noValidate onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Set number for {series.prefix}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field
              label="Last number used"
              required
              hint="The next project gets the number after this one."
              error={errors.lastNumber?.message}
            >
              {(control) => (
                <Input
                  {...control}
                  {...register("lastNumber", { valueAsNumber: true })}
                  required
                  autoFocus
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                />
              )}
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="secondary" disabled={isSubmitting} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
