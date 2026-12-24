"use client";

import { RadioGroup, Radio } from "@/components/ui/radio-group";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ShieldCheck } from "lucide-react";
import { Controller, useForm, useWatch } from "react-hook-form";
import {
  STAFF_INVITE_TTL_MINUTES,
  userCreateSchema,
  type UserCreate,
  type UserCreateInput,
} from "@hope/shared";
import { Button } from "@/components/ui/button";
import { Field, FieldError } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { applyProblemToForm, toastProblem } from "@/lib/form-errors";
import { isApiError } from "@/lib/problem";
import { cn } from "@/lib/utils";
import { toast } from "@/components/ui/toaster";
import { useCreateUser } from "@/features/users/hooks/use-users";
import { useLookups } from "@/components/shell/lookups-context";
import { AvatarPicker, avatarKeyFor, toastAvatarProblem, type AvatarChoice } from "@/features/users/components/avatar-picker";

const FIELDS = ["fullName", "email", "role"] as const;

interface NewUserSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NewUserSheet({ open, onOpenChange }: NewUserSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <NewUserForm onClose={() => onOpenChange(false)} />
      </SheetContent>
    </Sheet>
  );
}

function NewUserForm({ onClose }: { onClose: () => void }) {
  const create = useCreateUser();
  // Roles the signed-in administrator may assign, from the database.
  const { roles, role: roleInfo } = useLookups();
  const [avatar, setAvatar] = useState<AvatarChoice>({ kind: "keep" });

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors, isSubmitting },
  } = useForm<UserCreateInput, unknown, UserCreate>({
    resolver: zodResolver(userCreateSchema),
    // The least privileged role (the last in the database's order) until one is chosen.
    defaultValues: { fullName: "", email: "", role: roles.at(-1)?.code ?? "" },
  });
  const role = useWatch({ control, name: "role" });
  const fullName = useWatch({ control, name: "fullName" });
  const chosenRole = role ? roleInfo(role) : undefined;

  const onSubmit = handleSubmit(async (values) => {
    try {
      let avatarKey: string | null | undefined;
      try {
        avatarKey = await avatarKeyFor(avatar);
      } catch (error) {
        toastAvatarProblem(error);
        return;
      }
      const user = await create.mutateAsync({ ...values, ...(avatarKey ? { avatarKey } : {}) });
      toast.success(`Invitation sent to ${user.email}`);
      onClose();
    } catch (error) {
      if (applyProblemToForm(error, setError, FIELDS) > 0) return;
      if (isApiError(error) && error.slug === "conflict") {
        setError("email", { type: "server", message: "A user with this email already exists." }, { shouldFocus: true });
        return;
      }
      toastProblem(error, "Couldn't send the invitation");
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col" aria-label="Invite user">
      <SheetHeader>
        <SheetTitle>Invite user</SheetTitle>
        <SheetDescription>Choose the role and contact details for this staff member.</SheetDescription>
      </SheetHeader>

      <SheetBody className="flex flex-col gap-4">
        <AvatarPicker name={fullName ?? ""} currentUrl={null} choice={avatar} onChange={setAvatar} disabled={isSubmitting} />
        <Field label="Full name" required error={errors.fullName?.message}>
          {(fieldControl) => <Input {...fieldControl} autoComplete="off" autoFocus {...register("fullName")} />}
        </Field>
        <Field label="Email" required error={errors.email ? (errors.email.type === "server" ? errors.email.message : "Enter a valid email address") : undefined}>
          {(fieldControl) => (
            <Input {...fieldControl} type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} {...register("email")} />
          )}
        </Field>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-medium">
            Role{" "}
            <span aria-hidden="true" className="text-danger">
              *
            </span>
          </legend>
          <Controller
            control={control}
            name="role"
            render={({ field }) => (
              <RadioGroup
                aria-label="Role"
                name={field.name}
                value={field.value}
                onValueChange={field.onChange}
                onBlur={field.onBlur}
                className="grid gap-2"
              >
                {roles.map(({ code: value, label, description }) => (
                  <label
                    key={value}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-input border px-3 py-2.5 transition-colors hover:bg-muted",
                      role === value ? "border-primary ring-4 ring-ring" : "border-border",
                    )}
                  >
                    <Radio value={value} ref={value === (role || roles[0]?.code) ? field.ref : undefined} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{label}</span>
                      <span className="block text-xs text-muted">{description}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            )}
          />
          {errors.role ? <FieldError>Choose a role</FieldError> : null}
          {chosenRole?.mfaRequired ? (
            <p role="status" className="flex items-start gap-1.5 text-xs text-muted">
              <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              {chosenRole.label} users must set up an authenticator app (two-step verification) at their first sign-in.
            </p>
          ) : null}
        </fieldset>

        <p className="text-sm text-muted">
          We&apos;ll email them a link to choose their own password. The link works for {STAFF_INVITE_TTL_MINUTES / 60} hour.
        </p>
      </SheetBody>

      <SheetFooter>
        <Button variant="secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </Button>
        <Button type="submit" loading={isSubmitting}>
          Send invitation
        </Button>
      </SheetFooter>
    </form>
  );
}
