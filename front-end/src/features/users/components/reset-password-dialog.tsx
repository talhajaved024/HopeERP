"use client";

import type { AdminUser } from "@hope/shared";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toaster";
import { isApiError } from "@/lib/problem";
import { toastProblem } from "@/lib/form-errors";
import { useResetUserPassword } from "@/features/users/hooks/use-users";

export function ResetPasswordDialog({
  user,
  onOpenChange,
}: {
  user: AdminUser | null;
  onOpenChange: (open: boolean) => void;
}) {
  const reset = useResetUserPassword();
  if (!user) return null;
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title="Send a password reset email?"
      description={
        <>
          {user.fullName} will get an email with a link to choose a new password, and will be signed out on every device
          now.
        </>
      }
      confirmLabel="Send email"
      loading={reset.isPending}
      onConfirm={() =>
        reset.mutate(user.id, {
          onSuccess: () => {
            toast.success(`Password reset email sent to ${user.email}`);
            onOpenChange(false);
          },
          onError: (error) => {
            toastProblem(error, "Couldn't send the reset email");
            if (isApiError(error) && error.status === 409) onOpenChange(false);
          },
        })
      }
    />
  );
}
