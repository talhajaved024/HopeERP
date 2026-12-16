"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { changePasswordSchema, PASSWORD_MIN_LENGTH } from "@hope/shared";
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
import { toast } from "@/components/ui/toaster";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { changePassword } from "@/features/auth/api";
import { PasswordInput } from "@/features/auth/components/password-input";

// The shared schema is the API contract; "confirm" exists only in this form and is never sent.
const changePasswordFormSchema = changePasswordSchema
  .and(z.object({ confirmPassword: z.string() }))
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords do not match",
  });
type ChangePasswordForm = z.infer<typeof changePasswordFormSchema>;

export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        {/* Mounted only while open, so typed passwords never linger in memory. */}
        <ChangePasswordFormBody onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ChangePasswordFormBody({ onClose }: { onClose: () => void }) {
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordForm>({
    resolver: zodResolver(changePasswordFormSchema),
    defaultValues: { currentPassword: "", newPassword: "", confirmPassword: "" },
  });

  const onSubmit = handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await changePassword({ currentPassword, newPassword });
      toast.success("Password changed", { description: "You have been signed out on your other devices." });
      onClose();
    } catch (error) {
      if (applyProblemToForm(error, setError, ["currentPassword", "newPassword"]) === 0) {
        toastProblem(error, "Couldn't change the password");
      }
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col" aria-label="Change password">
      <DialogHeader>
        <DialogTitle>Change password</DialogTitle>
        <DialogDescription>You stay signed in here; your other devices are signed out.</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <Field label="Current password" required error={errors.currentPassword?.message}>
          {(control) => <PasswordInput {...control} autoComplete="current-password" autoFocus {...register("currentPassword")} />}
        </Field>
        <Field
          label="New password"
          required
          error={errors.newPassword?.message}
          hint={`At least ${PASSWORD_MIN_LENGTH} characters. Avoid passwords you use elsewhere.`}
        >
          {(control) => <PasswordInput {...control} autoComplete="new-password" {...register("newPassword")} />}
        </Field>
        <Field label="Confirm new password" required error={errors.confirmPassword?.message}>
          {(control) => <PasswordInput {...control} autoComplete="new-password" {...register("confirmPassword")} />}
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting}>
          Change password
        </Button>
      </DialogFooter>
    </form>
  );
}
