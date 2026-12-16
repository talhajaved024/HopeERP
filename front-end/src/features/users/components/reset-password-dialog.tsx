"use client";

import type { AdminUser } from "@hope/shared";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/toaster";
import { isApiError } from "@/lib/problem";
import { toastProblem } from "@/lib/form-errors";
import { useResetUserPassword } from "@/features/users/hooks/use-users";

export function ResetPasswordDialog({
  user,
  isSelf,
  onOpenChange,
}: {
  user: AdminUser | null;
  isSelf: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const reset = useResetUserPassword();
  if (!user) return null;
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={isSelf ? "Send yourself a password reset email?" : "Send a password reset email?"}
      description={
        isSelf ? (
          <>
            We&apos;ll email a link to <strong className="wrap-anywhere">{user.email}</strong>. You stay signed in until
            you use it; choosing a new password signs you out on every device.
          </>
        ) : (
          <>
            {user.fullName} will get an email with a link to choose a new password, and will be signed out on every
            device now.
          </>
        )
      }
      confirmLabel="Send email"
      loading={reset.isPending}
      onConfirm={() =>
        reset.mutate(user.id, {
          onSuccess: () => {
            toast.success(
              isSelf ? `Reset link sent to ${user.email}. Check your inbox.` : `Password reset email sent to ${user.email}`,
            );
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
