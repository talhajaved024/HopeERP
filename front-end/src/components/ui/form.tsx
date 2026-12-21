"use client";

import { useId, type ComponentProps, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";

export interface FieldControlProps {
  id: string;
  "aria-invalid": boolean | undefined;
  "aria-describedby": string | undefined;
}

interface FieldProps {
  label: ReactNode;
  /** Validation message; RHF's `errors.x?.message`. */
  error?: unknown;
  hint?: ReactNode;
  latest?: string;
  required?: boolean;
  optional?: boolean;
  className?: string;
  /** Receives the ids/ARIA wiring to spread on the control. */
  children: (control: FieldControlProps) => ReactNode;
}

/** Label + control + hint + error, with the ARIA relationships wired up. */
export function Field({ label, error, hint, latest, required, optional, className, children }: FieldProps) {
  const id = useId();
  const message = typeof error === "string" && error.length > 0 ? error : null;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = message ? `${id}-error` : undefined;
  const latestId = latest ? `${id}-latest` : undefined;
  const describedBy = [errorId, message ? undefined : hintId, latestId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id} className="flex items-center gap-1.5">
        <span>{label}</span>
        {required ? (
          <span aria-hidden="true" className="text-danger">
            *
          </span>
        ) : null}
        {optional ? <span className="text-xs font-normal text-muted">Optional</span> : null}
      </Label>
      {children({ id, "aria-invalid": message ? true : undefined, "aria-describedby": describedBy })}
      {latest && (
        <p id={latestId} className="break-words text-xs font-medium text-primary-text">Now: {latest}</p>
      )}
      {hint && !message ? (
        <p id={hintId} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {message ? <FieldError id={errorId}>{message}</FieldError> : null}
    </div>
  );
}

export function FieldError({ className, children, ...props }: ComponentProps<"p">) {
  return (
    <p
      role="alert"
      className={cn(
        "tone-danger flex items-start gap-1.5 text-xs font-medium text-[color-mix(in_oklab,var(--tone)_62%,var(--text))]",
        className,
      )}
      {...props}
    >
      <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

const ALERT_TONES = {
  danger: "tone-danger",
  warning: "tone-warning",
  info: "tone-info",
  success: "tone-success",
} as const;

/** Inline, form-level message (e.g. "Email or password is incorrect"). */
export function FormAlert({
  tone = "danger",
  title,
  children,
  icon,
  className,
}: {
  tone?: keyof typeof ALERT_TONES;
  title?: ReactNode;
  children?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn("tone-soft flex items-start gap-2.5 rounded-input border px-3 py-2.5 text-sm", ALERT_TONES[tone], className)}
    >
      <span className="mt-0.5 shrink-0 [&_svg]:size-4">{icon ?? <CircleAlert aria-hidden="true" />}</span>
      <div className="min-w-0">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title && "mt-0.5")}>{children}</div> : null}
      </div>
    </div>
  );
}
