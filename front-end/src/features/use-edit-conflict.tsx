"use client";

import { useState } from "react";
import { useWatch, type FieldValues, type UseFormReturn, type FieldPath } from "react-hook-form";
import { RECORD_CHANGED, type Revisioned } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/ui/form";
import { isApiError } from "@/lib/problem";
import { toastProblem } from "@/lib/form-errors";

/** Only an explicit reload advances the snapshot used by this open form. */
export function useEditConflict<
  T extends Revisioned | null | undefined,
  V extends FieldValues,
  Output,
>(
  initial: T,
  form: UseFormReturn<V, unknown, Output>,
  fetchLatest: (record: NonNullable<T>) => Promise<NonNullable<T>>,
  toValues: (record: NonNullable<T>) => V,
  pairedFields?: readonly FieldPath<V>[],
) {
  const [record, setRecord] = useState(initial);
  const [message, setMessage] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const { dirtyFields, defaultValues } = form.formState;
  const values = useWatch({ control: form.control });

  function handle(error: unknown) {
    if (!isApiError(error) || error.status !== 409 || error.slug !== RECORD_CHANGED) return false;
    setMessage(error.problem.detail ?? error.problem.title);
    return true;
  }

  async function reload() {
    if (!record || loading) return;
    setLoading(true);
    try {
      const fresh = await fetchLatest(record);
      // A project and its dependent type are a single choice. Preserve both if either changed.
      const pair = pairedFields?.some((name) => form.getFieldState(name).isDirty)
        ? pairedFields.map((name) => ({ name, value: form.getValues(name) }))
        : [];
      form.reset(toValues(fresh), { keepDirtyValues: true });
      for (const { name, value } of pair) form.setValue(name, value, { shouldDirty: true });
      setRecord(fresh);
      setLoaded(true);
      setMessage(undefined);
    } catch (error) {
      toastProblem(error, "Couldn't load the latest details");
    } finally {
      setLoading(false);
    }
  }

  function latest(name: keyof V & string, label?: string | null) {
    if (!loaded || !Object.hasOwn(dirtyFields, name)) return;
    const saved = defaultValues?.[name];
    if ((values[name] ?? "") === (saved ?? "")) return;
    return (label ?? String(saved ?? "")) || "None";
  }

  const notice = message ? (
    <FormAlert>
      <p>{message}</p>
      <Button
        className="mt-2"
        variant="secondary"
        autoFocus
        loading={loading}
        onClick={() => void reload()}
      >
        Load the latest details
      </Button>
    </FormAlert>
  ) : loaded ? (
    <p role="status" className="text-sm">
      Latest details loaded. Review your changes before saving.
    </p>
  ) : null;

  return { record, revision: record?.revision, handle, notice, loading, loaded, latest };
}
