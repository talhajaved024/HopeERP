"use client";

import type { WhatsappNumber } from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FormAlert } from "@/components/ui/form";
import { Select } from "@/components/ui/select";
import { formatDateTime } from "@/lib/format";

export function defaultWhatsappNumber(numbers: WhatsappNumber[] | null) {
  return numbers?.find((number) => number.ready && number.isDefault) ?? numbers?.find((number) => number.ready);
}

interface Props {
  numbers: WhatsappNumber[] | null;
  value: string;
  onChange: (id: string) => void;
  onRetry: () => void;
  checking: boolean;
  disabled?: boolean;
  error?: string;
}

export function WhatsappNumberField({ numbers, value, onChange, onRetry, checking, disabled, error }: Props) {
  const selected = numbers?.find((number) => number.id === value);
  const unavailable = !numbers?.some((number) => number.ready);
  return (
    <div className="space-y-2">
      {numbers && (
        <Field label="Send from" required error={error}>
          {(field) => (
            <Select
              {...field}
              value={selected?.id ?? ""}
              disabled={disabled || unavailable}
              onChange={(event) => onChange(event.target.value)}
            >
              {!selected && <option value="" disabled>Choose a number</option>}
              {numbers.map((number) => (
                <option key={number.id} value={number.id} disabled={!number.ready}>
                  {number.name} · {number.ready ? `${number.peopleRemaining} left today` : "not connected"}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      {unavailable || (disabled && !selected?.ready) ? (
        <FormAlert tone="warning">
          <p>{!numbers
            ? "We can't read the club's WhatsApp numbers right now."
            : unavailable ? "No WhatsApp number is connected." : "The selected number is unavailable."}</p>
          <Button type="button" variant="secondary" size="sm" className="mt-2" disabled={checking} onClick={onRetry}>
            Try again
          </Button>
        </FormAlert>
      ) : selected?.ready && selected.peopleRemaining === 0 ? (
        <FormAlert tone="warning">
          This number can still message people it messaged in the last 24 hours.
          {selected.resetAt && ` The limit resets at ${formatDateTime(selected.resetAt)}.`}
        </FormAlert>
      ) : null}
    </div>
  );
}
